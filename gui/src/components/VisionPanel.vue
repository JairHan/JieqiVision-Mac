<template>
  <section class="vision">
    <div class="v-title-row">
      <span
        ><v-icon size="18" class="mr-1">mdi-scan-helper</v-icon>棋盘识别</span
      >
      <small v-if="mode" :title="label">{{ label }}</small
      ><small v-else>本机处理</small>
    </div>
    <div class="v-actions">
      <button class="primary" @click="action('pick')" :title="windows ? 'Ctrl+L' : '⌘L'">
        <v-icon size="16">mdi-monitor</v-icon>
        {{ mode === 'live' ? '换窗口' : '选择窗口' }}
      </button>
      <button v-if="mode === 'live'" @click="togglePause">
        {{ paused ? '继续跟随' : '暂停' }}
      </button>
      <button v-else @click="action('photo')" :title="windows ? 'Ctrl+O' : '⌘O'">打开图片</button>
      <button v-if="mode" @click="action('end')">停止</button>
      <button v-else @click="action('clip')" :title="windows ? 'Ctrl+I' : '⌘I'">粘贴图片</button>
    </div>
    <div class="v-message" :class="{ notice: warn }">
      {{ message || '选择游戏或手机投屏窗口，自动跟随局面' }}
    </div>
    <div class="sample-row" v-if="mode !== 'image'">
      <label title="只在跟随窗口时采集棋盘截图和识别数据，在本机去重保存">
        <input
          type="checkbox"
          :checked="samples.enabled"
          @change="changeSamples($event.target.checked)"
        />
        自动采样
      </label>
      <span>{{
        samples.full
          ? '已达上限'
          : samples.enabled
            ? mode === 'live' && !paused
              ? '采集中'
              : '等待跟随'
            : '已关闭'
      }}</span>
      <button
        v-if="mode === 'live'"
        :disabled="!lastSample || samples.manualFull"
        @click="markMiss"
      >
        标记错例
      </button>
      <button @click="action('showSamples')" title="打开识别样本">
        样本 {{ samples.count }}
      </button>
    </div>
    <div v-if="mode !== 'image'" class="storage-line">
      <button @click="action('showArchive')" title="打开历史样本">
        归档 {{ samples.archived || 0 }} 组
      </button>
      <span>合计 {{ samples.used || 0 }} MiB / 4 GiB</span>
      <button
        @click="changeSamples(samples.enabled)"
        title="移出样本后重新计算可用容量"
      >
        刷新
      </button>
    </div>
    <div class="sample-note" v-if="samples.status">{{ samples.status }}</div>
    <template v-if="mode">
      <div class="v-actions">
        <button @click="crop">框选棋盘</button>
        <button @click="reset(false)">重新定位</button>
        <button v-if="canAccept" @click="reset(true)">接受当前局面</button>
      </div>
      <div class="v-turn">
        <span>轮到</span>
        <button :class="{ sel: turn === 'red' }" @click="setSide('red')">
          红方
        </button>
        <button :class="{ sel: turn === 'black' }" @click="setSide('black')">
          黑方
        </button>
        <label
          ><input
            type="checkbox"
            v-model="auto"
            @change="auto ? analyse() : halt()"
          />
          自动分析</label
        >
      </div>
      <div
        class="best"
        v-if="!warn && engine.bestMove.value && !engine.isThinking.value"
      >
        {{ engine.analysis.value }}
      </div>
      <small v-if="state && !state.start" class="v-note"
        >暗子池按可见信息估算，可在下方校正</small
      >
    </template>
    <div class="move-block" v-if="mode !== 'image'">
      <div class="v-turn">
        <span>我执 · {{ side ? (side === 'red' ? '红方' : '黑方') : '等待棋盘' }}（原窗口下方）</span>
        <button
          class="move-toggle"
          role="switch"
          :aria-checked="armed"
          :disabled="(selecting || !allowed) && !armed && !arming"
          @click="toggle"
        >
          自动走棋 <i :class="{ lit: armed }"></i>
        </button>
      </div>
      <div class="play-hint" :class="{ playing: armed }">
        {{ hint }}
        <button v-if="needsPermission" @click="action('privacy')">
          打开系统设置
        </button>
        <button v-if="!windows && waitingForChange" @click="retryNow">
          重新核对
        </button>
      </div>
      <div class="panic" v-if="armed">
        全局急停 <kbd>{{ windows ? 'Ctrl' : '⌃' }}</kbd> <kbd>{{ windows ? 'Alt' : '⌥' }}</kbd> <kbd>.</kbd>　{{ windows ? '请保持投屏在前台' : '窗口定向 · 不移动鼠标' }}
      </div>
    </div>
  </section>
  <v-dialog v-model="picking" max-width="540" scrollable>
    <v-card>
      <v-card-title>选择要跟随的窗口</v-card-title>
      <v-card-text>
        <p v-if="!targets.length">请先打开并还原游戏或投屏窗口。</p>
        <v-list v-else>
          <v-list-item v-for="item in targets" :key="item.id" :title="item.title"
            prepend-icon="mdi-monitor" @click="selectTarget(item.id)" />
        </v-list>
      </v-card-text>
      <v-card-actions><v-btn @click="picking = false">取消</v-btn></v-card-actions>
    </v-card>
  </v-dialog>
  <v-dialog :model-value="!!preview" persistent max-width="920">
    <v-card class="pa-4">
      <strong class="mb-2">从棋盘最左上角的交点拖到最右下角的交点</strong>
      <div class="roi-box" ref="container">
        <img
          :src="preview"
          draggable="false"
          @pointerdown="start"
          @pointermove="drag"
          @pointerup="finish"
          @pointercancel="active = false"
        />
        <div v-if="rect" :style="regionStyle" class="roi"></div>
      </div>
      <v-card-actions
        ><v-spacer /><v-btn @click="cancel">取消</v-btn
        ><v-btn
          :disabled="!rect || rect[2] < 0.08 || rect[3] < 0.08"
          color="teal"
          variant="flat"
          @click="apply"
          >使用此范围</v-btn
        ></v-card-actions
      >
    </v-card>
  </v-dialog>
</template>
<script setup>
import {
  ref,
  computed,
  inject,
  nextTick,
  onMounted,
  onUnmounted,
  watch,
} from 'vue'
import { native, windows } from '../native'
import { useWindowPlay } from '../useWindowPlay.js'
import { useConfigManager } from '../composables/useConfigManager'
import { decode, fen, transition, twoPlies, localRepair, matchesSelection, beforeSelection, observeReveal } from '../vision.js'
const game = inject('game-state'),
  engine = inject('engine-state'),
  emit = defineEmits(['following'])
const mode = ref(''),
  label = ref(''),
  message = ref(''),
  turn = ref(''),
  paused = ref(false),
  selecting = ref(false),
  warn = ref(false),
  auto = ref(true),
  state = ref(null)
const canAccept = ref(false)
const preview = ref(''),
  rect = ref(null),
  active = ref(false),
  container = ref(null)
let prior = '',
  sequence = 0,
  pending = null,
  startAt = null,
  wasPaused = false,
  rejecting = false
let retrySent = false
let lastIssue = ''
let reviewKey = ''
let transientTimer = 0
function cancelWait() {
  rejecting = false
  clearTimeout(transientTimer)
  transientTimer = 0
  retrySent = false
  lastIssue = ''
  reviewKey = ''
}
const host = window
let stableKey = ''
let observed = null
const {
  side,
  armed,
  arming,
  allowed,
  hint,
  needsPermission,
  off,
  toggle,
  changed,
  wake,
  waitingForChange,
  retryNow,
} = useWindowPlay({
  native,
  route: () => windows ? 'mouse' : 'window',
  macRecovery: !windows,
  allowLanding: () => !pending && !rejecting && !preview.value && !paused.value,
  game,
  engine,
  mode,
  turn,
  state,
  warn,
  paused,
  auto,
  preview,
  analyse,
  sameFrame: () =>
    !rejecting &&
    !pending &&
    !!state.value &&
    stableKey === state.value.board + ':' + state.value.flipped,
})
function note(msg, bad = false) {
  message.value = msg
  warn.value = bad
  if (bad && (armed.value || arming.value))
    off('画面或局面不确定，已关闭自动走棋')
  canAccept.value = !rejecting && (!!pending || !!state.value?.uncertain)
}
const picking = ref(false)
const targets = ref([])
async function selectTarget(id) {
  picking.value = false
  try {
    await native('follow', { id })
  } catch (e) {
    note(String(e), true)
  }
}
function shortcut(e) {
  if (!e.ctrlKey || e.altKey || e.shiftKey || e.repeat || preview.value || picking.value) return
  const cmd = { l: 'pick', o: 'photo', i: 'clip', '.': 'end' }[e.key.toLowerCase()]
  if (cmd) {
    e.preventDefault()
    action(cmd)
  }
}
async function action(cmd) {
  try {
    if (windows && cmd === 'pick') {
      off()
      targets.value = await native('pick')
      picking.value = true
      return
    }
    await native(cmd)
  } catch (e) {
    note(String(e), true)
  }
}
function halt() {
  ++sequence
  if (engine.isThinking.value)
    engine.stopAnalysis({ playBestMoveOnStop: false })
  engine.analysis.value = ''
  engine.bestMove.value = ''
  engine.pvMoves.value = []
  engine.multiPvMoves.value = []
}
const { getAnalysisSettings } = useConfigManager()
// Reloading the same INI can replace the object and turn numbers into strings.
watch(
  () => {
    const s = getAnalysisSettings()
    return JSON.stringify([s.analysisMode, Number(s.movetime), Number(s.maxDepth),
      Number(s.maxThinkTime), Number(s.maxNodes), s.advancedScript || ''])
  },
  () => {
    if (!mode.value || !auto.value || !state.value || !turn.value ||
        pending || rejecting || paused.value || warn.value || state.value.uncertain) return
    analyse()
  },
)
async function analyse() {
  halt()
  const token = sequence
  await nextTick()
  if (
    !auto.value ||
    !turn.value ||
    !state.value ||
    state.value.uncertain ||
    warn.value ||
    paused.value
  )
    return
  if (game.validationStatus.value !== '正常') {
    note('暗子池与棋盘不一致，请调整数量', true)
    return
  }
  // 上一个局面的 bestmove 返回前，不允许下一次搜索抢先读到旧着法。
  for (
    let i = 0;
    i < 100 &&
    (engine.isStopping.value ||
      engine.isThinking.value ||
      !engine.isEngineLoaded.value);
    i++
  )
    await new Promise((r) => setTimeout(r, 60))
  if (
    token !== sequence ||
    !mode.value ||
    engine.isThinking.value ||
    !engine.isEngineLoaded.value
  )
    return
  const settings = { ...getAnalysisSettings() }
  engine.startAnalysis(settings, [], game.generateFen())
}
function load(p, side, counts, captured) {
  // 用规范朝向导入局面和暗子池，再恢复投屏所示方向。只给已知的行棋方启动计算。
  game.isBoardFlipped.value = false
  game.confirmFenInput(fen(p, side || 'red', counts, captured))
  if (p.flipped) game.toggleBoardFlip(true)
}
function describe() {
  const p = state.value
  if (!p) return
  if (p.lifted) note('选子高亮，等待落稳后复核', true)
  else if (p.review && p.uncertain)
    note(
      '通用识别已给出候选，请核对' + p.review + '，确认后点「接受当前局面」',
      true,
    )
  else if (p.uncertain)
    note('有 ' + p.uncertain + ' 枚棋子字形不清，请放大或重新框选', true)
  else if (!turn.value)
    note('已识别 ' + p.count + ' 枚棋子，请选红方或黑方走棋', true)
  else
    note(
      (paused.value ? '已暂停' : mode.value === 'live' ? '跟随中' : '已识别') +
        ' · ' +
        p.count +
        ' 枚棋子 · ' +
        (p.flipped ? '黑方在下' : '红方在下'),
    )
}
function setSide(side) {
  observed = null
  if (armed.value || arming.value) off('行棋方改变，请重新开启')
  if (pending) {
    note('请先接受当前局面或重新定位', true)
    return
  }
  turn.value = side
  if (state.value) {
    load(
      state.value,
      side,
      { ...game.unrevealedPieceCounts.value },
      { ...game.capturedUnrevealedPieceCounts.value },
    )
    describe()
    analyse()
  }
}
function commit(p, rebase = false) {
  let pool = { ...p.unseen },
    taken = {}
  const prev = state.value
  if (prev && (p.start || prev.flipped !== p.flipped)) changed(null, prev, p)
  if (p.start) turn.value = 'red'
  else if (prev && !rebase) {
    if (prev.board === p.board) {
      pool = { ...game.unrevealedPieceCounts.value }
      taken = { ...game.capturedUnrevealedPieceCounts.value }
    } else {
      const mv = transition(prev, p)
      const proof = observed && performance.now() < observed.expires ? observed : null
      const moves = mv ? [mv] : twoPlies(prev, p, turn.value, game.legalRecapture, proof)
      if (
        !moves ||
        (turn.value &&
          turn.value !== moves[0].turn &&
          !game.getAllLegalMovesForCurrentPosition().includes(moves[0].uci))
      ) {
        pending = p
        halt()
        note('变化不符合一步走棋，核对后可点「接受当前局面」', true)
        return
      }
      if (moves.length === 2 && moves[0].reveal && moves[0].uci.slice(2) === moves[1].uci.slice(2))
        off('已复核连续吃子，请核对后重新开启')
      changed(moves, prev, p)
      // 只扣除亲眼看到翻出的棋种，已知明子被吃时不放回池中。
      pool = { ...game.unrevealedPieceCounts.value }
      taken = { ...game.capturedUnrevealedPieceCounts.value }
      for (const step of moves) {
        if (!step.reveal) continue
        if (!pool[step.reveal]) {
          pending = p
          halt()
          note('暗子池与翻子不符，请核对局面', true)
          return
        }
        pool[step.reveal]--
      }
      turn.value = moves[moves.length - 1].turn
    }
  }

  halt()
  load(p, turn.value, pool, taken)
  state.value = p
  observed = null
  pending = null
  describe()
  nextTick(analyse)
}
const samples = ref({ enabled: true, count: 0, status: '', full: false })
const lastSample = ref(null)
let lastSaved = ''
async function changeSamples(enabled) {
  lastSaved = ''
  samples.value = await native('samples', { enabled })
}
function sendSample(frame, p, reason, details = []) {
  if (!frame.sampleID || mode.value !== 'live' || paused.value || preview.value)
    return
  const board = p?.board || ''
  // 一段连续动效只留一个样本，忽略棋子飞行时检测框的频繁跳动。
  const signature =
    (reason === '动画或遮挡'
      ? (state.value?.board || '未定位') + '-' + details[0]
      : '') ||
    board ||
    frame.boxes
      .map(
        (b) =>
          b[0] +
          '.' +
          Math.round(((b[2] - frame.grid[0]) * 8) / frame.grid[2]) +
          '.' +
          Math.round(((b[3] - frame.grid[1]) * 9) / frame.grid[3]),
      )
      .sort()
      .join('/')
  const item = {
    id: frame.sampleID,
    board,
    signature,
    reason,
    previous: state.value?.board || '',
    details,
  }
  lastSample.value = item
  if (
    !samples.value.enabled ||
    samples.value.full ||
    lastSaved === reason + signature
  )
    return
  native('sample', item).then((ok) => {
    if (ok) lastSaved = reason + signature
  })
}
function markMiss() {
  if (lastSample.value) native('sample', { ...lastSample.value, manual: true })
}
// 一次连续失败只补取一帧。计时独立于视频流，静止窗口没有下一帧时也能提示具体原因。
function waitForBoard(frame, issue, candidate = '') {
  const live = mode.value === 'live'
  const transient =
    live && (/等待|正在移动|偏离起始格/.test(issue) || frame.jj?.solid >= 5)
  sendSample(frame, null, transient ? '动画或遮挡' : '识别失败', [issue])
  prior = ''
  stableKey = ''
  pending = null
  canAccept.value = false
  if (!live || frame.covered) {
    cancelWait()
    rejecting = true
    if (!warn.value || message.value !== issue) {
      halt()
      note(issue, true)
    }
    return
  }
  rejecting = true
  reviewKey = candidate
  lastIssue = issue
  if (retrySent) {
    if (message.value !== issue) note(issue, true)
    return
  }
  if (transientTimer) return
  if (!state.value) note('正在复核棋盘…')
  // 第一帧异常立即阻断点击。给短暂翻子动画留出时间，避免反复中断分析。
  transientTimer = window.setTimeout(() => {
    transientTimer = 0
    if (!rejecting || paused.value || preview.value || mode.value !== 'live')
      return
    retrySent = true
    halt()
    note(lastIssue, true)
    native('retry').catch(() => {
      if (retrySent) note('无法刷新画面，请重新选择窗口', true)
    })
  }, 1400)
}

function update(frame) {
  if (!mode.value || paused.value || preview.value) return
  if (mode.value === 'live' && state.value && !pending) {
    const evidence = observeReveal(frame, state.value, turn.value)
    if (evidence) observed = { ...evidence, expires: performance.now() + 5000 }
  }
  if (mode.value === 'live' && !pending && matchesSelection(frame, state.value)) {
    const resume = warn.value && !selecting.value && !!turn.value
    cancelWait()
    selecting.value = true
    stableKey = ''
    prior = ''
    note('棋子已选中，保留当前分析，等待落子')
    if (resume) nextTick(analyse)
    return
  }
  if (selecting.value) {
    selecting.value = false
    describe()
  }
  let p
  try {
    if (mode.value === 'live' && !pending) {
      p = beforeSelection(frame, state.value, turn.value, game.getAllLegalMovesForCurrentPosition)
      if (p) selecting.value = true
    }
    if (!p) p = decode(frame)
  } catch (e) {
    waitForBoard(frame, e.message)
    return
  }
  if (p.lifted && mode.value === 'live' && state.value) {
    waitForBoard(frame, '棋子仍处于选中状态，请取消选中或完成走棋')
    return
  }
  const key = p.board + ':' + p.flipped
  if (p.review && mode.value === 'live') {
    // 辅助模型只提供人工核对的候选。动效期间一闪而过的结果不进入对局。
    const candidate = key + ':' + p.review
    const same =
      state.value?.board === p.board && state.value.flipped === p.flipped
    if (
      !(same && state.value.review === p.review) &&
      !(pending?.board === p.board && pending.review === p.review) &&
      (candidate !== reviewKey || !retrySent)
    ) {
      waitForBoard(frame, p.review + '字形不清，正在重新取图', candidate)
      return
    }
    if (same && state.value.review !== p.review) {
      state.value = p
      halt()
      describe()
    }
    prior = key
  }
  cancelWait()
  const diffs = state.value
    ? p.cells.filter((c, i) => state.value.cells[i] !== c).length
    : 0
  const reason = p.flags?.length
    ? '模型冲突或补检'
    : p.uncertain
      ? '待核对'
      : diffs === 1
        ? '单格变化'
        : state.value && state.value.count - p.count > 1
          ? '疑似漏子'
          : diffs > 2
            ? '多格变化'
            : '稳定局面'
  if (reason !== '稳定局面' || prior === p.board + ':' + p.flipped)
    sendSample(frame, p, reason, p.flags || [])
  if (p.uncertain && armed.value && p.board === state.value?.board)
    off('有棋子无法确认，已停止自动走棋')
  stableKey = p.uncertain || selecting.value ? '' : key
  // 同一识别结果至少通过两次检查，对静止窗口再检查最后一帧。
  if (mode.value === 'live' && key !== prior) {
    prior = key
    return
  }
  // 确认纠错不等于对方落子。保留轮次，清除失效的推荐，并要求手动重新开启自动走棋。
  const correction = localRepair(
    state.value,
    p,
    game.unrevealedPieceCounts.value,
  )
  if (correction) {
    if (armed.value || arming.value) off('棋盘已纠错，请核对后再开启')
    halt()
    load(p, turn.value, correction.pool, {
      ...game.capturedUnrevealedPieceCounts.value,
    })
    state.value = p
    pending = null
    describe()
    if (turn.value) nextTick(analyse)
    return
  }
  // 没有充足证据的原地变化只给出告警，不据此推断行棋方。
  if (
    state.value &&
    state.value.count === p.count &&
    state.value.cells.filter((c, i) => p.cells[i] !== c).length === 1
  ) {
    if (pending?.board !== p.board) {
      halt()
      pending = p
      note('单格有变化，已保留上一局面。请核对后接受或重新定位', true)
    }
    return
  }
  if (pending?.board === p.board) return
  if (
    state.value?.board === p.board &&
    state.value?.flipped === p.flipped &&
    (state.value.uncertain || state.value.manualReview) &&
    !p.uncertain
  ) {
    state.value = p
    pending = null
    describe()
    if (turn.value) nextTick(analyse)
    return
  }
  if (state.value?.board === p.board && state.value?.flipped === p.flipped) {
    if (
      pending ||
      (warn.value &&
        (!turn.value ||
          state.value.uncertain ||
          game.validationStatus.value === '正常'))
    ) {
      pending = null
      describe()
      if (!warn.value) analyse()
    }
    if (!windows && !frame.cached && !warn.value) wake('frame')
    return
  }
  commit(p)
}
function status(e) {
  observed = null
  selecting.value = false
  cancelWait()
  lastSample.value = null
  lastSaved = ''
  stableKey = ''
  off()
  if (e.state === 'warning') {
    prior = ''
    halt()
    note(e.message, true)
    return
  }
  if (mode.value || e.state !== 'off') halt()
  mode.value = e.state === 'off' ? '' : e.state
  paused.value = false
  preview.value = ''
  label.value = e.label
  state.value = null
  prior = ''
  pending = null
  turn.value = ''
  emit('following', !!mode.value)
  note(e.message)
  host.__VISION_FOLLOWING__ = !!mode.value
  document.documentElement.classList.toggle('vision-following', !!mode.value)
}
async function togglePause() {
  observed = null
  cancelWait()
  off()
  paused.value = !paused.value
  await native('pause', { value: paused.value })
  if (paused.value) {
    halt()
    note('已暂停，当前局面保留')
  } else {
    prior = ''
    note('正在同步…')
    if (state.value) {
      describe()
      analyse()
    }
  }
}
async function reset(accept) {
  observed = null
  selecting.value = false
  cancelWait()
  off()
  if (accept && pending) {
    turn.value = ''
    commit(pending, true)
    return
  }
  if (accept && state.value) {
    state.value.manualReview = true
    state.value.uncertain = 0
    describe()
    analyse()
    return
  }
  halt()
  state.value = null
  pending = null
  turn.value = ''
  prior = ''
  paused.value = false
  note('正在重新定位…')
  await native('region', { rect: [] })
}
async function crop() {
  observed = null
  cancelWait()
  off()
  wasPaused = paused.value
  try {
    await native('pause', { value: true })
    rect.value = null
    preview.value = await native('preview')
  } catch {
    await native('pause', { value: wasPaused })
    note('还没有收到窗口画面', true)
  }
}
function point(e) {
  const b = e.currentTarget.getBoundingClientRect(),
    clamp = (n) => Math.max(0, Math.min(1, n))
  return [
    clamp((e.clientX - b.left) / b.width),
    clamp((e.clientY - b.top) / b.height),
  ]
}
function start(e) {
  e.currentTarget.setPointerCapture(e.pointerId)
  startAt = point(e)
  active.value = true
  rect.value = null
}
function drag(e) {
  if (!active.value) return
  const [x, y] = point(e),
    [u, v] = startAt
  rect.value = [
    Math.min(u, x),
    Math.min(v, y),
    Math.abs(u - x),
    Math.abs(v - y),
  ]
}
function finish(e) {
  drag(e)
  active.value = false
}
const regionStyle = computed(() => {
  const [x, y, w, h] = rect.value
  return {
    left: x * 100 + '%',
    top: y * 100 + '%',
    width: w * 100 + '%',
    height: h * 100 + '%',
  }
})
async function cancel() {
  preview.value = ''
  await native('pause', { value: wasPaused })
}
async function apply() {
  halt()
  preview.value = ''
  state.value = null
  pending = null
  prior = ''
  paused.value = false
  note('正在识别选中范围…')
  await native('region', { rect: [...rect.value] })
}
// 手动修正已知吃掉的暗子后，按修正后的池重新计算。
watch(
  () => game.currentMoveIndex.value,
  () => {
    if (!mode.value || !state.value || pending || paused.value) return
    if (game.history.value[game.currentMoveIndex.value - 1]?.type !== 'adjust')
      return
    if (armed.value || arming.value) off('已修改暗子池，请核对后重新开启')
    describe()
    nextTick(analyse)
  },
)
onMounted(() => {
  if (windows) window.addEventListener('keydown', shortcut)
  host.onSampleStatus = (s) => {
    samples.value = s
  }
  native('samples').then(host.onSampleStatus)
  host.onScanBoxes = update
  host.onScanStatus = status
})
onUnmounted(() => {
  cancelWait()
  if (mode.value) native('end')
  window.removeEventListener('keydown', shortcut)
  delete host.onSampleStatus
  delete host.onScanBoxes
  delete host.onScanStatus
})
</script>
<style scoped>
.storage-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 12px;
}
.storage-line button {
  color: #008478;
  font-weight: 500;
}
.sample-row {
  display: flex;
  gap: 7px;
  align-items: center;
  font-size: 12px;
  line-height: 20px;
}
.sample-row label {
  font-size: 13px;
  cursor: pointer;
}
.sample-row span {
  opacity: 0.7;
  margin-right: auto;
}
.sample-row button {
  color: #008478;
  font-weight: 600;
  white-space: nowrap;
}
.sample-row button:disabled {
  opacity: 0.45;
}
.sample-note {
  font-size: 12px;
  color: #bb7116;
}
.best {
  font-size: 15px;
  font-weight: 600;
  color: #088678;
}
.vision {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.13);
  border-radius: 12px;
  padding: 12px 14px;
  display: grid;
  gap: 10px;
  background: rgba(0, 150, 136, 0.045);
}
.v-title-row,
.v-actions,
.v-turn {
  display: flex;
  align-items: center;
  gap: 7px;
}
.v-title-row {
  font-size: 15px;
  font-weight: 600;
  justify-content: space-between;
}
.v-title-row small,
.v-note {
  font-weight: 400;
  opacity: 0.7;
  font-size: 12px;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.v-actions button,
.v-turn button {
  flex: 1;
  min-height: 32px;
  background: rgb(var(--v-theme-surface));
  border-radius: 7px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.17);
  font-size: 13px;
  font-weight: 500;
}
.v-actions button:hover,
.v-turn button:hover {
  border-color: #018875;
}
.v-actions .primary,
.v-turn .sel {
  background: #007e70;
  color: white;
  border-color: #007e70;
}
.v-turn {
  font-size: 13px;
}
.v-turn button {
  flex: 0 1 60px;
  min-height: 27px;
}
.v-turn label {
  margin-left: auto;
  cursor: pointer;
}
input {
  vertical-align: middle;
  accent-color: #007e70;
}
.v-message {
  font-size: 13px;
  line-height: 1.45;
  color: #068472;
}
.notice {
  color: #be6712;
}
.roi-box {
  position: relative;
  width: fit-content;
  align-self: center;
  overflow: hidden;
}
.roi-box img {
  display: block;
  max-width: 100%;
  max-height: 67vh;
  cursor: crosshair;
  touch-action: none;
}
.roi {
  border: 2px solid #00ffb7;
  position: absolute;
  pointer-events: none;
  box-shadow: 0 0 0 1200px #0006;
  background:
    linear-gradient(to right, #00ffb7a0 1px, transparent 1px) 0 0/12.5% 100%,
    linear-gradient(#00ffb7a0 1px, transparent 1px) 0 0/100% 11.111%;
}
.move-block {
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  padding-top: 10px;
  display: grid;
  gap: 6px;
}
.v-turn .move-toggle {
  margin-left: auto;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  background: transparent;
  padding: 2px 0 2px 8px;
}
.move-toggle:disabled {
  opacity: 0.5;
  cursor: default;
}
.move-toggle i {
  display: block;
  width: 36px;
  height: 21px;
  border-radius: 20px;
  background: #8c999e;
  padding: 3px;
}
.move-toggle i:before {
  display: block;
  content: '';
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: white;
}
.move-toggle i.lit {
  background: #007e70;
}
.move-toggle i.lit:before {
  margin-left: 15px;
}
.play-hint,
.panic {
  font-size: 12px;
  line-height: 1.5;
}
.play-hint {
  opacity: 0.83;
}
.play-hint button {
  color: #007f79;
  text-decoration: underline;
}
.playing {
  color: #008472;
  font-weight: 600;
}
.panic kbd {
  border: 1px solid #aebabb;
  border-radius: 4px;
  padding: 0 4px;
  font-family: inherit;
}
</style>
<style>
.vision-following .chessboard-area .pieces {
  pointer-events: none;
}
.vision-following .chessboard-area .panel button:not(:first-child) {
  display: none;
}
.vision-following .chessboard-area .panel {
  bottom: -44px;
}
.vision-following .top-toolbar button[title='新对局'],
.vision-following .top-toolbar button[title='编辑局面'],
.vision-following .top-toolbar button[title='打开棋谱'],
.vision-following .top-toolbar button[title='查看/输入棋谱'] {
  pointer-events: none;
  opacity: 0.4;
}
</style>

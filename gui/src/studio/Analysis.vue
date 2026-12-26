<script setup>
import { depthLimitMs } from './analysisPolicy.js'
import EngineChoice from './EngineChoice.vue'
import { selectedModel } from './models.js'
import { inject, computed } from 'vue'
import {
  team,
  names,
  notation,
  roleAt,
  hidden,
  legal,
  parseMove,
  pvText,
} from './position.js'
import Material from './Material.vue'
const {
  s,
  prefs,
  scoreText,
  scoreTone,
  variant,
  link,
  e,
  engine,
  evalOf: score,
  opponentTurn,
  skippedOpponent,
  current,
  pos,
  result,
  check,
  openDialog,
  move,
  toggleSearch,
  refresh,
  showVariation,
  startAi,
  analysePiece,
  clearAnalysisCache,
  generationBlock,
} = inject('studio')
const ui = link.ui
const lines = computed(() =>
  e.fen === current.value.fen
    ? e.pv
    : score.value?.move
      ? [
          {
            ...score.value,
            pv: score.value.pv?.length ? score.value.pv : [score.value.move],
          },
        ]
      : [],
)
const active = computed(() => e.phase === 'thinking' || e.phase === 'stopping')
const metrics = computed(() => score.value || (active.value ? e.progress : {}))
const moveOf = computed(() =>
  e.fen === current.value.fen ? e.best || e.pv[0]?.pv[0] : score.value?.move,
)
const best = computed(() =>
  moveOf.value && legal(pos.value, ...parseMove(moveOf.value))
    ? notation(pos.value, moveOf.value)
    : '',
)
const blocked = computed(
  () =>
    s.review ||
    s.autoReplay ||
    s.preview ||
    s.ai !== 'off' ||
    (ui.mode &&
      (!ui.known ||
        ui.paused ||
        ui.phase !== 'locked' ||
        ui.manual ||
        link.series.state.triggered ||
        link.series.state.checkingButton)) ||
    result.value,
)
const limit = computed(() => {
  if (prefs.mode === 'time') return prefs.ms / 1000 + ' 秒'
  if (prefs.mode !== 'depth') return '持续分析'
  const autoMove =
    link.control.armed.value &&
    pos.value.turn === link.control.side.value &&
    !ui.estimated
  const ms = depthLimitMs(prefs, autoMove)
  return prefs.depth + ' 层' + (ms ? ' / ' + ms / 1000 + ' 秒' : '')
})
const heading = computed(
  () =>
    result.value ||
    (ui.mode && !ui.known
      ? '先确认行棋方'
      : best.value ||
        (e.phase === 'booting'
          ? '引擎加载中'
          : active.value
            ? '正在计算…'
            : skippedOpponent.value
              ? '等待我方走棋'
              : check.value
                ? '应将'
                : '等待分析')),
)
function darkSummary(m) {
  const [a, b] = parseMove(m),
    piece = names[roleAt(pos.value.cells, a)],
    victim = pos.value.cells[b]
  return (
    '按' +
    piece +
    '走法 · ' +
    (victim === '.'
      ? '落子翻开'
      : hidden(victim)
        ? '吃暗子后翻开'
        : '吃' + names[victim] + '后翻开')
  )
}
function setRange(n) {
  prefs.pv = n
  if (!blocked.value && e.phase !== 'off') refresh(true)
}
function changeOpponent() {
  // 我方回合无需打断当前分析；对手回合立即按新开关开始或停止。
  if (opponentTurn.value) refresh()
}
function number(n) {
  return !n
    ? '—'
    : n >= 1e6
      ? (n / 1e6).toFixed(1) + ' M'
      : n > 999
        ? Math.round(n / 1000) + ' k'
        : String(n)
}
</script>
<template>
  <div class="pane">
    <EngineChoice />
    <section class="summary">
      <div class="row">
        <span class="overline">{{
          ui.mode && !ui.known
            ? '连线局面'
            : team(pos.turn) + ' · ' + (s.analysisMode || '推荐着法')
        }}</span>
        <span class="spacer"></span>
        <span
          v-if="score"
          class="eval"
          :class="scoreTone(score)"
          title="我方得分，正分表示我方占优"
          >{{ scoreText(score) }}</span
        >
      </div>
      <div class="row best-line">
        <strong>{{ heading }}</strong>
        <span class="spacer"></span>
        <button
          v-if="best && !ui.mode && !result"
          :disabled="!!blocked"
          class="play-one"
          @click="move(moveOf)"
          title="在本地棋盘走推荐着法"
        >
          走此步 <i aria-hidden="true" class="mdi mdi-arrow-right"></i>
        </button>
      </div>
      <div class="metrics">
        <span
          >深度 <b>{{ metrics.depth || '—' }}</b></span
        >
        <span
          >节点 <b>{{ number(metrics.nodes) }}</b></span
        >
        <span title="引擎上一次报告的搜索用时"
          >引擎用时
          <b>{{
            metrics.time ? (metrics.time / 1000).toFixed(2) + ' s' : '—'
          }}</b></span
        >
      </div>
      <div v-if="s.analysisHit" class="library-hit" role="status">
        <i aria-hidden="true" class="mdi mdi-database-check-outline"></i>
        命中本地局面库，未重新调用引擎
      </div>
    </section>
    <div
      v-if="e.phase === 'error' || (e.detail && e.phase !== 'ready')"
      class="note error"
    >
      <span>{{ e.detail }}</span
      ><button
        class="textlink"
        @click="
          ($event) => {
            engine.wake(variant, true)
            refresh(true)
          }
        "
      >
        重连引擎
      </button>
    </div>
    <div class="actions" v-if="s.ai === 'off'">
      <button
        class="standard solid"
        :disabled="!!blocked"
        @click="toggleSearch"
      >
        <i
          aria-hidden="true"
          class="mdi"
          :class="active ? 'mdi-stop-circle-outline' : 'mdi-chart-line'"
        ></i
        >{{ active ? '停止分析' : s.analysisHit ? '重新分析' : '开始分析' }}
      </button>
      <button
        v-if="!ui.mode"
        :disabled="!!blocked"
        class="standard"
        @click="openDialog('ai')"
      >
        <i aria-hidden="true" class="mdi mdi-robot-outline"></i>人机对弈
      </button>
      <button v-else class="standard" @click="s.tab = 'link'">
        <i aria-hidden="true" class="mdi mdi-monitor"></i>连线控制
      </button>
    </div>
    <div class="actions" v-else>
      <button class="standard" @click="engine.finishNow()" :disabled="!active">
        立即出招
      </button>
      <button class="standard danger" @click="startAi('off')">
        退出{{ s.ai === 'both' ? '机机' : '人机' }}对弈
      </button>
    </div>
    <div class="row compact search-controls">
      <label class="switch"
        ><input
          type="checkbox"
          v-model="prefs.auto"
          @change="refresh()"
        /><span></span>自动分析</label
      >
      <label
        v-if="s.ai === 'off'"
        class="switch"
        title="是否分析对手走法。关闭后只在己方回合自动分析，手动“开始分析”不受限制。"
      >
        <input
          type="checkbox"
          v-model="prefs.analyzeOpponent"
          aria-label="分析对手走法"
          @change="changeOpponent"
        /><span></span>分析对手</label
      >
      <button class="quiet" @click="openDialog('settings')">
        {{ limit }} ·
        {{ e.threads || (e.model === 'eleeye' ? 1 : prefs.threads) }} 线程<i
          aria-hidden="true"
          class="mdi mdi-tune-variant"
        ></i>
      </button>
    </div>
    <button
      v-if="!ui.mode && s.selected >= 0"
      class="small pale"
      :disabled="!!blocked"
      @click="analysePiece"
    >
      只分析选中棋子的走法
    </button>
    <section class="group">
      <div class="group-heading">
        <h3>候选着法</h3>
        <div class="seg tiny">
          <button
            v-for="n in selectedModel(variant, prefs).multi
              ? [1, 3, ![1, 3, 5].includes(prefs.pv) ? prefs.pv : 5]
              : [1]"
            :class="{ on: prefs.pv === n }"
            :key="n"
            @click="setRange(n)"
          >
            {{ n }} 路
          </button>
        </div>
      </div>
      <div v-if="lines.length && !s.review" class="variations">
        <div
          v-for="(entry, i) in lines"
          :key="i"
          class="variation"
          :class="{ first: !i }"
        >
          <span class="number">{{ entry.rank || i + 1 }}</span>
          <div class="grow">
            <div class="row">
              <b>{{ notation(pos, entry.pv[0]) }}</b>
              <span class="mono muted smalltext">{{ entry.pv[0] }}</span>
              <span class="spacer"></span
              ><b
                class="smalltext"
                :class="scoreTone(entry)"
                title="我方得分"
                >{{ scoreText(entry) }}</b
              >
            </div>
            <div class="pv ellipsis" :title="entry.pv.join(' ')">
              {{
                hidden(pos.cells[parseMove(entry.pv[0])[0]])
                  ? darkSummary(entry.pv[0])
                  : pvText(pos, entry.pv, 6).split('  ').slice(1).join('　') ||
                    '—'
              }}
            </div>
          </div>
          <button
            v-if="!ui.mode"
            class="icon mini"
            :title="
              hidden(pos.cells[parseMove(entry.pv[0])[0]])
                ? '走这步棋'
                : '试走变化'
            "
            :disabled="!!blocked"
            @click="
              hidden(pos.cells[parseMove(entry.pv[0])[0]])
                ? move(entry.pv[0])
                : showVariation(entry.pv)
            "
          >
            <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
          </button>
        </div>
      </div>
      <div v-else class="empty-mini">
        {{
          result ||
          (ui.mode && !ui.known
            ? '请在连线页选择行棋方'
            : s.review
              ? '正在逐步复盘'
              : active
                ? '正在计算，完成后显示候选…'
                : skippedOpponent
                  ? '已关闭对手走法分析，等待我方行棋'
                  : '开始分析后显示候选及后续变化')
        }}
      </div>
    </section>
    <Material />
    <section class="group analysis-tools">
      <h3>分析工具</h3>
      <div class="row spread">
        <label class="switch"
          ><input type="checkbox" v-model="prefs.arrows" /><span></span
          >推荐箭头</label
        >
        <label class="switch"
          ><input type="checkbox" v-model="prefs.replyArrow" /><span></span
          >预测应手</label
        >
      </div>
      <div class="row compact spread library-row">
        <label
          class="switch"
          title="开启后，分析完成的推荐会保存到本机；再次遇到相同局面、引擎和搜索限制时直接复用，不调用引擎。"
        >
          <input
            type="checkbox"
            v-model="prefs.analysisLibrary"
            aria-label="本地局面库"
          /><span></span>本地局面库</label
        >
        <span class="muted smalltext">{{
          s.analysisCount ? '已保存 ' + s.analysisCount + ' 个局面' : '尚无缓存'
        }}</span>
        <button
          v-if="s.analysisCount"
          class="textlink"
          title="清空全部本地保存的分析结果"
          @click="clearAnalysisCache"
        >
          清空
        </button>
      </div>
      <div class="row compact spread generate-row">
        <button
          class="textlink"
          :disabled="!!generationBlock"
          @click="openDialog('generate')"
        >
          预生成局面库
        </button>
        <span class="muted smalltext">{{
          generationBlock || '按当前引擎设置批量计算'
        }}</span>
      </div>
      <div class="row compact spread">
        <button class="textlink" @click="openDialog('book')">开局库</button>
        <button class="textlink" @click="openDialog('log')">引擎输出</button>
      </div>
    </section>
  </div>
</template>
<style scoped>
.studio .search-controls {
  justify-content: space-between;
  gap: 4px;
  flex-wrap: wrap;
  row-gap: 8px;
}
.library-hit {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 9px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
}
.library-hit .mdi {
  font-size: 15px;
}
.generate-row {
  flex-wrap: wrap;
}
.library-row,
.generate-row {
  margin-top: 8px;
}
</style>

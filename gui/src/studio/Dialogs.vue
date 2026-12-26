<script setup>
import { windows } from '../native'
import BookDesk from './BookDesk.vue'
import League from './League.vue'
import TimeControl from './TimeControl.vue'
import { editableOption } from './engine.js'
import ControlStatus from './ControlStatus.vue'
import EngineChoice from './EngineChoice.vue'
import { version } from '../../package.json'
import { selectedModel } from './models.js'
import NumberField from './NumberField.vue'
import { maxBatch } from './precompute.js'
import {
  logicalThreads,
  MAX_DEPTH,
  MAX_DEPTH_SECONDS,
  MAX_PV,
  hashLimit,
  numericSettings,
  engineResources,
} from './hardware.js'
import { ref, computed, inject, watch } from 'vue'
import {
  notation,
  names,
  choices,
  modeTitle,
  validate,
  estimatePool,
} from './position.js'
import Pool from './Pool.vue'
const {
  s,
  prefs,
  variant,
  pos,
  link,
  book,
  e,
  engine,
  current,
  openDialog,
  closeDialog,
  applySettings,
  create,
  startAi,
  loadGame,
  libraryAction,
  saveMeta,
  exportGame,
  legacyAutosave,
  legacy,
  loadFile,
  importText,
  bookAction,
  changeBranch,
  acceptFlip,
  persistExercise,
  journal,
  exportJournal,
  applyCorrection,
  recordStats,
  textPreview,
  loadParsed,
  prepareBatch,
  confirmBatch,
  confirmCaptureReview,
  confirmPool,
  startGeneration,
  stopGeneration,
  generationBlock,
  refresh,
} = inject('studio')
const u = link.ui
const maxThreads = logicalThreads()
const maxHash = hashLimit()
const maxSecondary = hashLimit(true)
const optionModel = computed(() => selectedModel(variant.value, s.form))
const batchModel = computed(() => selectedModel(variant.value, prefs))
const batchResources = computed(() =>
  engineResources(
    prefs,
    batchModel.value.id,
    e.model === batchModel.value.id ? e.options : [],
  ),
)
const validCount = computed(
  () =>
    Number.isInteger(prefs.generateCount) &&
    prefs.generateCount >= 1 &&
    prefs.generateCount <= maxBatch,
)
const estimate = computed(() => {
  if (!validCount.value || prefs.mode !== 'time') return ''
  const seconds = Math.ceil((prefs.ms * prefs.generateCount) / 1000)
  if (seconds < 60) return seconds + ' 秒'
  if (seconds < 3600) return Math.ceil(seconds / 60) + ' 分钟'
  return (seconds / 3600).toFixed(1) + ' 小时'
})
const projected = computed(() =>
  engineResources(
    s.form,
    optionModel.value.id,
    e.model === optionModel.value.id ? e.options : [],
  ),
)
function applyClock(form) {
  const { clock, inc } = numericSettings(form, prefs)
  prefs.clock = clock
  prefs.inc = inc
}
const file = ref(),
  bookFile = ref(),
  batchFile = ref(),
  region = ref(null),
  start = ref(null),
  confirmDelete = ref(''),
  tab = ref('settings')
const namesMap = {
  generate: '预生成局面库',
  exercise: '存为练习',
  correction: '校正揭示记录',
  settings: '参数与外观',
  league: '本地引擎双局赛',
  log: '引擎与连接记录',
  new: '新建棋局',
  library: '本机棋谱库',
  save: '保存与导出',
  import: '导入棋谱',
  fen: '输入 FEN',
  book: '开局库',
  ai: '人机对弈',
  help: '操作与快捷键',
  prune: '删除分支',
  crop: '框选棋盘',
  capture: '确认被吃暗子',
  pool: '校正暗子池',
  classic: '切换到经典界面',
}
const results = [
  ['*', '未结束'],
  ['1-0', '红胜'],
  ['0-1', '黑胜'],
  ['1/2-1/2', '和棋'],
]
const aiModes = [
  ['off', '双人打谱'],
  ['black', '我执红方'],
  ['red', '我执黑方'],
  ['both', '电脑对弈'],
]
const filtered = computed(() =>
  s.shelf.filter(
    (r) =>
      (!s.onlyStar || r.star) &&
      (!s.filterVariant || s.filterVariant === r.variant) &&
      (!s.onlyPosition ||
        (variant.value === r.variant &&
          r.positions?.includes(
            current.value.fen.split(' ').slice(0, 4).join(' '),
          ))) &&
      [
        r.title,
        r.red,
        r.black,
        modeTitle(r.variant),
        ...Object.values(r.meta || {}),
        new Date(r.date).toLocaleDateString(),
      ].some((v) => v?.includes(s.query)),
  ),
)
const close = () => {
  if (s.pending) s.pending = null
  else closeDialog()
}
watch(
  () => s.modal,
  () => {
    tab.value = s.initialTab || 'settings'
    if (s.modal === 'settings') s.form.tuning[e.model] ||= {}
    start.value = null
    confirmDelete.value = ''
    region.value = (u.region || u.lastGrid || []).slice()
  },
)
function point(e) {
  const b = e.currentTarget.getBoundingClientRect()
  const clamp = (f) => Math.max(0, Math.min(1, f))
  return [
    clamp((e.clientX - b.x) / b.width),
    clamp((e.clientY - b.y) / b.height),
  ]
}
function down(e) {
  start.value = point(e)
  e.currentTarget.setPointerCapture(e.pointerId)
}
function drag(e) {
  if (!start.value) return
  const [x, y] = start.value,
    [a, b] = point(e)
  region.value = [
    Math.min(x, a),
    Math.min(y, b),
    Math.abs(x - a),
    Math.abs(y - b),
  ]
}
const box = computed(() => {
  const [x, y, w, h] = region.value || []
  return {
    left: x * 100 + '%',
    top: y * 100 + '%',
    width: w * 100 + '%',
    height: h * 100 + '%',
  }
})
function begin() {
  const f = s.form
  applyClock(f)
  prefs.reveal = f.reveal
  create(
    f.type,
    f.ai,
    f.ai === 'red' ? 'black' : f.ai === 'black' ? 'red' : f.bottom,
  )
}
function launchAi() {
  applyClock(s.form)
  startAi(s.form.ai)
}
const issue = computed(() =>
  s.form.pool ? validate(s.form.pool, { strict: !u.mode || u.known }) : '',
)
const commands = [
  ['⌘ N', '新建对局'],
  ['⌘ L', '选择游戏或投屏窗口'],
  ['⌘ O / ⌘ I', '打开图片 / 识别剪贴板'],
  ['⌘ .', '停止窗口跟随'],
  ['⌃ ⌥ .', '紧急停止走棋和续盘'],
  ['⌘ F / ⌘ E', '翻转棋盘 / 编辑局面'],
  ['⌘ U / ⌘ S', '导入棋谱 / 保存与导出'],
  ['← →', '后退 / 前进'],
  ['Home / End', '开局 / 末局'],
  ['⌘ ⇧ M', '切换悬浮棋盘'],
  ['⌘ K', '开始或停止分析'],
  ...(!windows
    ? [
        ['空格', '持续分析 / 停止'],
        ['U / F', '悔棋 / 翻转视图'],
        ['⌘ B', '本机棋谱库'],
        ['⌘ ⇧ R', '只让本手提前收招'],
      ]
    : []),
  ['⌘ ,', '打开设置'],
  ['右键拖动', '画箭头，再画一次移除'],
  ...(!windows
    ? [
        ['⌘ 1 至 4', '切换四种布局'],
        ['棋盘获焦时', '方向键选点，回车落子'],
        ['右键单击', '分析此子、限定或排除落点'],
      ]
    : []),
]
</script>
<template>
  <div
    v-if="(s.modal && s.modal !== 'series') || s.pending"
    class="scrim"
    @click.self="!s.generation?.running && close()"
  >
    <article
      class="dialog"
      role="dialog"
      aria-modal="true"
      :class="{
        'engine-settings': s.modal === 'settings' && tab === 'settings',
        config: s.modal === 'settings',
        big: [
          'league',
          'book',
          'pool',
          'log',
          'help',
          'library',
          'crop',
        ].includes(s.modal),
      }"
    >
      <div class="dialog-head row">
        <h2>
          {{ s.pending ? '确认翻子' : namesMap[s.modal] }}
        </h2>
        <span class="spacer"></span>
        <button class="icon" title="关闭" @click="close">
          <i aria-hidden="true" class="mdi mdi-close"></i>
        </button>
      </div>
      <div class="dialog-body">
        <template v-if="s.pending">
          <h3>{{ notation(pos, s.pending.uci) }}</h3>
          <p>实际翻出的棋子</p>
          <div class="actions choice">
            <button
              v-for="c in choices(pos.pool, pos.turn)"
              :key="c"
              :class="{
                pale: s.pending.reveal === c,
                red: pos.turn === 'red',
              }"
              @click="s.pending.reveal = c"
            >
              {{ names[c] }} ×{{ pos.pool[c] }}
            </button>
          </div>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              :disabled="!s.pending.reveal"
              @click="acceptFlip"
            >
              落子
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'generate'">
          <h3>{{ batchModel.name }}</h3>
          <p class="muted smalltext">
            {{
              prefs.mode === 'depth'
                ? '深度 ' +
                  prefs.depth +
                  ' 层' +
                  (prefs.depthSeconds
                    ? '，每局面最多 ' + prefs.depthSeconds + ' 秒'
                    : '')
                : '每局面 ' + prefs.ms + ' ms'
            }}
            · {{ batchResources.threads }} 线程 · {{ batchResources.hash }} MB ·
            {{ batchModel.multi ? prefs.pv : 1 }} 路候选
          </p>
          <label class="field"
            >推演起点
            <select v-model="s.form.current" :disabled="s.generation?.running">
              <option :value="false">标准开局</option>
              <option :value="true">当前局面</option>
            </select>
          </label>
          <label class="field"
            >新增局面数
            <NumberField
              v-model="prefs.generateCount"
              label="新增局面数"
              :max="maxBatch"
              :disabled="s.generation?.running"
            />
          </label>
          <p class="muted smalltext" v-if="estimate && !s.generation?.running">
            预计搜索用时约 {{ estimate }}，不含读写和启动时间。
          </p>
          <p class="muted smalltext">
            优先推演引擎推荐的走法{{
              variant === 'jieqi' ? '及可能的翻子结果' : ''
            }}，跳过已有评分。
            开始后会开启本地局面库并占用引擎。关闭窗口会停止生成，已保存的局面会保留。
          </p>
          <div v-if="s.generation" class="generation-status" role="status">
            <div class="row spread">
              <b>{{
                s.generation.message ||
                (s.generation.cancel ? '正在停止' : '正在生成')
              }}</b>
              <span>{{ s.generation.done }} / {{ s.generation.target }}</span>
            </div>
            <progress :max="s.generation.target" :value="s.generation.done" />
            <div class="muted smalltext">
              已跳过 {{ s.generation.skipped }} 个已有局面 ·
              {{ s.generation.failed }} 个未取得完整评分
            </div>
          </div>
          <div class="end">
            <button
              v-if="s.generation?.running"
              class="standard danger"
              :disabled="s.generation.cancel"
              @click="stopGeneration"
            >
              停止生成
            </button>
            <template v-else>
              <button class="standard" @click="close">关闭</button>
              <button
                class="standard solid"
                :disabled="!validCount || !!generationBlock"
                @click="startGeneration"
              >
                开始生成
              </button>
            </template>
          </div>
        </template>
        <template v-else-if="['new', 'ai'].includes(s.modal)">
          <template v-if="s.modal === 'new'">
            <div class="seg wide">
              <button
                v-for="v of ['jieqi', 'xiangqi']"
                :class="{ on: s.form.type === v }"
                :key="v"
                @click="s.form.type = v"
              >
                {{ modeTitle(v) }}
              </button>
            </div>
            <div v-if="s.form.type === 'jieqi'" class="field">
              <span>手动走子时</span
              ><select v-model="s.form.reveal">
                <option value="random">己方暗子按暗池随机翻</option>
                <option value="free">己方暗子自己指定</option>
              </select>
            </div>
          </template>
          <div class="choice-grid">
            <button
              v-for="[val, title] in aiModes.filter(
                ([v]) => v !== 'off' || s.modal === 'new',
              )"
              :key="val"
              :class="{ picked: s.form.ai === val }"
              @click="s.form.ai = val"
            >
              <i
                aria-hidden="true"
                class="mdi"
                :class="
                  val === 'both'
                    ? 'mdi-robot-outline'
                    : val === 'off'
                      ? 'mdi-account-multiple-outline'
                      : 'mdi-account-outline'
                "
              ></i
              >{{ title }}
            </button>
          </div>
          <label class="field"
            >每方用时
            <NumberField
              v-model="s.form.clock"
              label="每方用时"
              :min="0"
              :max="600"
              unit="分钟"
            />
          </label>
          <label class="field" v-if="s.form.clock"
            >每步加秒
            <NumberField
              v-model="s.form.inc"
              label="每步加秒"
              :min="0"
              :max="300"
              unit="秒"
            />
          </label>
          <p v-else class="muted smalltext">每方用时填 0 时不限时。</p>
          <p class="muted smalltext" v-if="s.modal === 'ai'">
            从当前局面继续。电脑用时按分析参数设置。
          </p>
          <p
            class="muted smalltext"
            v-else-if="u.mode || s.doc.nodes.length > 1"
          >
            开始新局将结束当前跟随或对局。{{
              prefs.autoCollectGames
                ? '已有着法的棋谱会自动归档。'
                : '需要保留时请先保存棋谱。'
            }}
          </p>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              @click="s.modal === 'new' ? begin() : launchAi()"
            >
              开始对局
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'settings'">
          <div class="seg wide">
            <button
              v-for="t in [
                ['settings', '引擎'],
                ...(!windows ? [['time', '用时']] : []),
                ['display', '棋盘'],
                ['link', '连线'],
              ]"
              :class="{ on: tab === t[0] }"
              @click="tab = t[0]"
              :key="t[0]"
            >
              {{ t[1] }}
            </button>
          </div>
          <TimeControl v-if="tab === 'time' && !windows" />
          <template v-else-if="tab === 'settings'">
            <EngineChoice settings />
            <div v-if="!windows" class="row spread">
              <span>拆棋模式</span><b>持续分析</b
              ><button class="quiet" @click="tab = 'time'">
                自动走棋用时<i class="mdi mdi-chevron-right"></i>
              </button>
            </div>
            <template v-if="windows">
              <div class="field">
                <span>搜索上限</span
                ><select v-model="s.form.mode">
                  <option value="time">固定用时</option>
                  <option value="depth">固定深度</option>
                  <option value="infinite">持续分析</option>
                </select>
              </div>
              <label class="field" v-if="s.form.mode !== 'depth'">
                {{ s.form.mode === 'time' ? '每步用时' : '电脑走棋用时' }}
                <NumberField
                  v-model="s.form.ms"
                  label="每步用时"
                  :min="100"
                  :max="120000"
                  unit="ms"
                />
              </label>
              <template v-else>
                <label class="field"
                  >深度
                  <NumberField
                    v-model="s.form.depth"
                    label="搜索深度"
                    :max="MAX_DEPTH"
                  />
                </label>
                <label class="field"
                  >深度搜索用时上限
                  <NumberField
                    v-model="s.form.depthSeconds"
                    label="深度搜索用时上限"
                    :min="0"
                    :max="MAX_DEPTH_SECONDS"
                    unit="秒"
                  />
                </label>
                <label class="field"
                  >自动走棋用时上限
                  <NumberField
                    v-model="s.form.autoDepthMs"
                    label="自动走棋用时上限"
                    :min="0"
                    :max="120000"
                    unit="ms"
                  />
                </label>
                <p class="smalltext muted">
                  限时填 0
                  可取消对应限制。达到深度或时间上限就取招，自动走棋取较短的有效限时。
                </p>
              </template>
            </template>
            <label class="field" v-if="optionModel.id !== 'eleeye'">
              线程数
              <NumberField
                v-model="s.form.threads"
                label="线程数"
                :max="maxThreads"
              />
            </label>
            <div v-else class="field">线程数 <b>象眼固定 1 线程</b></div>
            <label class="field"
              >置换表内存
              <NumberField
                v-model="s.form.hash"
                label="置换表内存"
                :max="maxHash"
                unit="MB"
              />
            </label>
            <p class="smalltext muted" v-if="optionModel.id === 'eleeye'">
              象眼使用 16 至 1024 MB 的二次幂容量，本次使用
              {{ projected.hash }} MB，搜索最多 32 层。
            </p>
            <p v-else class="smalltext muted">
              本机
              {{
                maxThreads
              }}
              个可用逻辑核。置换表用于缓存搜索结果，独立于模型和其他内存。
              <span v-if="s.form.hash > maxHash / 2"
                >大容量置换表可能影响其他应用，建议按需分配。</span
              >
            </p>
            <label class="field" v-if="optionModel.multi"
              >候选路数
              <NumberField
                v-model="s.form.pv"
                label="候选路数"
                :max="MAX_PV"
                unit="路"
              />
            </label>
            <details v-if="!windows" class="group secondary-settings">
              <summary>
                副引擎资源 · {{ s.form.compareThreads }} 线程 /
                {{ s.form.compareHash }} MB
              </summary>
              <label class="field"
                >副引擎线程
                <NumberField
                  v-model="s.form.compareThreads"
                  label="副引擎线程"
                  :max="maxThreads"
                />
              </label>
              <label class="field"
                >副引擎置换表
                <NumberField
                  v-model="s.form.compareHash"
                  label="副引擎置换表"
                  :max="maxSecondary"
                  unit="MB"
                />
              </label>
              <p class="smalltext muted">
                下次启动双引擎对比时生效。两个引擎会同时占用资源。
              </p>
            </details>
            <label class="field"
              >每步自动分析<input
                type="checkbox"
                :disabled="link.control.armed.value"
                v-model="s.form.auto"
            /></label>
            <label class="field"
              >本机自动归档已走棋局<input
                type="checkbox"
                v-model="s.form.autoCollectGames"
            /></label>
            <template v-if="!windows">
              <label class="field"
                >系统过热时暂停预测<input
                  type="checkbox"
                  v-model="s.form.energy"
              /></label>
              <label class="field"
                >记录本机诊断事件<input
                  type="checkbox"
                  v-model="s.form.diagnostic"
              /></label>
              <details
                class="group"
                v-if="
                  e.options.length &&
                  e.model === selectedModel(variant, s.form).id
                "
              >
                <summary>当前引擎选项 · {{ e.options.length }} 项</summary>
                <div class="opts-grid" v-if="s.form.tuning[e.model]">
                  <p class="muted smalltext">
                    仅开放已声明且可安全调整的参数。恢复默认后下次加载生效。
                  </p>
                  <div
                    class="field"
                    v-for="opt in e.options.filter(editableOption)"
                    :key="opt.name"
                  >
                    <span>{{ opt.name }}</span>
                    <input
                      v-if="opt.type === 'spin'"
                      type="number"
                      :min="opt.min"
                      :max="opt.max"
                      :placeholder="opt.initial"
                      v-model.number="s.form.tuning[e.model][opt.name]"
                    />
                    <input
                      v-else
                      type="checkbox"
                      :checked="
                        s.form.tuning[e.model][opt.name] ??
                        opt.initial === 'true'
                      "
                      @change="
                        s.form.tuning[e.model][opt.name] = $event.target.checked
                      "
                    />
                    <button
                      class="quiet"
                      @click="delete s.form.tuning[e.model][opt.name]"
                    >
                      复位
                    </button>
                  </div>
                  <p class="muted smalltext" style="overflow-wrap: anywhere">
                    {{ e.options.map((o) => o.name).join(' · ') }}
                  </p>
                </div>
              </details>
            </template>
          </template>
          <template v-else-if="tab === 'display'">
            <template v-if="!windows">
              <label class="field"
                >界面字号<select v-model.number="s.form.scale">
                  <option v-for="n in [95, 100, 110, 120]" :value="n">
                    {{ n }}%
                  </option>
                </select></label
              >
              <label class="field"
                >宽屏工具栏显示文字<input
                  type="checkbox"
                  v-model="s.form.toolLabels"
              /></label>
              <label class="field"
                >高对比度<input type="checkbox" v-model="s.form.contrast"
              /></label>
              <label class="field"
                >棋盘坐标<select v-model="s.form.coordinates">
                  <option value="chinese">中文路数</option>
                  <option value="iccs">ICCS 坐标</option>
                </select></label
              >
              <label class="field"
                >候选记谱<select v-model="s.form.viewNotation">
                  <option value="cn">中文</option>
                  <option value="iccs">ICCS</option>
                </select></label
              >
              <label class="field"
                >棋子材质<select v-model="s.form.pieceType">
                  <option value="classic">跟随棋盘</option>
                  <option value="wood">木纹</option>
                  <option value="porcelain">白瓷</option>
                  <option value="paper">素色</option>
                </select></label
              >
              <label class="field"
                >主箭头颜色<select v-model="s.form.arrowTone">
                  <option value="jade">青绿</option>
                  <option value="blue">靛蓝</option>
                  <option value="violet">紫色</option>
                </select></label
              >
              <label class="field"
                >候选箭头上限<select v-model.number="s.form.candidateArrows">
                  <option v-for="n in [1, 2, 3, 4, 5]" :key="n" :value="n">
                    {{ n }} 路
                  </option>
                </select></label
              >
              <label class="field"
                >显示上一步<input type="checkbox" v-model="s.form.lastHint"
              /></label>
              <label class="field"
                >单键快捷操作<input type="checkbox" v-model="s.form.keyboard"
              /></label>
              <label class="field"
                >着法播报<select v-model="s.form.announce">
                  <option value="off">关闭</option>
                  <option value="all">双方</option>
                  <option value="mine">仅我方</option>
                  <option value="other">仅对手</option>
                </select></label
              >
            </template>
            <label class="field"
              >界面主题<select v-model="s.form.theme">
                <option value="auto">跟随系统</option>
                <option value="light">浅色</option>
                <option value="dark">深色</option>
              </select></label
            >
            <label class="field"
              >棋盘<select v-model="s.form.surface">
                <option value="maple">暖枫木</option>
                <option value="jade">青玉</option>
                <option value="paper">素笺</option>
              </select></label
            >
            <label class="field"
              >棋子字形<select v-model="s.form.style">
                <option value="ink">传统</option>
                <option value="simple">简体</option>
              </select></label
            >
            <label
              class="field"
              v-for="[k, v] of [
                ['guide', '可走位置提示'],
                ['coords', '棋盘路数'],
                ['arrows', '推荐箭头'],
                ['replyArrow', '预测应手'],
                ['hints', '显示暗子起始走法'],
                ['blind', '盲棋练习 · 悬停看子'],
                ['sound', '落子音效'],
              ]"
              :key="k"
              >{{ v }}<input type="checkbox" v-model="s.form[k]"
            /></label>
          </template>
          <template v-else>
            <p class="note">
              开启自动走棋前，请先确认棋盘和轮次。<span v-if="!windows"
                >需要自动续盘时，在「连线」里点击「截图选点」。</span
              >
            </p>
            <label class="field"
              >识别方式<select v-model="s.form.reader">
                <option value="auto">按棋种自动</option>
                <option value="board">象棋 90 格</option>
                <option value="wood">揭棋 JJ 木纹</option>
                <option value="general">揭棋通用</option>
              </select></label
            >
            <label class="field"
              >采样速率
              <NumberField
                v-model="s.form.hz"
                label="采样速率"
                :min="6"
                :max="12"
                unit="帧/秒"
              />
            </label>
            <label class="field"
              >选子与落子间隔
              <NumberField
                v-model="s.form.gap"
                label="选子与落子间隔"
                :min="windows ? 160 : 140"
                :max="550"
                unit="ms"
              />
            </label>
            <ControlStatus v-if="!windows" />
            <p class="smalltext muted">
              实际识别速度取决于窗口大小和计算耗时。关闭或切换窗口后需要重新选择。只有允许使用引擎的场合才可启用自动走棋。
            </p>
          </template>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button class="standard solid" @click="applySettings">
              应用设置
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'crop'">
          <p>从左上角交点拖到右下角交点，检查网格是否落在棋子中心。</p>
          <div class="crop-area">
            <div
              class="crop-stage"
              @pointerdown.prevent="down"
              @pointermove="drag"
              @pointerup="
                ($event) => {
                  drag($event)
                  start = null
                }
              "
              @pointercancel="start = null"
            >
              <img :src="u.crop" draggable="false" alt="已选窗口范围" />
              <div v-if="region?.length" class="crop-grid" :style="box">
                <i
                  v-for="n in 90"
                  :key="n"
                  :style="{
                    position: 'absolute',
                    left: ((n - 1) % 9) * 12.5 + '%',
                    top: (Math.floor((n - 1) / 9) * 100) / 9 + '%',
                    width: '5px',
                    height: '5px',
                    transform: 'translate(-50%,-50%)',
                    background: 'white',
                    borderRadius: '50%',
                    border: '1px solid #116c59',
                  }"
                ></i>
              </div>
            </div>
          </div>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              :disabled="
                !region?.length || region[2] < 0.06 || region[3] < 0.06
              "
              @click="link.applyCrop(region)"
            >
              使用此范围
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'capture'">
          <template v-if="s.captureReview">
            <h3>{{ s.captureReview.label }}</h3>
            <p>你吃掉了对方的一枚暗子。请选择它在游戏中翻出的真实棋子：</p>
            <div class="actions choice">
              <button
                :class="{ pale: s.captureReview.piece === '' }"
                @click="s.captureReview.piece = ''"
              >
                未知
              </button>
              <button
                v-for="option in s.captureReview.options"
                :key="option.c"
                :class="{
                  pale: s.captureReview.piece === option.c,
                  red: s.captureReview.side === 'red',
                }"
                @click="s.captureReview.piece = option.c"
              >
                {{ names[option.c] }} ×{{ option.n }}
              </button>
            </div>
            <p class="smalltext muted">
              确认后会同步更新吃子记录、暗子池和后续分析。也可以关闭后从「吃子记录」点击暗子补录。
            </p>
            <div class="end">
              <button class="standard" @click="close">暂不确定</button
              ><button
                class="standard solid"
                :disabled="s.captureReview.piece === null"
                @click="confirmCaptureReview"
              >
                确认身份
              </button>
            </div>
          </template>
        </template>
        <template v-else-if="s.modal === 'pool'">
          <p class="smalltext muted">
            被吃的暗子身份确定时，增加「已知被暗吃」会同步减少候选。未知身份可以留在池内。
          </p>
          <Pool :p="s.form.pool" />
          <p v-if="issue" class="danger">{{ issue }}</p>
          <div class="end">
            <button
              class="standard"
              @click="
                s.form.pool.pool = estimatePool(pos.cells, s.form.pool.captured)
              "
            >
              按可见棋子重估</button
            ><button
              class="standard solid"
              :disabled="!!issue"
              @click="confirmPool"
            >
              确认调整
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'correction'">
          <p>
            在副本重放本手及后续分支，原稿保留在本机棋谱库。无法解释的变化不会写入。
          </p>
          <label v-if="s.form.face.length" class="field"
            >翻出的棋子<select v-model="s.form.reveal">
              <option v-for="c in s.form.face" :key="c" :value="c">
                {{ names[c] }}
              </option>
            </select></label
          >
          <label v-if="s.form.eat.length" class="field"
            >被暗吃的棋子<select v-model="s.form.capture">
              <option value="">身份未知</option>
              <option v-for="c in s.form.eat" :key="c" :value="c">
                {{ names[c] }}
              </option>
            </select></label
          >
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button class="standard solid" @click="applyCorrection">
              校正并生成副本
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'save'">
          <label class="field"
            >棋谱标题<input type="text" v-model="s.form.title" maxlength="80"
          /></label>
          <label class="field"
            >红方<input type="text" v-model="s.form.red" maxlength="40"
          /></label>
          <label class="field"
            >黑方<input type="text" v-model="s.form.black" maxlength="40"
          /></label>
          <label class="field"
            >结果<select v-model="s.form.result" :disabled="!!u.mode">
              <option v-for="t of results" :key="t[0]" :value="t[0]">
                {{ t[1] }}
              </option>
            </select></label
          >
          <details v-if="!windows">
            <summary>地点、轮次与标签</summary>
            <div class="opts-grid">
              <label
                class="field"
                v-for="[k, v] in [
                  ['event', '赛事'],
                  ['site', '地点'],
                  ['round', '轮次'],
                  ['date', '对局日期'],
                  ['source', '来源'],
                  ['clock', '时间制'],
                  ['engine', '引擎'],
                  ['tags', '标签'],
                ]"
                :key="k"
                >{{ v
                }}<input type="text" maxlength="120" v-model="s.form.meta[k]"
              /></label>
            </div>
          </details>
          <label v-if="variant === 'xiangqi'" class="field"
            >PGN 格式<select v-model="s.form.format">
              <option value="ICCS">ICCS 坐标</option>
              <option value="Chinese">中文记谱</option>
              <option value="WXF">WXF 纵线</option>
            </select></label
          >
          <div class="row spread">
            <b
              >{{ recordStats.moves }} 手 · {{ recordStats.branches }} 个变着 ·
              {{ recordStats.comments }} 条批注</b
            >
            <button class="standard solid" @click="saveMeta">
              保存到棋谱库
            </button>
          </div>
          <hr />
          <label class="field" v-if="!windows"
            >导出范围<select v-model="s.form.public">
              <option :value="true">公开谱 · 隐去私有信息</option>
              <option :value="false">完整档案 · 仅本机</option>
            </select></label
          >
          <p class="smalltext muted" v-if="s.form.public">
            移除姓名、标题、批注、标记、私有暗吃身份和评分。JSON
            保留棋谱树，图文谱可离线查看。原稿不受影响。
          </p>
          <p class="smalltext muted" v-else>
            完整 JSON
            保存暗池、已知暗吃、评分、变化和批注，可能含个人信息。外发时建议选择公开谱。
          </p>
          <p class="smalltext muted">
            PGN 不保存箭头与评分。XQF 和坐标只保留当前线路。含校正或跳步时使用
            JSON。揭棋 PGN 使用 ICCS 扩展。
          </p>
          <div class="row" style="flex-wrap: wrap">
            <button class="standard" @click="exportGame('json')">
              导出 JSON
            </button>
            <button
              class="standard"
              @click="exportGame('pgn')"
              :disabled="!!recordStats.gaps"
            >
              PGN
            </button>
            <button
              v-if="!windows"
              class="standard"
              @click="exportGame('html')"
            >
              图文谱
            </button>
            <button
              v-if="!windows && variant === 'xiangqi'"
              class="standard"
              @click="exportGame('xqf')"
            >
              XQF 主线
            </button>
            <button
              v-if="!windows && variant === 'xiangqi'"
              class="standard"
              @click="exportGame('txt')"
            >
              坐标
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'import' || s.modal === 'fen'">
          <template v-if="s.modal === 'import'">
            <input
              type="file"
              ref="file"
              accept=".json,.pgn,.txt,.fen,.xqf"
              hidden
              @change="
                ($event) => {
                  loadFile($event.target.files[0])
                  $event.target.value = ''
                }
              "
            />
            <div class="actions">
              <button class="standard" @click="file.click()">
                <i aria-hidden="true" class="mdi mdi-folder-open-outline"></i
                >打开文件</button
              ><button class="standard" @click="legacyAutosave">
                读取经典版存档
              </button>
            </div>
            <p class="muted smalltext">
              支持完整 JSON、PGN、ICCS 坐标、WXF、中文着法及部分 XQF
              主线。无棋种标记时按当前棋种导入。
            </p>
          </template>
          <textarea
            v-model="s.text"
            @input="s.imported = null"
            class="mono"
            rows="6"
            :placeholder="
              s.modal === 'fen'
                ? '棋盘、行棋方、暗子池等'
                : '可直接粘贴棋谱，或粘贴 FEN'
            "
          ></textarea>
          <div
            v-if="s.imported || textPreview"
            class="note"
            style="display: block; overflow-wrap: anywhere"
          >
            <template v-for="info in [s.imported?.summary || textPreview]">
              <p v-if="info.error" class="danger">{{ info.error }}</p>
              <template v-else>
                <b
                  >{{ modeTitle(info.variant) }} · {{ info.moves }} 手 ·
                  {{ info.branches }} 个变着</b
                >
                <p class="mono smalltext">{{ info.first }}</p>
                <p v-if="info.moves" class="mono smalltext">
                  末局 {{ info.last }}
                </p>
                <p v-if="u.mode" class="danger">载入将结束当前跟随</p>
              </template>
            </template>
          </div>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              :disabled="
                !s.imported && (!s.text.trim() || !!textPreview?.error)
              "
              @click="s.imported ? loadParsed(s.imported.doc) : importText()"
            >
              载入局面
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'library'">
          <div class="row">
            <input
              type="search"
              class="grow"
              v-model="s.query"
              placeholder="搜索棋谱、棋手或棋种"
            />
            <button class="standard" @click="openDialog('import')">导入</button>
            <button class="standard solid" @click="openDialog('save')">
              保存本局
            </button>
          </div>
          <div class="row spread" v-if="!windows">
            <select v-model="s.filterVariant">
              <option value="">全部棋种</option>
              <option value="xiangqi">象棋</option>
              <option value="jieqi">揭棋</option>
            </select>
            <label class="switch"
              ><input type="checkbox" v-model="s.onlyStar" /><span></span
              >收藏</label
            >
            <label class="switch"
              ><input type="checkbox" v-model="s.onlyPosition" /><span></span
              >当前局面</label
            >
            <input
              type="file"
              ref="batchFile"
              accept=".json,.pgn,.txt,.fen,.xqf"
              multiple
              hidden
              @change="
                ($event) => {
                  prepareBatch($event.target.files)
                  $event.target.value = ''
                }
              "
            />
            <button
              class="small"
              @click="batchFile.click()"
              :disabled="s.batch?.stage === 'save'"
            >
              批量导入
            </button>
          </div>
          <section v-if="s.batch" class="group">
            <div class="row spread">
              <b>{{
                s.batch.stage === 'read'
                  ? '读取中…'
                  : s.batch.rows.length +
                    ' 份 · ' +
                    s.batch.rows.filter((x) => x.error).length +
                    ' 份跳过 · ' +
                    s.batch.done +
                    ' 份已存'
              }}</b>
              <button
                class="small"
                @click="s.batch.cancel = true"
                v-if="['save', 'read'].includes(s.batch.stage)"
              >
                停止
              </button>
              <button
                class="small solid"
                @click="confirmBatch"
                v-else-if="s.batch.rows.some((x) => !x.error && !x.saved)"
              >
                保存可用棋谱
              </button>
              <button class="small" v-else @click="s.batch = null">完成</button>
            </div>
            <div style="max-height: 160px; overflow: auto">
              <p class="smalltext" v-for="(r, i) in s.batch.rows" :key="i">
                {{ r.name }} ·
                {{
                  r.error ||
                  r.problem ||
                  (r.saved ? '已保存' : modeTitle(r.doc.variant))
                }}
              </p>
            </div>
          </section>
          <div v-if="!filtered.length" class="empty">暂时没有匹配的棋谱</div>
          <div class="row library-item" v-for="r of filtered" :key="r.id">
            <button
              class="icon"
              @click="libraryAction('star', r.id)"
              title="收藏"
            >
              <i
                aria-hidden="true"
                class="mdi"
                :class="r.star ? 'mdi-star' : 'mdi-star-outline'"
              ></i>
            </button>
            <button class="grow" @click="loadGame(r.id)">
              <b>{{ r.title }}</b>
              <span class="smalltext muted"
                >{{ modeTitle(r.variant) }} · {{ r.count }} 步</span
              >
              <p class="smalltext muted">
                {{ r.red }} 对 {{ r.black }}　{{
                  new Date(r.date).toLocaleString('zh-CN', { hour12: false })
                }}
              </p>
            </button>
            <button
              v-if="confirmDelete === r.id"
              class="small danger"
              @click="
                ($event) => {
                  libraryAction('delete', r.id)
                  confirmDelete = ''
                }
              "
            >
              确认删除
            </button>
            <button
              v-else
              class="icon"
              title="删除"
              @click="confirmDelete = r.id"
            >
              <i aria-hidden="true" class="mdi mdi-trash-can-outline"></i>
            </button>
          </div>
        </template>
        <League v-else-if="!windows && s.modal === 'league'" />
        <BookDesk v-else-if="!windows && s.modal === 'book'" />
        <template v-else-if="s.modal === 'book'">
          <div class="row">
            <h3>当前局面</h3>
            <span class="spacer"></span
            ><span class="muted smalltext"
              >共 {{ Object.keys(s.book).length }} 个自选局面</span
            >
          </div>
          <div class="row" v-for="b in book" :key="b.move">
            <b>{{ b.label }}</b> <span class="mono">{{ b.move }}</span
            ><span class="ellipsis muted grow">{{ b.title }}</span
            ><span v-if="b.own">优先 {{ b.priority }}</span>
            <button
              v-if="b.own"
              class="icon mini"
              @click="bookAction('delete', b.move)"
              title="移出开局库"
            >
              <i aria-hidden="true" class="mdi mdi-close"></i>
            </button>
          </div>
          <form class="row" @submit.prevent="bookAction('save')">
            <input
              type="text"
              v-model="s.form.move"
              maxlength="4"
              style="width: 84px"
              placeholder="h2e2"
            />
            <input
              type="text"
              v-model="s.form.title"
              class="grow"
              placeholder="着法备注"
            />
            <input
              type="number"
              v-model.number="s.form.priority"
              min="0"
              max="99"
              style="width: 60px"
              title="优先级"
            />
            <button class="standard solid">入库</button>
          </form>
          <button
            class="small"
            :disabled="s.doc.nodes.length < 2"
            @click="bookAction('line')"
          >
            当前棋谱入库 · 前 30 手
          </button>
          <input
            type="file"
            ref="bookFile"
            accept=".json"
            hidden
            @change="
              $event.target.files[0] &&
              bookAction('import', $event.target.files[0])
            "
          />
          <div class="actions">
            <button class="small" @click="bookFile.click()">合并 JSON</button
            ><button class="small" @click="bookAction('legacy')">
              合并经典库</button
            ><button class="small" @click="bookAction('export')">导出</button>
          </div>
        </template>
        <template v-else-if="s.modal === 'exercise'">
          <label class="field"
            >题名<input type="text" maxlength="64" v-model="s.form.name"
          /></label>
          <b>接受的解法</b>
          <label v-for="item in s.form.picks" class="field" :key="item.m"
            >{{ item.label }} · {{ item.m
            }}<input type="checkbox" :value="item.m" v-model="s.form.targets"
          /></label>
          <textarea
            placeholder="解题要点，查看提示或答对后显示"
            v-model="s.form.reason"
            maxlength="500"
          ></textarea>
          <p class="muted smalltext">
            同一局面再次保存会更新题目版本并重置复习进度。
          </p>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button class="standard solid" @click="persistExercise">
              保存题目
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'log'">
          <template v-if="!windows">
            <div class="row spread">
              <h3>任务与回执</h3>
              <button class="small" @click="exportJournal">导出脱敏诊断</button>
            </div>
            <div class="diag-summary">
              <span
                >预测命中 {{ s.ponder.hits }} /
                {{ s.ponder.hits + s.ponder.misses }}</span
              >
              <span>复核重试 {{ link.control.retries.value }}</span>
              <span v-if="!windows"
                >选中复核 {{ link.control.landingChecks.value }}</span
              >
              <span v-if="!windows"
                >补发终点 {{ link.control.landings.value }}</span
              >
              <span>最近回读 {{ link.control.receiptMs.value || '—' }} ms</span>
              <span>工作线程 {{ e.threads || '—' }}</span>
              <span>置换表 {{ e.hash ? e.hash + ' MB' : '—' }}</span>
            </div>
            <div class="diag-log" v-if="journal.rows.length">
              <div v-for="(r, i) in journal.rows.slice(0, 120)" :key="i">
                <span>{{ (r.ms / 1000).toFixed(2) }} s</span
                ><span>局 {{ r.game }}</span
                ><b>{{ r.event }}{{ r.task ? ' · #' + r.task : '' }}</b
                ><span>{{
                  r.duration != null || r.elapsed != null
                    ? (r.duration ?? r.elapsed) + ' ms'
                    : ''
                }}</span>
              </div>
            </div>
            <p class="muted smalltext">
              仅导出本机相对时刻和任务状态，不含图像、窗口名、FEN、授权信息和下方的原始引擎输出。
            </p>
          </template>
          <div class="row">
            <b>{{ e.id || modeTitle(variant) }}</b
            ><span class="spacer"></span>重连 {{ e.restarts }} 次<button
              class="small"
              @click="
                ($event) => {
                  engine.wake(variant, true)
                  refresh(true)
                }
              "
            >
              重启引擎
            </button>
          </div>
          <pre class="engine-log">{{
            e.lines.slice(-90).reverse().join('\n')
          }}</pre>
          <h3>本次窗口跟随</h3>
          <div class="metrics">
            <span>识别 {{ u.seen }} 次</span><span>补齐 {{ u.bridged }} 步</span
            ><span>校正 {{ u.repairs }} 次</span>
          </div>
          <p
            class="muted smalltext"
            v-for="(m, index) of u.events"
            :key="index"
          >
            {{ m.time }}　{{ m.msg }}
          </p>
        </template>
        <template v-else-if="s.modal === 'help'">
          <div class="help-grid">
            <div v-for="pair in commands" :key="pair[0]" class="field">
              <kbd>{{ pair[0] }}</kbd
              ><span>{{ pair[1] }}</span>
            </div>
          </div>
          <p>
            选好象棋或揭棋，再用「选择窗口」接入。支持投屏与单个游戏窗口。局面静止且缺少行棋依据时，需要你选择红方或黑方。
          </p>
          <p class="muted smalltext">
            使用本地模型和引擎，识别可能受皮肤、遮挡和缩放影响。仅在允许引擎辅助的场景启用自动操作。普通象棋的
            NNUE 权重未经许可不得商用。比赛长捉等复杂棋例需人工复核。
          </p>
          <p v-if="windows">
            在「分析」或「连线」顶部切换下棋 AI。按 Ctrl+Alt+.
            紧急停止自动走棋。
          </p>
          <p v-else>
            「引擎」和「跟随」顶部可切换下棋 AI。「连线 →
            截图选点」可记录结算按钮。先试识别并保存，再手动开启自动续盘。紧急停止请按
            ⌃⌥. 。
          </p>
          <template v-if="!windows">
            <h3>走棋用时</h3>
            <p>
              拆棋持续分析。选择顶部计时器设置托管步时。到点后仍需引擎回招、复核与点击。闪电仅提前结束这一手，脑形图标切换后台思考。
            </p>
            <h3>连线与资料</h3>
            <p>
              原窗口下方为我方，翻转只改视图。实盘回看是副本。云库需主动查询或打开自动查询，结果仅供参考。公开谱隐藏姓名、私有暗吃与注解。
            </p>
          </template>
          <b
            >棋眸 QiMou {{ version }} ·
            {{ windows ? 'Windows x64' : 'Apple Silicon' }}</b
          >
        </template>
        <template v-else-if="s.modal === 'prune'">
          <p>移除「{{ current.label }}」及其所有后续变化？此操作无法撤销。</p>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard danger"
              @click="
                ($event) => {
                  changeBranch(s.doc.cursor, 'delete')
                  close()
                }
              "
            >
              删除分支
            </button>
          </div>
        </template>
        <template v-else-if="s.modal === 'classic'">
          <p>
            经典界面保留原来的揭棋工具和独立存档。切换会结束当前连线，点击经典界面中的「返回双棋」可切回。
          </p>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button class="standard solid" @click="legacy">切换</button>
          </div>
        </template>
      </div>
    </article>
  </div>
</template>
<style scoped>
.generation-status {
  margin-top: 14px;
  padding: 12px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  font-variant-numeric: tabular-nums;
}
.generation-status progress {
  width: 100%;
  height: 10px;
  margin: 8px 0;
  accent-color: var(--accent);
}
</style>

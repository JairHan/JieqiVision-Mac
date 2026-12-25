<script setup>
import { windows } from '../native'
import ControlStatus from './ControlStatus.vue'
import EngineChoice from './EngineChoice.vue'
import { version } from '../../package.json'
import { selectedModel } from './models.js'
import { logicalThreads, MAX_DEPTH } from './hardware.js'
import { ref, computed, inject, watch } from 'vue'
import {
  notation,
  names,
  choices,
  opp,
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
  confirmCaptureReview,
  confirmPool,
  refresh,
} = inject('studio')
const u = link.ui
const maxThreads = logicalThreads()
const file = ref(),
  bookFile = ref(),
  region = ref(null),
  start = ref(null),
  confirmDelete = ref(''),
  tab = ref('settings')
const namesMap = {
  settings: '参数与外观',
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
  s.shelf.filter((r) =>
    [r.title, r.red, r.black, modeTitle(r.variant)].some((v) =>
      v?.includes(s.query),
    ),
  ),
)
const close = () => {
  if (s.pending) s.pending = null
  else closeDialog()
}
watch(
  () => s.modal,
  () => {
    tab.value = 'settings'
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
  prefs.clock = Number(f.clock)
  prefs.inc = Number(f.inc)
  prefs.reveal = f.reveal
  create(
    f.type,
    f.ai,
    f.ai === 'red' ? 'black' : f.ai === 'black' ? 'red' : f.bottom,
  )
}
function launchAi() {
  prefs.clock = +s.form.clock
  prefs.inc = +s.form.inc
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
  ['⌘ ,', '打开设置'],
  ['右键拖动', '画箭头，再画一次移除'],
]
</script>
<template>
  <div
    v-if="(s.modal && s.modal !== 'series') || s.pending"
    class="scrim"
    @click.self="close"
  >
    <article
      class="dialog"
      role="dialog"
      aria-modal="true"
      :class="{
        big: ['pool', 'log', 'help', 'library', 'crop'].includes(s.modal),
      }"
    >
      <div class="dialog-head row">
        <h2>
          {{
            s.pending
              ? s.pending.dark
                ? '确认翻子'
                : '确认被吃暗子'
              : namesMap[s.modal]
          }}
        </h2>
        <span class="spacer"></span>
        <button class="icon" title="关闭" @click="close">
          <i aria-hidden="true" class="mdi mdi-close"></i>
        </button>
      </div>
      <div class="dialog-body">
        <template v-if="s.pending">
          <h3>{{ notation(pos, s.pending.uci) }}</h3>
          <template v-if="s.pending.dark">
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
          </template>
          <template v-if="s.pending.eatDark">
            <p>被吃的暗子</p>
            <div class="actions choice">
              <button
                :class="{ pale: !s.pending.capture }"
                @click="s.pending.capture = ''"
              >
                未知
              </button>
              <button
                v-for="c in choices(pos.pool, opp(pos.turn))"
                :key="c"
                :class="{ pale: s.pending.capture === c }"
                @click="s.pending.capture = c"
              >
                {{ names[c] }}
              </button>
            </div>
            <p class="smalltext muted">
              选择游戏中翻出的真实棋子，确认后会同步扣除暗子池；不清楚可选未知。
            </p>
          </template>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              :disabled="s.pending.dark && !s.pending.reveal"
              @click="acceptFlip"
            >
              落子
            </button>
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
          <div class="field">
            <span>每方用时</span
            ><select v-model.number="s.form.clock">
              <option :value="0">不限时</option>
              <option
                v-for="n in [1, 3, 5, 10, 15, 20, 30, 60]"
                :key="n"
                :value="n"
              >
                {{ n }} 分钟
              </option>
            </select>
          </div>
          <div class="field" v-if="s.form.clock">
            <span>每步加秒</span
            ><select v-model.number="s.form.inc">
              <option v-for="n in [0, 2, 3, 5, 10, 15, 30]" :key="n" :value="n">
                {{ n }} 秒
              </option>
            </select>
          </div>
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
          <template v-if="tab === 'settings'">
            <EngineChoice settings />
            <div class="field">
              <span>搜索上限</span
              ><select v-model="s.form.mode">
                <option value="time">固定用时</option>
                <option value="depth">固定深度</option>
                <option value="infinite">持续分析</option>
              </select>
            </div>
            <div class="field" v-if="s.form.mode !== 'depth'">
              <span>{{
                s.form.mode === 'time' ? '每步用时' : '电脑走棋用时'
              }}</span
              ><select v-model.number="s.form.ms">
                <option
                  v-for="t in [
                    250, 500, 800, 1000, 1100, 1500, 2000, 3000, 5000, 10000,
                    15000, 30000, 60000,
                  ]"
                  :value="t"
                  :key="t"
                >
                  {{ t / 1000 }} 秒
                </option>
              </select>
            </div>
            <div class="field" v-else>
              <span>深度</span
              ><span class="number-field"
                ><input
                  type="number"
                  v-model.number="s.form.depth"
                  min="1"
                  :max="MAX_DEPTH"
                  step="1"
                  inputmode="numeric"
                  aria-label="搜索深度"
                /><span class="number-range">1-{{ MAX_DEPTH }}</span></span
              >
            </div>
            <div class="field" v-if="s.form.mode === 'depth'">
              <span>自动走棋用时上限</span>
              <select v-model.number="s.form.autoDepthMs">
                <option
                  v-for="ms in [
                    1000, 2000, 3000, 5000, 8000, 10000, 15000, 30000, 0,
                  ]"
                  :key="ms"
                  :value="ms"
                >
                  {{ ms ? ms / 1000 + ' 秒' : '只看深度' }}
                </option>
              </select>
            </div>
            <p class="smalltext muted" v-if="s.form.mode === 'depth'">
              仅限连线时我方自动走棋。达到用时上限时请求引擎返回当前最佳着法，复核和点击另需时间。
            </p>
            <div
              class="field"
              v-if="selectedModel(variant, s.form).id !== 'eleeye'"
            >
              <span>线程</span
              ><span class="number-field"
                ><input
                  type="number"
                  v-model.number="s.form.threads"
                  min="1"
                  :max="maxThreads"
                  step="1"
                  inputmode="numeric"
                  aria-label="线程数"
                /><span class="number-range">1-{{ maxThreads }}</span></span
              >
            </div>
            <div class="field">
              <span>置换表</span
              ><select v-model.number="s.form.hash">
                <option
                  v-for="i in [16, 32, 64, 128, 256, 512]"
                  :key="i"
                  :value="i"
                >
                  {{ i }} MiB
                </option>
              </select>
            </div>
            <div class="field" v-if="selectedModel(variant, s.form).multi">
              <span>候选路数</span
              ><select v-model.number="s.form.pv">
                <option v-for="i in 5" :value="i" :key="i">{{ i }} 路</option>
              </select>
            </div>
            <label class="field"
              >每步自动分析<input type="checkbox" v-model="s.form.auto"
            /></label>
            <label class="field"
              >本机自动归档已走棋局<input
                type="checkbox"
                v-model="s.form.autoCollectGames"
            /></label>
          </template>
          <template v-else-if="tab === 'display'">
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
              >采样速率<select v-model.number="s.form.hz">
                <option :value="6">省电 · 6 帧/秒</option>
                <option :value="10">均衡 · 10 帧/秒</option>
                <option :value="12">快棋 · 12 帧/秒</option>
              </select></label
            >
            <label class="field"
              >选子与落子间隔<select v-model.number="s.form.gap">
                <option
                  v-for="n of [160, 210, 280, 350, 450, 550]"
                  :key="n"
                  :value="n"
                >
                  {{ n }} ms
                </option>
              </select></label
            >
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
              <div v-if="region?.length" class="crop-grid" :style="box"></div>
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
            >结果<select v-model="s.form.result">
              <option v-for="t of results" :key="t[0]" :value="t[0]">
                {{ t[1] }}
              </option>
            </select></label
          >
          <label v-if="variant === 'xiangqi'" class="field"
            >PGN 格式<select v-model="s.form.format">
              <option value="ICCS">ICCS 坐标</option>
              <option value="Chinese">中文记谱</option>
              <option value="WXF">WXF 纵线</option>
            </select></label
          >
          <p class="muted smalltext">
            完整 JSON 保留棋谱树、暗子、评分、箭头和批注。揭棋 PGN 使用 ICCS
            坐标，并带有翻子扩展符号。
          </p>
          <div class="end">
            <button
              class="standard"
              @click="
                ($event) => {
                  saveMeta()
                  exportGame('pgn')
                }
              "
            >
              PGN</button
            ><button
              class="standard"
              @click="
                ($event) => {
                  saveMeta()
                  exportGame('json')
                }
              "
            >
              导出 JSON</button
            ><button class="standard solid" @click="saveMeta">
              保存到棋谱库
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
              @change="loadFile($event.target.files[0])"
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
            class="mono"
            rows="6"
            :placeholder="
              s.modal === 'fen'
                ? '棋盘、行棋方、暗子池等'
                : '可直接粘贴棋谱，或粘贴 FEN'
            "
          ></textarea>
          <div class="end">
            <button class="standard" @click="close">取消</button
            ><button
              class="standard solid"
              :disabled="!s.text.trim()"
              @click="importText()"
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
        <template v-else-if="s.modal === 'log'">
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
            「分析」和「连线」顶部可切换下棋 AI。「连线 →
            截图选点」可记录结算按钮。先试识别并保存，再手动开启自动续盘。紧急停止请按
            ⌃⌥. 。
          </p>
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

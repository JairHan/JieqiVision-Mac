<script setup>
import { computed, inject } from 'vue'

import {
  team,
  names,
  notation,
  legal,
  parseMove,
  hidden,
  pvText,
  roleAt,
} from './position.js'
import EngineChoice from './EngineChoice.vue'
import CloudBook from './CloudBook.vue'
import AnalysisCompare from './AnalysisCompare.vue'
import Material from './Material.vue'
import RunControls from './RunControls.vue'
const api = inject('studio'),
  d = inject('desk')
const {
  s,
  e,
  prefs,
  link,
  variant,
  scoreText,
  scoreTone,
  evalOf: score,
  pos,
  result,
  openDialog,
  model,
  current,
  move,
} = api
const u = link.ui,
  c = link.control
const own = computed(() => c.armed.value && pos.value.turn === c.side.value)
const active = computed(() =>
  ['thinking', 'stopping', 'booting', 'recovering'].includes(e.phase),
)
const forecast = computed(
  () => ['forecast', 'scout'].includes(e.role) && s.ponder.active,
)
const layers = computed(() =>
  e.fen === current.value.fen && !forecast.value
    ? e.pv.length
      ? e.pv
      : e.live
    : [],
)
const lines = computed(() =>
  layers.value.length
    ? layers.value
    : score.value?.move && score.value.pv?.length
      ? [score.value]
      : [],
)
const best = computed(() => {
  const m =
    e.fen === current.value.fen && e.role !== 'forecast'
      ? e.best || score.value?.move
      : score.value?.move
  return m && legal(pos.value, ...parseMove(m)) ? m : ''
})
const blocked = computed(
  () =>
    s.review ||
    s.pending ||
    s.preview ||
    s.autoReplay ||
    result.value ||
    (u.mode &&
      (!u.known ||
        u.paused ||
        u.phase !== 'locked' ||
        u.manual ||
        link.series.state.triggered ||
        link.series.state.checkingButton)),
)
const status = computed(
  () =>
    result.value ||
    (u.mode && !u.known
      ? '等待确认轮次'
      : forecast.value
        ? e.role === 'scout'
          ? '寻找应手'
          : '预计 ' + s.ponder.label
        : best.value
          ? notation(pos.value, best.value)
          : e.phase === 'booting'
            ? '引擎加载中'
            : active.value
              ? '正在计算'
              : api.skippedOpponent.value
                ? '等待我方行棋'
                : api.check.value
                  ? '需要应将'
                  : '等待分析'),
)
function metric(v) {
  if (!v) return '—'
  if (v >= 1e6) return (v / 1e6).toFixed(2) + ' M'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + ' k'
  return String(v)
}
function label(m) {
  return prefs.viewNotation === 'iccs' ? m : notation(pos.value, m)
}
function describe(row) {
  const [from, to] = parseMove(row.pv[0])
  if (hidden(pos.value.cells[from]))
    return (
      '按' +
      names[roleAt(pos.value.cells, from)] +
      '走法 · ' +
      (hidden(pos.value.cells[to]) ? '吃暗子并翻开' : '落子后翻开')
    )
  return prefs.viewNotation === 'iccs'
    ? row.pv.slice(1, 7).join(' ')
    : pvText(pos.value, row.pv, 7).split('  ').slice(1).join('　') || '本手结束'
}
function choose(n) {
  prefs.pv = n
  if (!blocked.value && !c.armed.value && e.phase !== 'off' && s.ai === 'off')
    api.refresh(true)
  else if (c.armed.value) api.notify('候选路数从下一次搜索生效')
}
function inspect(row) {
  if (hidden(pos.value.cells[parseMove(row.pv[0])[0]])) {
    if (!u.mode) move(row.pv[0])
    else api.notify('待实盘揭示身份，只保留首着建议')
    return
  }
  api.showVariation(row.pv)
}
</script>
<template>
  <div class="pane mac-analysis">
    <EngineChoice />
    <section class="decision-card" :class="{ predict: forecast }">
      <div class="row spread decision-type">
        <span>{{
          forecast
            ? '后台预测'
            : u.mode && !u.known
              ? '连线局面'
              : team(pos.turn) +
                ' · ' +
                (e.phase === 'thinking'
                  ? s.analysisMode || '分析中'
                  : best
                    ? '推荐着法'
                    : '当前局面')
        }}</span>
        <b v-if="forecast">{{
          e.stage === 'prepared' ? '已备好回复' : d.time
        }}</b>
        <b
          v-else-if="score"
          :class="scoreTone(score)"
          title="我方得分，正数表示我方占优"
          >我方 {{ scoreText(score) }}</b
        >
        <span v-else>{{ variant === 'jieqi' ? '揭棋' : '象棋' }}</span>
      </div>
      <div class="row spread prediction-title">
        <strong>{{ status }}</strong>
        <button
          v-if="best && !u.mode && !result"
          :disabled="!!blocked || s.ai !== 'off'"
          @click="move(best)"
          class="play-one"
        >
          走此步 <i class="mdi mdi-arrow-right"></i>
        </button>
        <span
          v-else-if="!active && !best && !result && !u.mode"
          class="key-space"
          >空格</span
        >
        <span v-else-if="active && !forecast && d.time">{{ d.time }}</span>
      </div>
      <div class="stats">
        <span
          >深度<b>{{ e.progress.depth || score?.depth || '—' }}</b></span
        ><span
          >节点<b>{{ metric(e.progress.nodes) }}</b></span
        >
        <span
          >每秒节点<b>{{ metric(e.progress.nps) }}</b></span
        >
      </div>
      <div v-if="active && e.goal" class="hand-progress">
        <div
          :style="{ width: Math.min(100, (e.elapsedMs / e.goal) * 100) + '%' }"
        ></div>
      </div>
      <p v-if="e.limit" class="smalltext muted">{{ e.limit }}</p>
      <p v-if="forecast" class="smalltext">
        正在为假设局面准备回复，不改变实盘评分。
      </p>
    </section>
    <div
      class="note error"
      v-if="e.phase === 'error' || e.phase === 'recovering'"
    >
      <span>{{ e.detail }}</span
      ><button class="textlink" @click="api.refresh(true)">重试</button>
    </div>
    <div class="actions" v-if="s.ai !== 'off'">
      <button
        class="standard solid"
        :disabled="e.role !== 'ai' || e.phase !== 'thinking'"
        @click="api.forceNow"
      >
        立即出招
      </button>
      <button class="standard" @click="api.startAi('off')">接管对局</button>
    </div>
    <div class="actions" v-else-if="own">
      <button
        class="standard solid"
        :disabled="
          e.role !== 'move' || e.phase !== 'thinking' || !!c.receipt.value
        "
        @click="api.forceNow"
      >
        <i class="mdi mdi-lightning-bolt-outline"></i>立即出招
      </button>
      <button class="standard" @click="c.toggle">关闭自动走棋</button>
    </div>
    <div class="actions" v-else>
      <button
        class="standard solid"
        :disabled="!!blocked || e.phase === 'stopping' || !!c.receipt.value"
        @click="api.toggleSearch"
      >
        <i
          class="mdi"
          :class="
            active && !forecast
              ? 'mdi-stop-circle-outline'
              : 'mdi-chart-timeline-variant'
          "
        ></i>
        {{
          forecast
            ? '改看实盘'
            : active
              ? '停止分析'
              : s.analysisHit
                ? '重新分析'
                : '开始分析'
        }}
      </button>
      <button
        v-if="!u.mode"
        class="standard"
        :disabled="!!blocked"
        @click="openDialog('ai')"
      >
        <i class="mdi mdi-robot-outline"></i>人机对弈
      </button>
      <button v-else class="standard" @click="d.activate('follow')">
        连线控制
      </button>
    </div>
    <div class="row auto-analysis" v-if="s.ai === 'off'">
      <label class="switch" v-if="!c.armed.value"
        ><input
          type="checkbox"
          v-model="prefs.auto"
          @change="api.refresh()"
        /><span></span>自动分析</label
      >
      <label class="switch" v-if="!c.armed.value"
        ><input
          type="checkbox"
          :checked="!prefs.myOnly"
          @change="
            ($event) => {
              prefs.myOnly = !$event.target.checked
              api.opponentTurn.value && api.refresh()
            }
          "
        /><span></span>双方都算</label
      >
      <button
        v-if="!c.armed.value"
        class="quiet"
        @click="openDialog('settings')"
      >
        {{ s.analysisHit ? '本地局面库' : '持续' }} ·
        {{ e.threads || (e.model === 'eleeye' ? 1 : prefs.threads) }} 线程
        <i class="mdi mdi-tune-variant"></i>
      </button>
    </div>
    <section
      v-if="s.ai === 'off' && !c.armed.value && !s.training && !s.review"
      class="group"
    >
      <div class="row spread">
        <label class="switch"
          ><input
            v-model="prefs.analysisLibrary"
            type="checkbox"
            aria-label="本地局面库"
          /><span></span>本地局面库</label
        >
        <span class="smalltext muted">{{ s.analysisCount }} 个局面</span>
        <button
          v-if="s.analysisCount"
          class="textlink"
          @click="api.clearAnalysisCache"
        >
          清空
        </button>
      </div>
      <p v-if="s.analysisHit" class="smalltext good" role="status">
        命中本地局面库，可点「重新分析」从头计算。
      </p>
      <div v-else-if="prefs.analysisLibrary" class="row spread">
        <span class="smalltext muted">只保存已收束的完整分析</span>
        <button
          v-if="
            e.phase === 'thinking' && e.role === 'read' && !s.analysisFilter
          "
          class="textlink"
          @click="api.forceNow"
        >
          收招并保存
        </button>
      </div>
    </section>
    <Material v-if="variant === 'jieqi'" />
    <RunControls v-if="u.mode === 'live'" />
    <section class="group" v-if="!forecast">
      <div class="group-heading">
        <h3>{{ active ? '实时变化' : '候选着法' }}</h3>
        <div class="seg tiny">
          <button
            v-for="n in model.multi
              ? [1, 2, 3, prefs.pv > 3 && prefs.pv !== 5 ? prefs.pv : 5]
              : [1]"
            :key="n"
            :class="{ on: (model.multi ? prefs.pv : 1) === n }"
            @click="choose(n)"
          >
            {{ n }} 路
          </button>
        </div>
      </div>
      <div v-if="lines.length && !s.review" class="line-table">
        <button
          class="line-choice"
          :title="row.pv.join(' ')"
          :disabled="!!blocked || s.ai !== 'off'"
          v-for="(row, index) in lines"
          :key="index"
          @click="inspect(row)"
        >
          <span class="line-number">{{ index + 1 }}</span>
          <span class="choice-body"
            ><strong>{{ label(row.pv[0]) }}</strong>
            <code>{{
              prefs.viewNotation === 'iccs'
                ? notation(pos, row.pv[0])
                : row.pv[0]
            }}</code>
            <small class="ellipsis">{{ describe(row) }}</small></span
          >
          <b :class="scoreTone(row)">{{ scoreText(row) }}</b>
          <i class="mdi mdi-chevron-right"></i>
        </button>
      </div>
      <div v-else class="empty-mini">
        {{
          result ||
          (!u.known && u.mode
            ? '确认行棋方后开始分析'
            : active
              ? '等待完整主线'
              : api.skippedOpponent.value
                ? '等待我方行棋'
                : '开始分析或移动棋子后显示变化')
        }}
      </div>
      <div
        v-if="!u.mode && !s.review && s.ai === 'off'"
        class="row tools-inline"
      >
        <button class="quiet" v-if="best" @click="api.excludeTop">
          <i class="mdi mdi-shuffle-variant"></i>换一招
        </button>
        <button class="quiet" v-if="s.selected >= 0" @click="api.analysePiece">
          只算所选子
        </button>
        <button
          class="quiet"
          v-if="s.analysisFilter"
          @click="api.refresh(true)"
        >
          恢复全部
        </button>
        <span class="spacer"></span>
        <button v-if="best" class="quiet" @click="api.saveExercise">
          存为练习
        </button>
      </div>
    </section>
    <CloudBook
      v-if="prefs.cloudAuto || api.sources.cloud.rows.length"
      class="group"
      compact
    />
    <Material v-if="variant !== 'jieqi'" />
    <AnalysisCompare />
    <section class="group layer-options">
      <div class="row spread">
        <h3>棋盘提示</h3>
        <button class="quiet" @click="openDialog('settings', 'display')">
          外观<i class="mdi mdi-chevron-right"></i>
        </button>
      </div>
      <div class="row spread">
        <label class="switch"
          ><input type="checkbox" v-model="prefs.arrows" /><span></span
          >推荐</label
        >
        <label class="switch"
          ><input type="checkbox" v-model="prefs.replyArrow" /><span></span
          >应手</label
        >
        <label class="switch"
          ><input type="checkbox" v-model="prefs.lastHint" /><span></span
          >上一步</label
        >
      </div>
    </section>
    <div class="row spread group">
      <button class="textlink" @click="openDialog('log')">引擎记录</button>
      <button class="textlink" @click="openDialog('settings', 'time')">
        自动走棋 · {{ d.budget }}
      </button>
    </div>
  </div>
</template>

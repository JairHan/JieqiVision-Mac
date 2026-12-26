<script setup>
import { computed, inject, onMounted, onUnmounted } from 'vue'
import { presets } from './useLayout.js'
import {
  team,
  modeTitle,
  darkCount,
  side,
  notation,
  parseMove,
  legal,
} from './position.js'
import QuickBar from './QuickBar.vue'
import Board from './Board.vue'
import Editor from './Editor.vue'
import Connect from './Connect.vue'
import Scores from './Scores.vue'
import MacAnalysis from './MacAnalysis.vue'
import LowerDeck from './LowerDeck.vue'
import Practice from './Practice.vue'
import './mac.css'

const api = inject('studio'),
  d = inject('desk')
const {
  s,
  prefs,
  link,
  e,
  pos,
  current,
  variant,
  mySide,
  check,
  evalOf: score,
  scoreText,
  scoreTone,
  activePos,
  openDialog,
  changeMode,
  step,
  result,
  line,
} = api
const { ui: u, control: c, series } = link
const tabs = computed(() =>
  s.tab === 'learn' || prefs.layout === 'learn'
    ? [
        ['learn', '练习'],
        ['score', '棋谱'],
        ['review', '评估'],
        ['analysis', '引擎'],
      ]
    : [
        ['analysis', '引擎'],
        ['link', '跟随'],
        ['score', '棋谱'],
        ['review', '评估'],
      ],
)
const order = computed(() => (s.flipped ? ['red', 'black'] : ['black', 'red']))
const seats = computed(() =>
  order.value.map((color) => {
    const self = mySide.value === color
    const controlled = s.ai === 'both' || s.ai === color
    const seconds = s.playClock[color]
    return {
      color,
      self,
      player: controlled ? api.model.value.short : s.doc.players[color],
      role: controlled ? '电脑' : self ? '我方' : '对方',
      count: activePos.value.cells.filter((v) => side(v) === color).length,
      active:
        !s.editing &&
        !result.value &&
        pos.value.turn === color &&
        (!u.mode || u.known),
      clock:
        String(Math.floor(seconds / 60)).padStart(2, '0') +
        ':' +
        String(Math.floor(seconds % 60)).padStart(2, '0'),
    }
  }),
)
const meter = api.meterScore
const fraction = computed(() =>
  meter.value ? 50 + 47 * Math.tanh(meter.value.cp / 620) : 50,
)
const lock = computed(
  () => !!(s.pending || s.editing || s.training || s.review),
)
const pending = computed(
  () =>
    c.armed.value ||
    series.state.armed ||
    c.arming.value ||
    series.state.arming,
)
const recent = computed(() => line.value.indexOf(s.doc.cursor))
const turnNote = computed(() =>
  u.mode && !u.known ? '轮次待确认' : team(pos.value.turn) + '行棋',
)
const recommendation = computed(() => {
  const pick =
    e.fen === current.value.fen && e.role !== 'forecast'
      ? e.best || score.value?.move
      : ''
  return pick && legal(pos.value, ...parseMove(pick))
    ? notation(pos.value, pick)
    : ''
})
const sourceList = [
  ['pick', '选择游戏或投屏窗口', '⌘L'],
  ['photo', '打开棋盘图片', '⌘O'],
  ['clip', '识别剪贴板图片', '⌘I'],
]
function chooseMenu(name) {
  s.showTools = s.showTools === name ? false : name
}
function run(fn) {
  s.showTools = false
  fn()
}
function tab(value) {
  if (!s.training) s.tab = value
}
function outside(ev) {
  if (!ev.target.closest('.dropdown')) s.showTools = false
}
onMounted(() => document.addEventListener('pointerdown', outside))
onUnmounted(() => document.removeEventListener('pointerdown', outside))
</script>
<template>
  <header class="mac-bar">
    <div class="brand">
      <img src="../assets/studio-badge.png" alt="" /><b>棋眸</b>
    </div>
    <div class="seg variant" aria-label="棋种">
      <button
        v-for="v in ['xiangqi', 'jieqi']"
        :key="v"
        :class="{ on: variant === v }"
        :disabled="lock"
        @click="changeMode(v)"
      >
        {{ modeTitle(v) }}
      </button>
    </div>
    <div class="desk-presets" aria-label="工作台布局">
      <button
        v-for="[key, title, icon] in presets"
        :key="key"
        :title="title + '布局'"
        :aria-pressed="prefs.layout === key"
        :class="{ selected: prefs.layout === key }"
        @click="d.activate(key)"
      >
        <i :class="'mdi mdi-' + icon"></i>{{ title }}
      </button>
    </div>
    <div class="bar-actions row">
      <div class="dropdown">
        <div class="split">
          <button
            @click="u.mode ? d.activate('follow') : link.action('pick')"
            :title="u.mode ? u.label : '选择游戏窗口 ⌘L'"
          >
            <i
              class="mdi"
              :class="u.mode ? 'mdi-monitor-check' : 'mdi-monitor-share'"
            ></i
            >{{ u.mode ? d.signal : '选择窗口' }}
          </button>
          <button title="选择识别来源" @click="chooseMenu('source')">
            <i class="mdi mdi-chevron-down"></i>
          </button>
        </div>
        <div class="menu" v-if="s.showTools === 'source'">
          <button
            v-for="[op, label, shortcut] in sourceList"
            @click="link.action(op)"
            :key="op"
          >
            {{ label }}<kbd>{{ shortcut }}</kbd>
          </button>
          <template v-if="u.mode"
            ><hr />
            <button @click="run(link.stop)" class="danger">
              停止跟随<kbd>⌘.</kbd>
            </button></template
          >
        </div>
      </div>
      <button
        class="icon"
        title="悬浮棋盘 ⌘⇧M"
        :disabled="lock || !!s.preview || s.ai !== 'off' || s.autoReplay"
        @click="api.compact"
      >
        <i class="mdi mdi-picture-in-picture-bottom-right-outline"></i>
      </button>
      <button
        class="icon"
        title="参数与外观 ⌘,"
        @click="openDialog('settings')"
      >
        <i class="mdi mdi-cog-outline"></i>
      </button>
      <div class="dropdown">
        <button class="icon" title="更多工具" @click="chooseMenu('more')">
          <i class="mdi mdi-dots-horizontal"></i>
        </button>
        <div class="menu" v-if="s.showTools === 'more'">
          <button @click="openDialog('fen')">输入 FEN</button
          ><button @click="run(api.copyFen)">复制 FEN</button>
          <button @click="run(api.exportDiagram)">导出棋盘图片</button>
          <button
            @click="
              run(() => {
                current.arrows = []
                s.doc.date = Date.now()
              })
            "
          >
            清除标记
          </button>
          <hr />
          <button @click="run(api.lab.open)">本地引擎双局赛</button>
          <button @click="openDialog('settings', 'time')">
            用时与后台思考
          </button>
          <button @click="openDialog('settings', 'display')">棋盘与外观</button>
          <button @click="openDialog('log')">引擎与连线记录</button>
          <button @click="d.reset">恢复默认布局</button>
          <hr />
          <button @click="openDialog('help')">使用说明与快捷键</button>
          <button @click="openDialog('classic')">经典揭棋界面</button>
        </div>
      </div>
    </div>
  </header>
  <QuickBar />
  <main class="mac-work" :class="{ resizing: d.size.drag }">
    <section class="left-board">
      <div class="board-set">
        <div
          class="seats"
          v-for="(seat, i) in seats"
          :key="seat.color"
          :style="{ gridRow: i ? 3 : 1 }"
        >
          <span class="disc" :class="seat.color">{{
            team(seat.color)[0]
          }}</span>
          <b>{{ seat.player }}</b>
          <span
            class="seat-role"
            v-if="!s.editing && !s.training && (!u.mode || u.locked)"
            >{{ seat.role }}</span
          >
          <span
            class="active-side"
            v-if="seat.active && !s.preview"
            :class="{ red: seat.color === 'red' }"
            >{{ check ? '被将军' : u.estimated ? '暂定行棋' : '行棋' }}</span
          >
          <span class="spacer"></span>
          <span class="seat-material"
            >{{ seat.count }} 子<span v-if="variant === 'jieqi'">
              · {{ darkCount(activePos.cells, seat.color) }} 暗</span
            ></span
          >
          <button
            class="clock"
            v-if="s.playClock.active"
            @click="api.pauseClock"
            :class="{ danger: s.playClock[seat.color] < 30 }"
            title="本地棋钟，点击暂停或继续"
          >
            <i
              class="mdi"
              :class="s.playClock.paused ? 'mdi-play' : 'mdi-timer-outline'"
            ></i
            >{{ seat.clock }}
          </button>
        </div>
        <div class="game-board">
          <div
            class="meter"
            :class="{
              flipped: s.flipped,
              unknown: !meter || s.training || s.editing || s.preview,
            }"
            :title="'我方得分 · ' + (meter ? scoreText(meter) : '待分析')"
          >
            <div :style="{ height: fraction + '%' }"></div>
          </div>
          <Board />
          <div
            class="result"
            v-if="
              result &&
              !s.editing &&
              !s.training &&
              !s.preview &&
              (!u.mode || u.phase === 'locked')
            "
          >
            {{ result }}
          </div>
          <div class="detached" v-if="s.preview?.detached">
            试走副本 · 实盘仍在同步
          </div>
        </div>
      </div>
      <div class="bottom-controls" v-if="s.preview">
        <button class="small" @click="api.hidePreview">
          {{ s.preview.detached ? '返回实盘' : '退出试走' }}
        </button>
        <button
          class="icon"
          title="上一步"
          :disabled="!s.preview.index"
          @click="api.previewStep(-1)"
        >
          <i class="mdi mdi-chevron-left"></i>
        </button>
        <b
          >{{ s.preview.history ? '回看' : '变化' }} {{ s.preview.index }} /
          {{ s.preview.seq.length }}</b
        >
        <button
          class="icon"
          title="下一步"
          :disabled="s.preview.index >= s.preview.seq.length"
          @click="api.previewStep(1)"
        >
          <i class="mdi mdi-chevron-right"></i>
        </button>
        <button
          v-if="!s.preview.detached"
          class="small solid"
          :disabled="!s.preview.index"
          @click="api.keepVariation"
        >
          加入棋谱
        </button>
        <button v-else class="small" @click="api.copyFen">复制局面</button>
      </div>
      <div class="bottom-controls live" v-else-if="u.mode">
        <span class="dot" :class="{ idle: u.phase !== 'locked' }"></span>
        <b class="ellipsis" :title="u.detail || u.message">{{ u.message }}</b
        ><span class="spacer"></span>
        <button v-if="u.mode === 'live'" class="small" @click="link.pause">
          {{ u.paused ? '继续' : '暂停' }}
        </button>
        <button class="small" @click="link.crop">框选</button>
        <button class="small danger" @click="link.stop">断开</button>
      </div>
      <div class="bottom-controls" v-else-if="s.editing">
        <b>摆棋</b><span class="muted">选择棋子后点击交点放置，再点移除</span>
      </div>
      <div class="bottom-controls" v-else-if="s.training">
        <b>{{ s.training.won ? '已解出' : '轮到' + team(pos.turn) }}</b
        ><button class="small" @click="s.training.hint = !s.training.hint">
          {{ s.training.hint ? '隐藏提示' : '提示' }}</button
        ><button class="small" @click="api.leavePractice">退出练习</button>
      </div>
      <div v-else class="bottom-controls navigator">
        <button
          class="icon"
          title="悔棋，保留为变着 U"
          :disabled="!s.doc.cursor || lock"
          @click="api.undo"
        >
          <i class="mdi mdi-undo-variant"></i></button
        ><i class="divider"></i>
        <button
          class="icon"
          title="回到开局"
          :disabled="!s.doc.cursor || lock"
          @click="step(-Infinity)"
        >
          <i class="mdi mdi-skip-backward"></i>
        </button>
        <button
          class="icon"
          title="上一步 ←"
          :disabled="!s.doc.cursor || lock"
          @click="step(-1)"
        >
          <i class="mdi mdi-chevron-left"></i>
        </button>
        <span class="counter">{{ recent }} / {{ line.length - 1 }}</span>
        <button
          class="icon"
          title="下一步 →"
          :disabled="!current.children.length || lock"
          @click="step(1)"
        >
          <i class="mdi mdi-chevron-right"></i>
        </button>
        <button
          class="icon"
          title="最后一步"
          :disabled="!current.children.length || lock"
          @click="step(Infinity)"
        >
          <i class="mdi mdi-skip-forward"></i>
        </button>
        <i class="divider"></i>
        <button
          class="icon"
          title="自动播放棋谱"
          :disabled="s.doc.nodes.length < 2 || lock"
          @click="api.replay"
        >
          <i class="mdi" :class="s.autoReplay ? 'mdi-pause' : 'mdi-play'"></i>
        </button>
        <select
          class="speed"
          title="播放倍速"
          v-model.number="prefs.replayMs"
          @change="api.retimeReplay"
        >
          <option
            v-for="n in [0.5, 1, 1.5, 2, 3, 5]"
            :value="Math.round(1300 / n)"
            :key="n"
          >
            {{ n }}×
          </option>
        </select>
      </div>
    </section>
    <div
      class="grip vert"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整右侧宽度"
      :aria-valuenow="d.side"
      tabindex="0"
      @pointerdown="d.drag($event, 'width')"
      @keydown="d.keys($event, 'width')"
      @dblclick="d.remember({ side: 0 })"
    ></div>
    <aside class="inspector" :class="{ dual: d.split }">
      <div class="studio-side">
        <Editor v-if="s.editing" />
        <template v-else>
          <nav class="tabs">
            <button
              v-for="[key, title] in tabs"
              :key="key"
              :class="{ on: s.tab === key }"
              :disabled="!!s.training && key !== 'learn'"
              @click="tab(key)"
            >
              {{ title
              }}<span class="dot" v-if="key === 'link' && u.mode"></span>
            </button>
            <button
              class="dock-toggle"
              :disabled="!d.canSplit"
              :class="{ good: d.split }"
              :title="
                !d.canSplit
                  ? '放大窗口后可拆分面板'
                  : d.split
                    ? '收起下方面板'
                    : '显示下方面板'
              "
              @click="d.remember({ open: !d.split })"
            >
              <i
                class="mdi"
                :class="d.split ? 'mdi-dock-bottom' : 'mdi-view-agenda-outline'"
              ></i>
            </button>
          </nav>
          <div class="side-scroll" :key="s.tab">
            <MacAnalysis v-if="s.tab === 'analysis'" />
            <Connect v-else-if="s.tab === 'link'" />
            <Practice v-else-if="s.tab === 'learn'" />
            <Scores v-else />
          </div>
        </template>
      </div>
      <template v-if="d.split">
        <div
          class="grip horiz"
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整下方面板"
          :aria-valuenow="d.bottom"
          tabindex="0"
          @pointerdown="d.drag($event, 'height')"
          @keydown="d.keys($event, 'height')"
          @dblclick="d.remember({ bottom: 0 })"
        ></div>
        <LowerDeck />
      </template>
    </aside>
  </main>
  <footer class="mac-foot">
    <button
      class="status-source"
      @click="openDialog('log')"
      :title="u.label || s.doc.title"
    >
      <span class="dot" :class="{ idle: u.mode && u.phase !== 'locked' }"></span
      >{{ d.signal }}<b v-if="u.mode" class="ellipsis">{{ u.label }}</b>
    </button>
    <span class="cut"></span>
    <button class="status-engine" @click="openDialog('settings')">
      <i class="mdi mdi-memory"></i>{{ api.model.value.short }}
    </button>
    <span
      class="status-turn"
      :title="turnNote"
      :class="{ red: mySide === 'red' }"
      >{{ mySide === 'red' ? '我执红' : '我执黑'
      }}<b v-if="meter"
        >{{ meter.previous ? '上手 ' : '' }}{{ scoreText(meter) }}</b
      ></span
    >
    <span class="cut"></span>
    <button class="run-status" @click="openDialog('log')" :title="d.task">
      <span class="ellipsis">{{ d.task }}</span
      ><strong v-if="d.time">{{ d.time }}</strong>
    </button>
    <span class="spacer"></span>
    <button v-if="s.unsaved" @click="api.retryArchive" class="danger">
      {{ s.unsaved }} 局待保存
    </button>
    <button
      v-if="u.mode === 'live'"
      @click="d.activate('follow')"
      :title="d.budget"
      class="status-plan"
    >
      {{ c.once.value ? '仅本手' : c.armed.value ? '自动走棋' : '仅建议'
      }}{{
        series.state.armed ? ' · 续盘 ' + series.state.completed + ' 局' : ''
      }}
    </button>
    <button
      v-if="pending"
      class="stop-all"
      @click="api.emergency"
      title="紧急停止自动走棋与续盘 ⌃⌥."
    >
      <i class="mdi mdi-stop-circle-outline"></i>急停
    </button>
    <template v-else>
      <button
        v-if="!u.mode"
        @click="openDialog('settings', 'time')"
        class="foot-timing"
        title="用时与后台思考"
      >
        <i class="mdi mdi-timer-outline"></i>用时设置
      </button>
      <button @click="api.copyFen">
        <i class="mdi mdi-content-copy"></i>复制 FEN
      </button>
    </template>
  </footer>
</template>

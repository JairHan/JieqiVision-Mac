<script setup>
import { computed, inject, ref, onUnmounted } from 'vue'

const api = inject('studio')
const { s, prefs, link, e, result, evalOf, openDialog } = api
const { control: c, ui: u, series } = link
const tooltip = ref(null)
let timer = 0
function hide() {
  clearTimeout(timer)
  tooltip.value = null
}
onUnmounted(hide)
function hover(ev, t) {
  hide()
  const b = ev.currentTarget.getBoundingClientRect()
  const x = Math.min(
    window.innerWidth - 140,
    Math.max(140, b.left + b.width / 2),
  )
  timer = setTimeout(() => {
    tooltip.value = { x, y: b.bottom + 7, t }
  }, 380)
}
function activate(t) {
  hide()
  if (t.disabled) return api.notify(t.disabled)
  s.showTools = false
  t.exec()
}
const commands = computed(() => {
  const live = u.mode === 'live',
    locked = s.editing || s.pending || s.training || s.review
  const playing = s.ai !== 'off' || s.autoReplay
  const busy = locked ? '请先结束当前编辑、练习或复盘' : ''
  const local = busy || (u.mode ? '跟随时请从棋谱进入只读回看' : '')
  const idle = local || (playing ? '请先接管本地对局或停止播放' : '')
  const needsWindow = live && !u.paused ? '' : '请先连接并恢复目标窗口'
  const armed = c.armed.value || c.arming.value
  const seriesOn = series.state.armed || series.state.arming
  const thinking = e.phase === 'thinking'
  const search = thinking || e.phase === 'booting' || e.phase === 'recovering'
  const waiting =
    armed &&
    (!c.side.value || c.side.value === api.pos.value.turn || c.receipt.value)
  const searchBlock =
    busy ||
    (playing
      ? '本地电脑正在对弈或播放'
      : waiting
        ? '托管中，请用闪电按钮只结束本手'
        : e.phase === 'stopping'
          ? '正在切换搜索'
          : result.value
            ? '当前对局已结束'
            : u.mode && (!u.known || u.phase !== 'locked')
              ? '请先确认棋盘及行棋方'
              : '')
  // 图标分组与菜单共用动作函数，点亮状态只来自实际授权、任务与偏好，不预判异步操作成功。
  function tool(
    id,
    icon,
    title,
    exec,
    disabled = '',
    hotkey = '',
    on = false,
    optional = 0,
  ) {
    return { id, icon, title, exec, disabled, hotkey, on, optional }
  }
  return [
    [
      tool('new', 'plus-box', '新局', () => openDialog('new'), busy, '⌘N'),
      tool(
        'open',
        'folder-open',
        '导入棋谱',
        () => openDialog('import'),
        busy,
        '⌘U',
      ),
      tool(
        'save',
        'content-save',
        '保存与导出',
        () => openDialog('save'),
        busy,
        '⌘S',
      ),
      tool(
        'library',
        'bookshelf',
        '棋谱库',
        () => openDialog('library'),
        busy,
        '⌘B',
      ),
      tool(
        'book',
        'book-open-page-variant',
        '开局库',
        () => openDialog('book'),
        busy,
      ),
      tool(
        'cloud',
        'cloud-search-outline',
        '云库',
        () => openDialog('book', 'cloud'),
        busy,
      ),
      tool(
        'diagram',
        'image-outline',
        '导出局面图片',
        api.exportDiagram,
        '',
        '',
        false,
        2,
      ),
    ],
    [
      tool(
        'edit',
        'pencil-box-outline',
        '摆棋',
        api.edit,
        local,
        '⌘E',
        !!s.editing,
      ),
      tool(
        'flip',
        'swap-vertical',
        '翻转视图',
        () => (s.flipped = !s.flipped),
        '',
        '⌘F',
        s.flipped,
      ),
      tool(
        'turn',
        'account-switch',
        '转换行棋方',
        api.switchTurn,
        idle || (s.playClock.active ? '本地棋钟运行中' : ''),
        '',
        false,
        1,
      ),
      tool(
        'undo',
        'undo-variant',
        '悔棋',
        api.undo,
        local || (!s.doc.cursor ? '还没有可撤回的着法' : ''),
        'U',
      ),
      tool(
        'left',
        'skip-previous',
        '上一步',
        () => api.step(-1),
        local || (!s.doc.cursor ? '已到开局' : ''),
        '←',
        false,
        1,
      ),
      tool(
        'right',
        'skip-next',
        '下一步',
        () => api.step(1),
        local || (!api.current.value.children.length ? '已到末局' : ''),
        '→',
        false,
        1,
      ),
      tool(
        'play',
        s.autoReplay ? 'pause-circle' : 'play-circle',
        s.autoReplay ? '暂停播放' : '播放棋谱',
        api.replay,
        local || (s.doc.nodes.length < 2 ? '暂无可播放的着法' : ''),
        '',
        s.autoReplay,
        2,
      ),
      tool(
        'copy',
        'content-copy',
        '复制 FEN',
        api.copyFen,
        '',
        '⌘⇧C',
        false,
        2,
      ),
      tool(
        'paste',
        'clipboard-text-outline',
        '输入 FEN',
        () => openDialog('fen'),
        busy,
        '⌘⇧V',
        false,
        2,
      ),
    ],
    [
      tool(
        'search',
        search && !s.ponder.active
          ? 'stop-circle-outline'
          : 'chart-timeline-variant',
        s.ponder.active ? '改看实盘' : search ? '停止分析' : '开始分析',
        api.toggleSearch,
        searchBlock,
        '空格',
        search && !s.ponder.active,
      ),
      tool(
        'alternate',
        'shuffle-variant',
        '换一招',
        api.excludeTop,
        idle || (!evalOf.value?.move ? '请先获得首选着法' : ''),
        '',
        false,
        1,
      ),
      tool(
        'ai',
        'robot',
        '人机对弈',
        () => openDialog('ai'),
        local,
        '',
        s.ai !== 'off',
      ),
      tool(
        'compare',
        'compare-horizontal',
        '双引擎对比',
        () => {
          s.tab = 'analysis'
          api.lab.compare()
        },
        api.lab.canCompare.value ? '' : '请先结束自动操作、试走或练习',
        '',
        api.lab.lab.parallel,
        2,
      ),
      tool(
        'review',
        'chart-line',
        '全局复盘',
        api.review,
        s.review
          ? ''
          : local || (s.doc.nodes.length < 2 ? '至少走一步后可以复盘' : ''),
        '',
        !!s.review,
        1,
      ),
      tool(
        'timing',
        'timer-outline',
        '用时设置',
        () => openDialog('settings', 'time'),
        busy,
        '⌘⇧T',
      ),
      tool(
        'background',
        'brain',
        '后台思考',
        () => {
          prefs.background = !prefs.background
          api.notify(
            prefs.background
              ? '已开启后台思考，自动走棋回读后开始预测'
              : '已关闭后台思考',
          )
        },
        '',
        '',
        prefs.background,
      ),
      tool(
        'now',
        'lightning-bolt',
        '立即出招',
        api.forceNow,
        !thinking ||
          !['move', 'ai'].includes(e.role) ||
          c.receipt.value ||
          e.stage === 'finish'
          ? '仅在托管或本地电脑思考时可提前结束本手'
          : '',
        '⌘⇧R',
      ),
    ],
    [
      tool(
        'connect',
        'monitor-share',
        '选择窗口',
        () => link.action('pick'),
        busy,
        '⌘L',
        live,
      ),
      tool(
        'image',
        'image-search',
        '打开棋盘图片',
        () => link.action('photo'),
        busy,
        '⌘O',
        u.mode === 'image',
        1,
      ),
      tool(
        'clip',
        'clipboard-arrow-down-outline',
        '识别剪贴板',
        () => link.action('clip'),
        busy,
        '⌘I',
        false,
        2,
      ),
      tool(
        'crop',
        'crop-free',
        '框选棋盘',
        link.crop,
        !u.mode
          ? '请先选择来源'
          : armed || seriesOn
            ? '重新标定前请先停止外部操作'
            : '',
        '',
        false,
        1,
      ),
      tool(
        'follow',
        u.paused ? 'play-pause' : 'pause',
        '暂停或继续跟随',
        link.pause,
        live ? '' : '请先连接窗口',
        '',
        u.paused,
        2,
      ),
      tool(
        'auto',
        'mouse',
        '自动走棋',
        () => link.series.manualPlay(),
        armed
          ? ''
          : needsWindow ||
              (!link.actionable.value ? '请先确认真实棋盘和行棋方' : ''),
        '',
        armed,
      ),
      tool(
        'next',
        'repeat',
        '自动续盘',
        () => series.toggle(),
        seriesOn ? '' : needsWindow,
        '',
        seriesOn,
      ),
      tool(
        'shot',
        'camera-outline',
        '续盘截图选点',
        series.setup,
        needsWindow || (seriesOn ? '请先关闭续盘，再录制按钮' : ''),
        '',
        false,
        2,
      ),
    ],
  ]
})
</script>
<template>
  <nav class="top-tools" aria-label="常用工具栏" @mouseleave="hide">
    <div class="tool-block" v-for="(group, i) in commands" :key="i">
      <button
        v-for="t in group"
        :key="t.id"
        :aria-label="t.title"
        :aria-disabled="!!t.disabled"
        :data-command="t.id"
        :data-hide="t.optional"
        :class="{ lit: t.on }"
        @pointerenter="hover($event, t)"
        @pointerleave="hide"
        @focus="hover($event, t)"
        @blur="hide"
        @click="activate(t)"
      >
        <i :class="'mdi mdi-' + t.icon" aria-hidden="true"></i>
        <span class="tool-label" v-if="prefs.toolLabels">{{ t.title }}</span>
      </button>
    </div>
    <div class="spacer"></div>
    <button
      class="stop-tool"
      aria-label="紧急停止"
      title="紧急停止自动走棋与续盘 ⌃⌥."
      @click="api.emergency"
      :disabled="
        !c.armed.value &&
        !c.arming.value &&
        !series.state.armed &&
        !series.state.arming
      "
    >
      <i class="mdi mdi-stop-circle"></i>急停
    </button>
    <button class="log-tool" title="诊断与记录 ⌘⇧D" @click="openDialog('log')">
      <i class="mdi mdi-list-box-outline"></i>
    </button>
    <button class="help-tool" title="帮助" @click="openDialog('help')">
      <i class="mdi mdi-help-circle-outline"></i>
    </button>
    <div
      v-if="tooltip"
      class="tool-tip"
      role="tooltip"
      :style="{ left: tooltip.x + 'px', top: tooltip.y + 'px' }"
    >
      <b>{{ tooltip.t.title }}</b
      ><kbd v-if="tooltip.t.hotkey">{{ tooltip.t.hotkey }}</kbd>
      <p v-if="tooltip.t.disabled">{{ tooltip.t.disabled }}</p>
      <p v-else-if="tooltip.t.id === 'background'">
        {{ prefs.background ? '已开启' : '未开启' }} · 托管时提前准备我方回复
      </p>
    </div>
  </nav>
</template>

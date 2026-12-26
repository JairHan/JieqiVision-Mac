import { computed, reactive, watch, onMounted, onUnmounted } from 'vue'
import { describePlan } from './thinking.js'
import { team } from './position.js'

export const presets = [
  ['analysis', '分析', 'chart-timeline-variant', 'analysis', 'moves'],
  ['follow', '连线', 'monitor-screenshot', 'link', 'lines'],
  ['review', '复盘', 'chart-line', 'review', 'moves'],
  ['learn', '练习', 'school-outline', 'learn', 'book'],
]
export function useLayout(api) {
  const { prefs, s, link, e, handPlan, result, pos } = api,
    control = link.control,
    ui = link.ui
  const size = reactive({
    width: window.innerWidth || 1190,
    height: window.innerHeight || 844,
    drag: '',
    side: 0,
    bottom: 0,
  })
  const current = computed(
    () => presets.find((p) => p[0] === prefs.layout) || presets[0],
  )
  const saved = computed(() => prefs.workspaces[current.value[0]] || {})
  function remember(delta) {
    prefs.workspaces[current.value[0]] = { ...saved.value, ...delta }
  }
  const canSplit = computed(
    () => size.height >= 692 && size.width >= 900 && !s.editing && !s.training,
  )
  const split = computed(
    () =>
      canSplit.value &&
      (saved.value.open ?? (size.height >= 807 && size.width >= 1250)),
  )
  const side = computed(() => {
    const w = size.width,
      h = size.height
    const comfortable = Math.min(
      w * 0.44,
      Math.max(w * 0.355, w - (h - 120) * 0.925 - 142),
    )
    const suggestion =
      prefs.layout === 'follow'
        ? Math.min(404, w * 0.355)
        : prefs.layout === 'review'
          ? w * 0.43
          : comfortable
    return Math.round(
      Math.max(
        332,
        Math.min(
          w - 500,
          640,
          (size.drag === 'width' ? size.side : saved.value.side) || suggestion,
        ),
      ),
    )
  })
  const bottom = computed(() =>
    Math.round(
      Math.min(
        size.height - 525,
        Math.max(
          148,
          (size.drag === 'height' ? size.bottom : saved.value.bottom) ||
            size.height * 0.183,
        ),
      ),
    ),
  )
  const lower = computed(() => saved.value.lower || current.value[4])
  const style = computed(() => ({
    '--side': side.value + 'px',
    '--dock': bottom.value + 'px',
    '--scale': (prefs.scale || 100) / 100,
    '--ui-size': (14 * (prefs.scale || 100)) / 100 + 'px',
  }))
  function resize() {
    size.width = window.innerWidth
    size.height = window.innerHeight
  }
  function move(ev) {
    if (size.drag === 'width') size.side = size.width - ev.clientX - 15
    if (size.drag === 'height') size.bottom = size.height - ev.clientY - 48
  }
  function finish() {
    if (size.drag === 'width') remember({ side: side.value })
    if (size.drag === 'height') remember({ bottom: bottom.value })
    size.drag = ''
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
  }
  function drag(ev, axis) {
    if (ev.button !== 0) return
    ev.preventDefault()
    size.side = side.value
    size.bottom = bottom.value
    size.drag = axis
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }
  function keys(ev, axis) {
    const inc = { ArrowUp: 16, ArrowDown: -16, ArrowLeft: 16, ArrowRight: -16 }[
      ev.key
    ]
    if (!inc) return
    ev.preventDefault()
    ev.stopPropagation()
    if (axis === 'width') remember({ side: side.value + inc })
    else remember({ bottom: bottom.value + inc })
  }
  function activate(name, persist = true) {
    const match = presets.find((p) => p[0] === name)
    if (!match || s.editing || s.pending) return
    if (s.training && name !== 'learn') return api.notify('请先退出当前练习')
    if (s.review && name !== 'review')
      return api.notify('请等待复盘结束，或先停止复盘')
    if (persist) prefs.layout = name
    s.tab = match[3]
    s.showTools = false
  }
  function reset() {
    finish()
    prefs.workspaces = {}
    prefs.scale = 100
    s.showTools = false
    api.notify('已恢复默认布局，时间方案与棋谱保持不变')
  }
  watch(
    () => ui.mode,
    (name, old) => {
      if (name && !old) {
        prefs.layout = 'follow'
        s.tab = 'link'
      } else if (!name && old && prefs.layout === 'follow') {
        prefs.layout = 'analysis'
        s.tab = 'analysis'
      }
    },
  )
  watch(
    () => s.training,
    (v) => {
      if (v) s.tab = 'learn'
    },
  )
  const signal = computed(() =>
    ui.mode === 'image'
      ? '图片 · 只读'
      : ui.mode !== 'live'
        ? '本地棋盘'
        : ui.paused
          ? '跟随暂停'
          : ui.estimated
            ? '轮次待核实'
            : !ui.known && ui.locked
              ? '等待行棋方'
              : {
                  lost: '原窗口断流',
                  settling: '正在复核',
                  locked: '画面同步',
                  covered: '画面遮挡',
                  soft: '交叉验证',
                  searching: '定位棋盘',
                }[ui.phase] || '等待画面',
  )
  const task = computed(() => {
    const r = link.series.state
    if (r.triggered) return r.reason || '等待下一局'
    if (r.checkingButton) return '复核续盘按钮'
    if (control.receipt.value)
      return control.waitingForReceipt.value
        ? '回读较慢 · 不重复点击'
        : control.hint.value
    if (control.held.value) return control.hint.value
    if (control.arming.value) return '核对操作权限'
    if (e.phase === 'booting') return '加载引擎'
    if (e.phase === 'recovering') return '引擎恢复中'
    if (e.phase === 'error') return '引擎不可用'
    if (s.editing) return '编辑局面'
    if (s.training) return '练习中'
    if (s.review) return '逐手复盘'
    if (result.value && (!ui.mode || ui.phase === 'locked')) return result.value
    if (e.phase === 'thinking') {
      if (e.stage === 'gate') return e.limit || '等待发送时间'
      if (e.stage === 'finish') return '等待最终着法'
      if (e.role === 'scout') return '后台思考 · 寻找应手'
      if (e.role === 'forecast')
        return (
          (e.stage === 'prepared' ? '回复已准备' : '后台思考') +
          ' · ' +
          s.ponder.label
        )
      if (e.role === 'move') return e.plan || '我方思考'
      if (e.role === 'ai') return '电脑思考'
      return s.analysisFilter
        ? '限定搜索'
        : team(pos.value.turn) + ' · 持续分析'
    }
    if (control.armed.value) return control.hint.value
    if (e.phase === 'stopping') return '结束搜索'
    if (ui.mode && ui.phase !== 'locked') return ui.message
    if (e.limit) return e.limit
    if (e.best || e.pv.length) return '分析已停止'
    return api.skippedOpponent.value ? '等待我方走棋' : '引擎待命'
  })
  const time = computed(() => {
    if (e.phase !== 'thinking' || e.stage === 'prepared') return ''
    const remain = (e.goal || e.stage === 'gate') && e.role !== 'forecast'
    return (
      (remain ? '余 ' : '') +
      ((remain ? e.remainingMs : e.elapsedMs) / 1000).toFixed(1) +
      ' s'
    )
  })
  const budget = computed(() => describePlan(handPlan.value))
  onMounted(() => {
    window.onDeskLayout = (name) =>
      name === 'reset' ? reset() : activate(name)
    window.addEventListener('resize', resize)
    resize()
    if (!ui.mode) activate(prefs.layout, false)
  })
  onUnmounted(() => {
    delete window.onDeskLayout
    window.removeEventListener('resize', resize)
    finish()
  })
  return reactive({
    style,
    split,
    canSplit,
    lower,
    side,
    bottom,
    size,
    drag,
    keys,
    reset,
    activate,
    remember,
    current,
    signal,
    task,
    time,
    budget,
  })
}

import { reactive, watch, onMounted, onUnmounted } from 'vue'
import { loadValue, saveValue } from './library.js'
import { clampInteger } from './hardware.js'

// 方案可保留，执行授权只对本次已选窗口生效。换窗、暂停、换棋种和紧急停止都取消队列。
export function useSeries({
  native,
  s,
  ui,
  control,
  variant,
  gameResult,
  stopSearch,
  notify,
  event,
  pauseForDialog,
  resumeDialog,
}) {
  const state = reactive({
    plan: null,
    draft: null,
    shot: null,
    testing: [],
    busy: false,
    armed: false,
    arming: false,
    reason: '',
    completed: 0,
    clicked: [],
    awaiting: false,
    triggered: false,
    checkingButton: false,
    settling: false,
    diagnostic: null,
    selecting: -1,
    phoneChoices: [],
    phoneRounds: false,
    checking: false,
  })
  let loadedSlot = ''
  let key = '',
    epoch = 0,
    roundTag = 0,
    timer = 0,
    polling = false,
    firstMissing = 0
  const slot = () =>
    ['rounds', ui.label, variant.value, ui.currentProfile || 'default'].join(
      ':',
    )
  const blank = () => ({
    steps: [],
    delay: 900,
    any: true,
    policy: 3,
    limit: 0,
    trigger: 'button',
    nextSide: 'auto',
  })
  const copy = (v) => JSON.parse(JSON.stringify(v))
  function timing(plan, fallback = blank()) {
    plan.delay = clampInteger(plan.delay, 350, 3000, fallback.delay)
    plan.limit = clampInteger(plan.limit, 0, 50, fallback.limit)
  }
  function stop(reason = '', alsoNative = true) {
    const had = state.armed || state.arming
    epoch++
    key = ''
    state.armed = false
    state.arming = false
    state.reason = reason
    state.awaiting = false
    state.triggered = false
    state.checkingButton = false
    polling = false
    firstMissing = 0
    state.settling = false
    if (had && alsoNative) native('seriesStop').catch(() => {})
  }
  function load() {
    stop()
    loadedSlot = slot()
    state.phoneRounds = false
    const obj = loadValue(loadedSlot, null)
    state.plan =
      Array.isArray(obj?.steps) && obj.steps.length > 0 && obj.steps.length <= 6
        ? obj
        : null
    // 旧版默认只检查将死画面。升级后用已录制的按钮处理认输、超时、和棋等情况，
    // 保留 2.1.2 起用户明确选择的次数、位置、顺序和先手设置。
    if (state.plan) timing(state.plan)
    if (state.plan && state.plan.policy !== 3) {
      if (state.plan.policy !== 2) {
        if (!state.plan.resume) state.plan.nextSide = 'auto'
        delete state.plan.resume
        state.plan.limit = 0
      }
      state.plan.policy = 3
      state.plan.trigger = 'button'
    }
    state.completed = 0
    state.clicked = []
    state.shot = null
    state.testing = []
  }
  async function check(prompt = false) {
    try {
      state.diagnostic = await native(
        prompt ? 'controlRequest' : 'controlState',
        { method: state.diagnostic?.accessibility ? 'mouse' : ui.route },
      )
      const ok =
        ui.route === 'ax'
          ? state.diagnostic.accessibility
          : state.diagnostic.post
      if (
        ok &&
        control.needsPermission.value &&
        !control.armed.value &&
        !control.arming.value
      )
        control.off('控制权限已生效，请手动开启自动走棋')
    } catch (e) {
      notify(e.message || String(e), true)
    }
  }
  async function phoneList() {
    if (state.checking) return
    const session = ui.session
    ui.device = ''
    state.phoneChoices = []
    state.checking = true
    try {
      const devices = await native('androidDevices')
      if (session !== ui.session || ui.route !== 'adb') return
      if (!Array.isArray(devices) || !devices.length)
        throw Error('未检测到已授权的安卓设备，请检查数据线和 USB 调试授权')
      state.phoneChoices = devices
      if (devices.length === 1) ui.device = devices[0].serial
    } catch (e) {
      notify(e.message || String(e), true)
    } finally {
      state.checking = false
    }
  }
  async function refreshShot() {
    if (state.busy) return
    state.busy = true
    state.selecting = -1
    state.testing = []
    const session = ui.session
    try {
      const shot = await native('seriesShot', { session })
      if (ui.session === session && s.modal === 'series') {
        state.shot = shot
        // 每次换截图后重新定位。不要把上一屏的标记直接画在下一屏。
        if (state.draft?.steps.length) await test(true)
      }
    } catch (e) {
      notify(e.message || String(e), true)
    } finally {
      state.busy = false
    }
  }
  async function setup() {
    if (ui.mode !== 'live') return
    if (state.armed || state.arming)
      return notify('编辑目标前请先关闭自动续盘，自动走棋可以保持开启')
    if (control.posting() || control.expectedMove?.())
      return notify('请等待刚才的一手回读后再录制续盘按钮')
    stop()
    state.draft = copy(state.plan || blank())
    state.shot = null
    state.testing = []
    s.modal = 'series'
    try {
      await pauseForDialog('series')
      await refreshShot()
    } catch {
      notify('窗口未就绪，请重新选择', true)
      close(false)
    }
  }
  async function mark(point) {
    if (!state.shot || state.busy || s.modal !== 'series') return
    const steps = state.draft.steps
    if (state.selecting >= 0) {
      const old = steps[state.selecting]
      if (
        old &&
        point.x > 0.01 &&
        point.x < 0.99 &&
        point.y > 0.025 &&
        point.y < 0.99
      ) {
        const found = state.testing[state.selecting]
        if (!found?.found) return notify('请先截取能看到该目标的画面')
        // 重新截图后按钮可能已平移。把新点击点还原到该模板原有的坐标系。
        const x = point.x - found.x + (old.clickX ?? old.x)
        const y = point.y - found.y + (old.clickY ?? old.y)
        if (x <= 0.01 || x >= 0.99 || y <= 0.025 || y >= 0.99)
          return notify('点击位置超出有效区域')
        old.clickX = x
        old.clickY = y
        state.testing[state.selecting] = {
          found: true,
          x: point.x,
          y: point.y,
          marked: true,
        }
        state.selecting = -1
      }
      return
    }
    if (steps.length >= 6) return notify('每个方案最多设置 6 个按钮')
    state.busy = true
    try {
      const token = state.shot.key
      const item = await native('seriesMark', {
        session: ui.session,
        key: token,
        ...point,
      })
      if (s.modal === 'series' && state.shot?.key === token) {
        // 同一张按钮连点两次可能源自双击，不能登记成两个独立动作。
        if (
          steps.some(
            (step) =>
              step.patch === item.patch &&
              Math.abs(step.x - item.x) < 0.012 &&
              Math.abs(step.y - item.y) < 0.012,
          )
        )
          return notify('已记录该按钮，无需重复添加')
        steps.push({ ...item, name: '按钮 ' + (steps.length + 1) })
        state.testing[steps.length - 1] = {
          found: true,
          marked: true,
          x: item.x,
          y: item.y,
        }
      }
    } catch (e) {
      notify(e.message || String(e), true)
    } finally {
      state.busy = false
    }
  }
  async function test(silent = false) {
    if (!state.shot || !state.draft?.steps?.length) return
    state.busy = true
    try {
      const token = state.shot.key
      const found = await native('seriesPreview', {
        session: ui.session,
        key: token,
        steps: copy(state.draft.steps),
      })
      if (s.modal !== 'series' || state.shot?.key !== token) return
      state.testing = found
      if (!silent)
        notify(
          '本张截图匹配 ' +
            found.filter((a) => a.found).length +
            ' 个目标，未点击',
        )
    } catch (e) {
      notify(e.message || String(e), true)
    } finally {
      state.busy = false
    }
  }
  function close(save = false) {
    if (save) {
      if (loadedSlot !== slot())
        return notify('当前连线已变化，请重新截图', true)
      timing(state.draft, state.plan || blank())
      if (!saveValue(slot(), state.draft))
        return notify('空间不足，方案没有保存', true)
      state.plan = state.draft.steps.length ? copy(state.draft) : null
      notify(
        state.plan ? '已保存。确认后再打开自动续盘' : '已清除本方案的续盘目标',
      )
    }
    native('seriesForget').catch(() => {})
    state.draft = null
    state.shot = null
    state.selecting = -1
    state.testing = []
    s.modal = ''
    resumeDialog()
  }
  async function toggle() {
    if (state.armed || state.arming) {
      stop('已关闭续盘')
      return
    }
    if (!state.plan?.steps?.length) return setup()
    const phone = ui.route === 'adb' && state.phoneRounds
    if (phone && !ui.device) {
      state.reason = '请先检测并选择已授权的安卓设备'
      return
    }
    const request = ++epoch
    state.arming = true
    try {
      const reply = await native('seriesArm', {
        ...copy(state.plan),
        session: ui.session,
        // 只有明确选择兼容鼠标时才发送系统级点击。控件和手机投屏的续盘默认也绑定原窗口。
        method: phone ? 'adb' : ui.route === 'mouse' ? 'mouse' : 'window',
        serial: phone ? ui.device : '',
      })
      if (!reply || request !== epoch) {
        if (request !== epoch) native('seriesStop').catch(() => {})
        return
      }
      key = reply
      state.armed = true
      state.arming = false
      state.completed = 0
      state.clicked = []
      state.reason =
        state.plan.trigger === 'button'
          ? '正在检测续盘按钮'
          : '等待终局或结算画面'
      event(
        state.plan.limit
          ? '已启用续盘，最多 ' + state.plan.limit + ' 次'
          : '已启用持续续盘，直到手动关闭',
      )
    } catch (e) {
      if (request === epoch) {
        stop(e.message || String(e))
        await check()
      }
    }
  }
  // 只在识别器已确认新棋盘后重新开放本轮的按钮。续盘与走棋的开关各自独立。
  async function finishRound() {
    if (!state.armed || state.settling || !key) return
    state.settling = true
    const old = key,
      request = epoch
    try {
      const newKey = await native('seriesNext', {
        session: ui.session,
        key: old,
      })
      if (old !== key || !state.armed) return
      if (!newKey) {
        state.armed = false
        key = ''
        state.reason = '已续盘 ' + state.completed + ' 次，达到设置上限'
      } else {
        key = newKey
        state.reason =
          state.plan.trigger === 'button'
            ? '正在检测续盘按钮'
            : '等待下一次结算'
      }
    } catch {
      if (old === key) stop('窗口发生变化，续盘已停止')
    } finally {
      if (epoch === request) state.settling = false
    }
  }
  function nextBoard() {
    roundTag++
    if (!state.armed) return
    const changed = state.clicked.length > 0
    state.triggered = false
    state.checkingButton = false
    state.awaiting = false
    state.clicked = []
    firstMissing = 0
    if (changed) {
      state.completed++
      event('已看到新局，续盘 ' + state.completed + ' 次')
    }
    finishRound()
  }
  function manualPlay() {
    return control.toggle()
  }
  async function poll() {
    if (
      !state.armed ||
      state.arming ||
      state.settling ||
      polling ||
      s.modal ||
      ui.paused ||
      ui.mode !== 'live' ||
      !key
    )
      return
    if (ui.phase === 'lost') return
    if (state.awaiting) return
    const covered = ui.phase === 'covered'
    const missing = ui.phase === 'settling' && ui.unclear > 2
    if (!missing) firstMissing = 0
    else if (!firstMissing) firstMissing = performance.now()
    const extra =
      state.plan.trigger === 'panel' &&
      firstMissing &&
      performance.now() - firstMissing > 1000
    // 认输时棋盘和轮次可能都没有变化，默认始终查找已选窗口里的专用按钮。
    // 仅当用户主动选择保守触发方式时，才额外要求终局或大面积遮挡。
    const byButton = state.plan.trigger === 'button'
    if (
      !gameResult.value &&
      !covered &&
      !extra &&
      !state.triggered &&
      !byButton &&
      !state.checkingButton
    )
      return
    // 新画面已恢复为普通在局状态时，不再用结算模板继续寻找下一个按钮。
    if (
      state.triggered &&
      !byButton &&
      !gameResult.value &&
      !covered &&
      ui.phase === 'locked' &&
      !state.awaiting
    ) {
      state.awaiting = true
      state.reason = '等待确认新棋盘，已暂停本轮剩余点击'
      return
    }
    // 选子和落子之间不能插入续盘点击，等待回读期间仍要检查结算按钮。
    if (control.posting()) return
    const old = key,
      tag = roundTag
    polling = true
    try {
      const res = await native('seriesCheck', {
        key: old,
        session: ui.session,
      })
      if (old !== key || tag !== roundTag || !state.armed) return
      if (res.state === 'idle') return
      state.checkingButton = res.state === 'confirming'
      if (res.state === 'clicked') {
        state.triggered = true
        stopSearch()
        state.clicked.push(res.button)
        control.hold('正在续盘，自动走棋等待新局', true)
        event('续盘已点击第 ' + res.button + ' 个目标')
        state.reason = res.done
          ? '等待新棋盘'
          : '已点 ' + res.button + '，等待下一目标'
        state.awaiting = res.done
        if (res.final) state.reason = '已完成最后一次点击，等待新棋盘'
      } else if (res.state === 'front')
        state.reason = '请保持游戏窗口在前台且目标无遮挡'
      else if (res.state === 'confirming')
        state.reason = '正在复核目标 ' + res.button
      else if (res.state === 'waiting')
        state.reason = state.triggered ? '正在查找下一目标' : '正在检测续盘按钮'
      else if (res.state === 'suspended') state.reason = '等待原窗口画面恢复'
      else if (res.state === 'done') {
        state.awaiting = true
        state.reason = '等待新棋盘'
      }
    } catch (e) {
      if (old === key && tag === roundTag) stop(e.message || '续盘连接已失效')
    } finally {
      polling = false
    }
  }
  function configuredSide(bottom) {
    if (!state.armed || !state.clicked.length || !control.armed.value) return ''
    const side = state.plan?.nextSide
    if (side === 'mine') return bottom
    return ['red', 'black'].includes(side) ? side : ''
  }
  function activated() {
    if (state.diagnostic) check()
  }
  watch(
    () => ui.phase,
    (phase) => {
      if (phase === 'lost' && state.armed) {
        state.checkingButton = false
        state.reason = '等待原窗口画面恢复'
      }
    },
  )
  watch(
    () => ui.session,
    () => {
      state.phoneChoices = []
    },
  )
  watch(() => [ui.session, ui.currentProfile, variant.value, ui.label], load, {
    flush: 'sync',
  })
  watch(
    () => ui.route,
    () => {
      if (state.armed || state.arming) stop('控制方式变化，已停止续盘')
      control.off()
      state.phoneRounds = false
      if (ui.route !== 'adb') check()
    },
  )
  // 对话框期间不触发目标。只有实际更换来源、改变权限或明确停止才解除本次续盘意图。
  watch(
    () => ui.paused,
    (v) => {
      if (v) stop()
    },
  )
  onMounted(() => {
    window.onSeriesOff = (reason) => stop(reason, false)
    window.addEventListener('focus', activated)
    timer = setInterval(poll, 550)
  })
  onUnmounted(() => {
    clearInterval(timer)
    stop()
    delete window.onSeriesOff
    window.removeEventListener('focus', activated)
  })
  return {
    state,
    manualPlay,
    phoneList,
    check,
    refreshShot,
    setup,
    mark,
    test,
    close,
    toggle,
    stop,
    nextBoard,
    poll,
    configuredSide,
  }
}

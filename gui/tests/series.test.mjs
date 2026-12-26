import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer, reactive, ref, nextTick } from 'vue'
import { useSeries } from '../src/studio/useSeries.js'

// 使用内存中的 Vue 生命周期和模拟窗口，只核对操作请求，不连接真实窗口或投递点击。
function fixture(
  t,
  { plan = {}, check = async () => ({ state: 'waiting' }) } = {},
) {
  const previous = {
    window: globalThis.window,
    localStorage: globalThis.localStorage,
  }
  const stored = {
    steps: [{ x: 0.43, y: 0.68 }],
    policy: 2,
    limit: 3,
    trigger: 'result',
    nextSide: 'mine',
    ...plan,
  }
  globalThis.localStorage = { getItem: () => JSON.stringify(stored) }
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  const ui = reactive({
    mode: 'live',
    phase: 'locked',
    paused: false,
    label: '',
    route: 'mouse',
    session: 1,
    currentProfile: '',
  })
  const gameResult = ref(''),
    control = {
      armed: ref(true),
      hold(...args) {
        holds.push(args)
      },
      posting: () => posting,
      off() {},
    }
  let posting = false,
    series,
    searchStops = 0
  const calls = [],
    holds = []
  const renderer = createRenderer({
    insert() {},
    remove() {},
    createComment: () => ({}),
    parentNode: () => null,
    nextSibling: () => null,
  })
  const app = renderer.createApp({
    setup() {
      series = useSeries({
        s: reactive({ modal: '' }),
        ui,
        control,
        gameResult,
        variant: ref('xiangqi'),
        event() {},
        notify() {},
        stopSearch() {
          searchStops++
        },
        native: async (op, params) => {
          calls.push({ op, params })
          if (op === 'seriesArm') return 'round-a'
          if (op === 'seriesCheck') return check(params)
          if (op === 'seriesNext') return 'round-b'
          if (op === 'seriesStop') return true
          throw Error(op)
        },
      })
      return () => null
    },
  })
  app.mount({})
  t.after(() => {
    app.unmount()
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  })
  ui.label = '本地练习台'
  return {
    ui,
    control,
    series,
    gameResult,
    calls,
    holds,
    setPosting: (v) => (posting = v),
    stops: () => searchStops,
  }
}
test('旧方案在棋盘没有变化的认输画面也会检查，保留次数、位置和固定先手', async (t) => {
  let probes = 0
  const f = fixture(t, {
    check: async () =>
      ++probes === 1
        ? { state: 'confirming', button: 1 }
        : { state: 'clicked', button: 1, done: true },
  })
  const { series, control } = f
  await series.toggle()
  assert.equal(series.state.plan.trigger, 'button')
  assert.equal(series.state.plan.limit, 3)
  assert.deepEqual(series.state.plan.steps, [{ x: 0.43, y: 0.68 }])
  f.setPosting(true)
  await series.poll()
  assert.equal(probes, 0)
  f.setPosting(false)
  await series.poll()
  assert(series.state.checkingButton)
  assert.equal(f.stops(), 0)
  await series.poll()
  await series.poll()
  assert.equal(probes, 2)
  assert.equal(f.stops(), 1)
  assert.equal(f.holds.length, 1)
  assert.equal(series.configuredSide('black'), 'black')
  assert(series.state.triggered && series.state.awaiting && control.armed.value)
  series.nextBoard()
  await nextTick()
  assert.equal(series.state.completed, 1)
  assert(series.state.armed && control.armed.value && !series.state.triggered)
  assert.equal(f.calls.filter((c) => c.op === 'seriesArm').length, 1)
  assert.equal(f.calls.filter((c) => c.op === 'seriesNext').length, 1)
})
test('短时断流或第二张图未匹配都能恢复检测，用户指定的保守模式仍有效', async (t) => {
  let count = 0
  const f = fixture(t, {
    plan: { policy: 3, trigger: 'result' },
    check: async () => ({
      state: ++count === 1 ? 'confirming' : 'waiting',
      button: 1,
    }),
  })
  const { series, ui } = f
  await series.toggle()
  await series.poll()
  assert.equal(count, 0)
  ui.phase = 'covered'
  await series.poll()
  assert(series.state.checkingButton)
  ui.phase = 'locked'
  await series.poll()
  assert.equal(count, 2)
  assert(!series.state.checkingButton)
  ui.phase = 'lost'
  f.gameResult.value = '和棋'
  await nextTick()
  await series.poll()
  assert.equal(count, 2)
  ui.phase = 'locked'
  await series.poll()
  assert.equal(count, 3)
  assert(series.state.armed && !series.state.triggered)
})
test('收到急停后，晚到的续盘回调不能冻结走棋或重启开关', async (t) => {
  let resolve
  const f = fixture(t, { check: () => new Promise((ok) => (resolve = ok)) })
  await f.series.toggle()
  const request = f.series.poll()
  window.onSeriesOff('已紧急停止')
  resolve({ state: 'clicked', button: 1, done: true })
  await request
  assert.equal(f.stops(), 0)
  assert.equal(f.holds.length, 0)
  assert(!f.series.state.armed && !f.series.state.triggered)
})

for (const route of ['window', 'mouse', 'ax', 'adb']) {
  test('续盘按授权路径投递 · ' + route, async (t) => {
    const f = fixture(t)
    f.ui.route = route
    await nextTick()
    f.series.state.phoneRounds = false
    await f.series.toggle()
    const request = f.calls.find((a) => a.op === 'seriesArm')
    assert(request)
    assert.equal(request.params.method, route === 'mouse' ? 'mouse' : 'window')
    assert(f.series.state.armed)
  })
}

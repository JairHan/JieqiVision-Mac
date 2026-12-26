import test from 'node:test'
import assert from 'node:assert/strict'
import { computed, createRenderer, nextTick, ref, shallowRef } from 'vue'
import { useWindowPlay } from '../src/useWindowPlay.js'
import { decode } from '../src/vision.js'
import {
  advance,
  moves,
  readFen,
  toFen,
  pack,
  hasMove,
} from '../src/studio/position.js'
import { paths } from '../src/studio/continuity.js'

// 保留三连卒与黑马同列的练习局面。只生成交点数据，不读屏，不联机，也不投递系统事件。
const start = readFen(
  '3k4C/2P1a4/3n1a1RN/7r1/7n1/7p1/7p1/7pC/1crp1p3/4K4 w - - 0 1',
  'xiangqi',
)
function picture(p) {
  const layout = p.cells.map((c) => [
    '.?KABNRCPkabnrcp'.indexOf(c),
    0.995,
    0,
    0.001,
  ])
  const grid = [60, 60, 800, 900]
  const points = layout.map((_, i) => [
    60 + (i % 9) * 100,
    60 + Math.floor(i / 9) * 100,
  ])
  const woodCheck = Array(90).fill(null)
  // 模拟实际高分错读。马被吃掉后棋子总数不再超限，三项独立证据仍指向黑卒。
  layout[52] = [12, 0.93, 13, 0.008]
  woodCheck[52] = [14, 933, 453, 58, 0, 26, false, 71]
  const glyphCheck = [[11, 0.973, 760, 560, 98, 100, 3, 0.998]]
  return {
    layout,
    points,
    grid,
    source: [0, 0, 920, 1020],
    woodCheck,
    glyphCheck,
  }
}
function fixture(t, override = {}) {
  let pos = start
  const calls = [],
    sent = [],
    log = []
  const state = shallowRef(decode(picture(pos))),
    turn = ref('red'),
    best = ref(''),
    base = ref(toFen(pos))
  const trusted = ref(true)
  const engine = {
    bestMove: best,
    analysisBaseFen: base,
    isEngineLoaded: ref(true),
    isThinking: ref(false),
    isPondering: ref(false),
    isStopping: ref(false),
  }
  const game = {
    sideToMove: turn,
    validationStatus: ref('正常'),
    generateFen: () => toFen(pos),
    getAllLegalMovesForCurrentPosition: () => moves(pos),
  }
  let play
  const original = globalThis.window
  globalThis.window = {}
  // 真实 Vue 生命周期和侦听队列，使用内存渲染器隔离 WebKit 与原生输入。
  const renderer = createRenderer({
    insert() {},
    remove() {},
    createComment: () => ({}),
    parentNode: () => null,
    nextSibling: () => null,
  })
  const app = renderer.createApp({
    setup() {
      play = useWindowPlay({
        native: async (cmd, arg) => {
          calls.push(cmd)
          if (override[cmd]) return override[cmd](arg)
          if (cmd === 'arm') return 'game'
          if (cmd === 'holdMove') return true
          if (cmd === 'resumeMove') return { ready: true }
          if (cmd === 'disarm') return true
          if (cmd === 'recheck')
            return { ticket: 'checked', frame: picture(pos) }
          if (cmd === 'play') {
            assert.equal(arg.ticket, 'checked')
            assert.equal(arg.fen, toFen(pos))
            assert.equal(arg.key, 'game')
            assert.deepEqual(arg.grid, [60, 60, 100, 100])
            sent.push(arg.move)
            return true
          }
          throw Error('未预期的原生操作')
        },
        game,
        engine,
        resilient: override.resilient ?? true,
        allowLanding: override.allowLanding,
        checkingButton: override.checkingButton,
        turn,
        state,
        mode: ref('live'),
        auto: ref(true),
        paused: ref(false),
        preview: ref(''),
        warn: computed(() => !trusted.value),
        stable: trusted,
        record: (e) => log.push(e),
        identity: override.identity,
        sameFrame: () => state.value.board === pack(pos.cells),
        analyse() {
          best.value = ''
        },
      })
      return () => null
    },
  })
  app.mount({})
  t.after(() => {
    app.unmount()
    if (original === undefined) delete globalThis.window
    else globalThis.window = original
  })
  async function suggest(move) {
    base.value = toFen(pos)
    best.value = move
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
  }
  async function follow(...line) {
    const after = line.reduce((p, m) => advance(p, m), pos)
    const view = decode(picture(after))
    const valid = paths(pos, view.cells, {
      expected: play.expectedMove() || '',
    })
    assert.equal(valid.length, 1)
    play.changed(valid[0], state.value, view)
    pos = after
    assert.equal(view.board, pack(pos.cells))
    turn.value = pos.turn
    state.value = view
    best.value = ''
    await nextTick()
    return pos
  }
  return {
    play,
    suggest,
    follow,
    calls,
    sent,
    log,
    trusted,
    state,
    best,
    engine,
  }
}
test('三步杀快回读，单帧跨过双方两步仍只发送三手红棋', async (t) => {
  const s = fixture(t)
  await s.play.toggle()
  await s.suggest('h7h9')
  await s.follow('h7h9', 'd7e9')
  await s.suggest('h9e9')
  await s.follow('h9e9', 'd9e9')
  await s.suggest('i7h9')
  const p = await s.follow('i7h9')
  assert(!hasMove(p))
  assert.deepEqual(s.sent, ['h7h9', 'h9e9', 'i7h9'])
  assert.equal(s.log.filter((v) => v.startsWith('已回读')).length, 3)
})
test('逐步回读黑方应手前禁止再发，旧的推荐不能重发', async (t) => {
  const s = fixture(t)
  await s.play.toggle()
  await s.suggest('h7h9')
  s.best.value = ''
  await nextTick()
  await s.suggest('h7h9')
  await s.follow('h7h9')
  await s.suggest('d7e9')
  await s.follow('d7e9')
  await s.suggest('h9e9')
  assert.deepEqual(s.sent, ['h7h9', 'h9e9'])
})
test('系统拒绝控制时开关必须复位且记录具体错误', async (t) => {
  const s = fixture(t, {
    arm: () => {
      throw Error('辅助功能授权尚未生效')
    },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert(!s.play.arming.value && !s.play.armed.value)
  assert(s.play.needsPermission.value)
  assert.equal(s.log[0], '辅助功能授权尚未生效')
  assert.deepEqual(s.sent, [])
})
test('只允许在首次点击前重取瞬时动画帧', async (t) => {
  let tries = 0
  const s = fixture(t, {
    recheck: () =>
      ++tries === 1
        ? { retry: true }
        : { ticket: 'checked', frame: picture(start) },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(tries, 2)
  assert.deepEqual(s.sent, ['h7h9'])
})
test('复核中紧急停止，不接受迟到的点击凭据', async (t) => {
  let settle
  const s = fixture(t, {
    recheck: () =>
      new Promise((resolve) => {
        settle = resolve
      }),
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  globalThis.window.onMoveDisabled('已紧急停止')
  settle({ ticket: 'checked', frame: picture(start) })
  await new Promise((resolve) => setImmediate(resolve))
  assert(!s.play.armed.value)
  assert.deepEqual(s.sent, [])
})
test('投屏和引擎局面不符不发点击', async (t) => {
  const s = fixture(t, {
    recheck: () => ({
      ticket: 'checked',
      frame: picture(advance(start, 'h7h9')),
    }),
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert(s.play.armed.value)
  assert.deepEqual(s.sent, [])
})
test('字形证据与木纹不一致不能替换库存正常的棋子', () => {
  const p = ['h7h9', 'd7e9', 'h9e9', 'd9e9'].reduce(
    (p, m) => advance(p, m),
    start,
  )
  const f = picture(p)
  assert.equal(decode(f).cells[52], 'p')
  f.glyphCheck[0][7] = 0.82
  assert.throws(() => decode(f), /字形冲突/)
  f.glyphCheck[0][6] = 2
  assert.equal(decode(f).cells[52], 'n')
})

test('原窗口黑方在下时执黑，红方先走不点击，方向切换会撤销已授权的操作', async (t) => {
  const s = fixture(t)
  const original = picture(start)
  const reversed = {
    ...original,
    layout: [...original.layout].reverse(),
    woodCheck: [...original.woodCheck].reverse(),
    glyphCheck: [[11, 0.97, 160, 460, 98, 100, 3, 0.999]],
  }
  s.state.value = decode(reversed)
  await nextTick()
  assert.equal(s.play.side.value, 'black')
  assert.equal(s.state.value.board, pack(start.cells))
  await s.play.toggle()
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, [])
  assert(s.play.armed.value)
  s.state.value = decode(original)
  await nextTick()
  assert.equal(s.play.side.value, 'red')
  assert(!s.play.armed.value)
})

const settleRound = () => new Promise((resolve) => setTimeout(resolve, 465))

test('跨局等待不关闭开关，确认后只执行一次新分析', async (t) => {
  const s = fixture(t)
  await s.play.toggle()
  s.play.hold('本局已结束', true)
  await s.suggest('h7h9')
  assert(s.play.armed.value && s.play.held.value)
  assert.deepEqual(s.sent, [])
  s.trusted.value = false
  s.play.beginRound(true)
  await settleRound()
  assert(s.play.armed.value && s.play.held.value)
  assert(!s.calls.includes('resumeMove'))
  s.trusted.value = true
  await settleRound()
  assert(s.play.armed.value && !s.play.held.value)
  assert.equal(s.calls.filter((x) => x === 'arm').length, 1)
  assert.equal(s.calls.filter((x) => x === 'resumeMove').length, 1)
  assert(!s.calls.includes('disarm'))
  assert.deepEqual(s.sent, [])
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
})

test('同窗口确认换局并换边时将走棋身份重新绑定给下方', async (t) => {
  let bound
  const s = fixture(t, {
    resumeMove: (args) => {
      bound = args
      return { ready: true }
    },
  })
  await s.play.toggle()
  s.play.hold('结算中', true)
  s.play.beginRound()
  s.state.value = { ...s.state.value, flipped: true }
  await settleRound()
  assert(s.play.armed.value && !s.play.held.value)
  assert.equal(bound.side, 'black')
  assert(bound.newGame)
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, [])
})

test('在等新局时手动关闭或紧急停止后不能被异步回调重新打开', async (t) => {
  let unlock
  const s = fixture(t, {
    resumeMove: () =>
      new Promise((resolve) => {
        unlock = resolve
      }),
  })
  await s.play.toggle()
  s.play.beginRound()
  await settleRound()
  assert.equal(typeof unlock, 'function')
  globalThis.window.onMoveDisabled('已紧急停止')
  unlock({ ready: true })
  await nextTick()
  assert(!s.play.armed.value)
  await s.play.toggle()
  s.play.hold('等待下一局', true)
  await s.play.toggle()
  s.play.beginRound()
  await settleRound()
  assert(!s.play.armed.value && !s.play.held.value)
  assert.equal(s.calls.filter((x) => x === 'resumeMove').length, 1)
})

test('慢回读时保留上一手，不因暂时遮挡撤销或重新投递', async (t) => {
  const s = fixture(t)
  await s.play.toggle()
  await s.suggest('h7h9')
  s.play.hold('画面暂时不清')
  assert(s.play.armed.value)
  assert.equal(s.play.expectedMove(), 'h7h9')
  await s.follow('h7h9', 'd7e9')
  await s.suggest('h9e9')
  assert.deepEqual(s.sent, ['h7h9', 'h9e9'])
})

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
test('短时失焦、连续缺帧和选子前凭据失效后自动复核，只发送一次', async (t) => {
  let attempts = 0,
    released = 0
  const s = fixture(t, {
    recheck: () => {
      attempts++
      if (attempts === 1)
        return { retry: true, waiting: true, reason: '等待前台' }
      if (attempts <= 3) return { retry: true }
      return { ticket: 'checked', frame: picture(start) }
    },
    play: () => (++released === 1 ? { defer: '等待遮挡消失' } : true),
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  for (let i = 0; i < 70 && released < 2; i++) await pause(50)
  assert.equal(attempts, 5)
  assert.equal(released, 2)
  assert(s.play.armed.value)
  assert.equal(s.play.expectedMove(), 'h7h9')
  s.play.recover()
  await nextTick()
  assert.equal(released, 2)
  assert(!s.calls.includes('disarm'))
})
test('复核短暂读成别的棋盘后，用新帧恢复，旧票据不能复用', async (t) => {
  let i = 0
  const s = fixture(t, {
    recheck: () =>
      i++
        ? { ticket: 'checked', frame: picture(start) }
        : { ticket: 'stale', frame: picture(advance(start, 'h7h9')) },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, [])
  await settleRound()
  assert.deepEqual(s.sent, ['h7h9'])
  assert(s.play.armed.value)
})
test('正在选子到抬起期间不允许续盘，只有明确没点到的请求能重试', async (t) => {
  let finish
  const s = fixture(t, {
    play: () =>
      new Promise((ok) => {
        finish = ok
      }),
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert(s.play.posting())
  finish({ partial: '未确认第二个点' })
  await nextTick()
  await settleRound()
  assert(!s.play.posting())
  s.play.recover()
  assert.equal(s.calls.filter((c) => c === 'play').length, 1)
  assert.equal(s.play.expectedMove(), 'h7h9')
  assert(s.play.armed.value)
})
test('重连后重新绑定原窗口，旧的最佳着法失效，不需要重复授权', async (t) => {
  const s = fixture(t)
  await s.play.toggle()
  s.engine.isEngineLoaded.value = false
  await nextTick()
  assert(s.play.held.value && s.play.armed.value)
  await s.suggest('h7h9')
  s.engine.isEngineLoaded.value = true
  await settleRound()
  assert(!s.play.held.value && s.play.armed.value)
  assert.equal(s.calls.filter((c) => c === 'arm').length, 1)
  assert.equal(s.calls.filter((c) => c === 'resumeMove').length, 1)
  assert.deepEqual(s.sent, [])
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
})
test('等待自动复核时关掉开关，迟来的计时器不能落子', async (t) => {
  const s = fixture(t, { recheck: () => ({ retry: true, waiting: true }) })
  await s.play.toggle()
  await s.suggest('h7h9')
  await s.play.toggle()
  await settleRound()
  assert.equal(s.calls.filter((c) => c === 'recheck').length, 1)
  assert(!s.play.armed.value)
  assert.deepEqual(s.sent, [])
})
test('自动续盘复核按钮时不能发出着法，排除误报后仍可自动走', async (t) => {
  let checking = true
  const s = fixture(t, { checkingButton: () => checking })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, [])
  checking = false
  s.play.recover()
  await pause(20)
  assert.deepEqual(s.sent, ['h7h9'])
})
test('经典协议在独立帧与原局面不符时仍取消操作', async (t) => {
  const s = fixture(t, {
    resilient: false,
    recheck: () => ({
      ticket: 'stale',
      frame: picture(advance(start, 'h7h9')),
    }),
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert(!s.play.armed.value)
  assert.deepEqual(s.sent, [])
})

test('已确认棋盘时可以在引擎加载期间开启，握手成功前不能点击', async (t) => {
  const s = fixture(t)
  s.engine.isEngineLoaded.value = false
  await nextTick()
  await s.play.toggle()
  assert(s.play.armed.value && s.play.held.value)
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, [])
  s.engine.isEngineLoaded.value = true
  await settleRound()
  assert(!s.play.held.value)
  assert.deepEqual(s.sent, [])
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
})

test('T41 等回读时快速关开自动走棋，保留本手的发送锁', async (t) => {
  let index = 0
  const s = fixture(t, { identity: () => index })
  await s.play.toggle()
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
  await s.play.toggle()
  await s.play.toggle()
  await s.suggest('h7h9')
  assert.equal(s.play.expectedMove(), 'h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
  await s.follow('h7h9', 'd7e9')
  index = 2
  await s.suggest('h9e9')
  assert.deepEqual(s.sent, ['h7h9', 'h9e9'])
})

// 用可控时钟覆盖长时间无变化、迟到应手和断流。每次先清空 Vue 与微任务队列，
// 避免把尚在等待原生异步响应的复核当作已经完成。
function playClock(t) {
  let now = 0
  const pending = []
  t.mock.method(performance, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    const timer = { at: now + ms, fn, args, active: true }
    pending.push(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearTimeout', (timer) => {
    if (timer && typeof timer === 'object') timer.active = false
  })
  const settle = async () => {
    await nextTick()
    await new Promise((resolve) => setImmediate(resolve))
  }
  return async (ms) => {
    const stop = now + ms
    await settle()
    for (let i = 0; i < 1000; i++) {
      const first = pending
        .filter((v) => v.active && v.at <= stop)
        .sort((a, b) => a.at - b.at)[0]
      if (!first) {
        now = stop
        await settle()
        return
      }
      first.active = false
      now = first.at
      first.fn(...first.args)
      await settle()
    }
    assert.fail('计时器未能收敛')
  }
}

const taggedSource = { partial: '终点未发', hand: 'hand-1', phase: 'source' }

test('Mac 默认定向到原窗口，终点确定未发时需两张独立新帧，只补终点一次', async (t) => {
  const tick = playClock(t)
  let seq = 10
  const landings = []
  let armedWith
  const s = fixture(t, {
    arm(data) {
      armedWith = data
      return 'game'
    },
    identity: () => 'original:round:ply',
    play: () => taggedSource,
    reviewHand: () => ({
      selected: true,
      frame: picture(start),
      sequence: ++seq,
      permit: 'destination-only',
    }),
    landHand(data) {
      landings.push(data)
      return { landed: true }
    },
    closeHand: () => true,
    retry: () => true,
  })
  await s.play.toggle()
  assert.equal(armedWith.method, 'window')
  await s.suggest('h7h9')
  assert.equal(s.play.deliveryPhase.value, 'source')
  await tick(259)
  assert.equal(landings.length, 0)
  await tick(241)
  assert.equal(landings.length, 1)
  assert.deepEqual(landings[0], {
    key: 'game',
    fen: toFen(start),
    move: 'h7h9',
    hand: 'hand-1',
    sequence: 12,
    permit: 'destination-only',
    grid: [60, 60, 100, 100],
  })
  assert.equal(s.play.deliveryPhase.value, 'pair')
  await tick(60000)
  assert.equal(s.calls.filter((k) => k === 'play').length, 1)
  assert.equal(s.calls.filter((k) => k === 'landHand').length, 1)
  assert(s.play.armed.value)
  await s.follow('h7h9', 'd7e9')
  assert.equal(s.play.expectedMove(), '')
  assert.equal(s.play.deliveryPhase.value, 'idle')
  assert.equal(s.calls.filter((k) => k === 'closeHand').length, 1)
})

for (const reason of [
  '重复序号',
  '缺少选中态',
  '缓存画面',
  '错误棋局',
  '抬起别的棋子',
  '授权票据为空',
]) {
  test('落点复核拒绝' + reason + '，静态一分钟后不再自我确认', async (t) => {
    const tick = playClock(t)
    let n = 0
    const s = fixture(t, {
      play: () => taggedSource,
      reviewHand: () => {
        const frame = picture(
          reason === '错误棋局' ? advance(start, 'h7h9') : start,
        )
        if (reason === '缓存画面') frame.cached = true
        if (reason === '抬起别的棋子')
          frame.woodCheck[2] = [2, 860, 560, 56, 0, 0, true]
        return {
          frame,
          sequence: reason === '重复序号' ? 1 : ++n,
          selected: reason !== '缺少选中态',
          permit: reason === '授权票据为空' ? '' : 'token',
        }
      },
      retry: () => true,
    })
    await s.play.toggle()
    await s.suggest('h7h9')
    await tick(12000)
    const length = s.calls.length
    for (let i = 0; i < 60; i++) {
      s.play.wake('frame')
      s.play.recover()
      await tick(900)
    }
    assert.equal(s.calls.length, length)
    assert.equal(s.calls.filter((k) => k === 'play').length, 1)
    assert.equal(s.calls.filter((k) => k === 'reviewHand').length, 5)
    assert(!s.calls.includes('landHand'))
    assert(s.play.waitingForChange.value && s.play.armed.value)
    assert.equal(s.play.expectedForFollow(), '')
  })
}

for (const circumstance of ['急停', '换局', '真实回读', '开始续盘']) {
  test('补点前发生' + circumstance + '，迟到的选中凭据失效', async (t) => {
    const tick = playClock(t)
    let sequence = 0,
      resume
    const answer = () => ({
      selected: true,
      frame: picture(start),
      sequence: ++sequence,
      permit: 'good',
    })
    const s = fixture(t, {
      play: () => taggedSource,
      reviewHand: () =>
        sequence
          ? new Promise((r) => {
              resume = r
            })
          : answer(),
      retry: () => true,
      closeHand: () => true,
    })
    await s.play.toggle()
    await s.suggest('h7h9')
    await tick(510)
    assert.equal(typeof resume, 'function')
    if (circumstance === '急停') window.onMoveDisabled('已紧急停止')
    if (circumstance === '换局') s.play.beginRound()
    if (circumstance === '开始续盘') s.play.hold('下一局', true)
    if (circumstance === '真实回读') await s.follow('h7h9', 'd7e9')
    resume(answer())
    await tick(10000)
    assert(!s.calls.includes('landHand'))
    assert.equal(s.calls.filter((op) => op === 'play').length, 1)
    assert.equal(s.play.armed.value, circumstance !== '急停')
  })
}

test('两个点均已投递时最多四次新帧请求，迟来的合法连走能继续下一手', async (t) => {
  const tick = playClock(t)
  const s = fixture(t, {
    play: () => ({ phase: 'pair', hand: 'pair' }),
    retry: () => true,
    closeHand: () => true,
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  for (let i = 0; i < 67; i++) {
    await tick(900)
    s.play.recover()
    s.play.wake('frame')
  }
  assert.equal(s.calls.filter((k) => k === 'retry').length, 4)
  assert.equal(s.play.deliveryPhase.value, 'unconfirmed')
  assert.equal(s.calls.filter((k) => k === 'play').length, 1)
  assert(!s.calls.includes('reviewHand'))
  assert(!s.calls.includes('landHand'))
  assert.equal(s.play.expectedForFollow(), '')
  await s.follow('h7h9', 'd7e9')
  await s.suggest('h9e9')
  assert.equal(s.calls.filter((k) => k === 'play').length, 2)
  assert.equal(s.play.expectedMove(), 'h9e9')
  assert(!s.play.waitingForChange.value)
})

test('窗口失焦后复核有上限，只接受同一绑定的可用通知', async (t) => {
  const tick = playClock(t)
  let ready = false
  const s = fixture(t, {
    recheck: () =>
      ready
        ? { ticket: 'checked', frame: picture(start) }
        : { waiting: true, retry: true, block: 'window', reason: '等待窗口' },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  for (let i = 0; i < 67; i++) {
    s.play.recover()
    s.play.wake('frame')
    await tick(900)
  }
  assert.equal(s.calls.filter((k) => k === 'recheck').length, 4)
  assert(s.play.waitingForChange.value)
  ready = true
  window.onMoveReady({ key: 'stale' })
  await tick(900)
  assert.equal(s.sent.length, 0)
  window.onMoveReady({ key: 'game' })
  await tick(30)
  assert.deepEqual(s.sent, ['h7h9'])
  assert(!s.play.waitingForChange.value)
})

test('缺帧或持续无效证据时不会被同盘新序号无限唤醒', async (t) => {
  const tick = playClock(t)
  let ready = false
  const s = fixture(t, {
    recheck: () =>
      ready
        ? { ticket: 'checked', frame: picture(start) }
        : { retry: true, block: 'frame' },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  for (let i = 0; i < 67; i++) {
    await tick(900)
    s.play.wake('frame')
    s.play.recover()
  }
  assert.equal(s.calls.filter((k) => k === 'recheck').length, 10)
  assert(s.play.waitingForChange.value)
  assert.equal(s.sent.length, 0)
  ready = true
  s.play.wake('ready')
  await tick(30)
  assert.deepEqual(s.sent, ['h7h9'])
})

test('原窗口长时间未就绪时停止重复绑定，恢复通知后继续', async (t) => {
  const tick = playClock(t)
  let ready = false
  const s = fixture(t, {
    resumeMove: () => (ready ? { ready: true } : { waiting: true }),
  })
  await s.play.toggle()
  s.play.hold('等待恢复')
  for (let i = 0; i < 67; i++) {
    await tick(900)
    s.play.recover()
  }
  assert.equal(s.calls.filter((k) => k === 'resumeMove').length, 3)
  assert(s.play.held.value && s.play.armed.value)
  ready = true
  window.onMoveReady({ key: 'game' })
  await tick(500)
  assert(!s.play.held.value && s.play.armed.value)
  await s.suggest('h7h9')
  assert.deepEqual(s.sent, ['h7h9'])
})

test('长遮挡后有真实恢复通知才再查选中状态，晚补点后仍有独立回读期限', async (t) => {
  const tick = playClock(t)
  let blocked = true,
    seq = 0
  const s = fixture(t, {
    allowLanding: () => !blocked,
    play: () => taggedSource,
    retry: () => true,
    reviewHand: () => ({
      selected: true,
      sequence: ++seq,
      frame: picture(start),
      permit: 'same',
    }),
    landHand: () => ({ landed: true }),
    closeHand: () => true,
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  await tick(7300)
  assert(s.play.waitingForChange.value)
  assert.equal(s.play.landingChecks.value, 0)
  s.play.wake('frame')
  await tick(120)
  assert.equal(seq, 0)
  blocked = false
  s.play.wake('ready')
  await tick(500)
  assert.equal(s.play.landings.value, 1)
  assert(!s.play.waitingForChange.value)
  await tick(7600)
  assert(s.play.waitingForChange.value)
  assert.equal(s.play.landings.value, 1)
  assert.equal(s.play.landingChecks.value, 2)
  await s.follow('h7h9', 'd7e9')
  assert(!s.play.waitingForChange.value)
})

test('确认本手未走只允许用户主动触发，取消保持防重，确认后重新分析', async (t) => {
  const tick = playClock(t)
  let confirmCount = 0,
    confirmed = false
  const s = fixture(t, { identity: () => 1, retry: () => true })
  window.confirm = () => {
    confirmCount++
    return confirmed
  }
  await s.play.toggle()
  await s.suggest('h7h9')
  await tick(60000)
  assert.equal(confirmCount, 0)
  s.play.retryNow()
  assert.equal(confirmCount, 1)
  assert.equal(s.play.expectedMove(), 'h7h9')
  s.play.recover()
  assert.equal(s.sent.length, 1)
  confirmed = true
  s.play.retryNow()
  await tick(480)
  assert.equal(confirmCount, 2)
  assert(!s.play.expectedMove() && !s.play.held.value)
  assert.equal(s.sent.length, 1)
  await s.suggest('h7h9')
  assert.equal(s.sent.length, 2)
})

test('权限撤销后迟到的选中证据无法点击，也不会向鼠标方式降级', async (t) => {
  const tick = playClock(t)
  let method
  const s = fixture(t, {
    arm(a) {
      method = a.method
      return 'game'
    },
    play: () => taggedSource,
    retry: () => true,
    reviewHand: () => {
      throw Error('辅助功能授权已结束')
    },
  })
  await s.play.toggle()
  await s.suggest('h7h9')
  await tick(30000)
  assert.equal(method, 'window')
  assert(s.play.needsPermission.value && !s.play.armed.value)
  assert(!s.calls.includes('landHand'))
  assert.equal(s.calls.filter((k) => k === 'arm').length, 1)
})

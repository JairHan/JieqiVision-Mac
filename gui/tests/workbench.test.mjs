import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer, nextTick } from 'vue'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { initial, advance, toFen } from '../src/studio/position.js'
import {
  pairMatch,
  refereeMap,
  points,
  finishMatch,
  playMatch,
} from '../src/studio/match.js'
import { stateOf } from '../src/studio/notation.js'

// 在内存中装载同一份工作台逻辑，宿主仅实现受控协议应答。测试没有操作系统输入、采集或联网能力。
const code = buildSync({
  entryPoints: [
    fileURLToPath(new URL('../src/studio/useStudio.js', import.meta.url)),
  ],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  write: false,
}).outputFiles[0].text
const require = createRequire(import.meta.url)
const delay = (ms) => new Promise((ok) => setTimeout(ok, ms))
async function waitFor(predicate, timeout = 2600) {
  const end = performance.now() + timeout
  while (!predicate()) {
    if (performance.now() >= end) assert.fail('超时：' + String(predicate))
    await delay(10)
  }
}
function picture(p) {
  const source = [0, 0, 920, 1020],
    grid = [60, 60, 800, 900]
  return {
    layout: p.cells.map((c) => [
      '.?KABNRCPkabnrcp'.indexOf(c),
      0.997,
      0,
      0.001,
    ]),
    grid,
    source,
    points: p.cells.map((_, i) => [
      60 + (i % 9) * 100,
      60 + Math.floor(i / 9) * 100,
    ]),
  }
}
function setup(
  t,
  {
    reply = 'h9g7',
    hasPonder = true,
    auto = true,
    background = true,
    fastHit = true,
    handleInput = null,
  } = {},
) {
  const previous = {
    window: globalThis.window,
    storage: globalThis.localStorage,
  }
  const settings = {
    variant: 'xiangqi',
    pv: 1,
    ms: 260,
    threads: 1,
    auto,
    background,
    fastHit,
    autoCollectGames: false,
  }
  const saved = new Map([['jq2:prefs', JSON.stringify(settings)]])
  globalThis.localStorage = {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => saved.set(k, v),
  }
  let studio,
    seq = 0,
    p = initial('xiangqi'),
    fen = '',
    active = null,
    closed = false
  const requests = [],
    played = [],
    searches = [],
    checked = []
  function receive(packet) {
    if (!closed) window.onStudioEngine(packet)
  }
  function emit(m, text, task) {
    const packet = { id: m.session, text, task }
    setTimeout(() => receive(packet), 3)
  }
  async function native(a) {
    requests.push(a)
    if (handleInput) {
      const answer = handleInput(a, p)
      if (answer !== undefined) return answer
    }
    if (a.op === 'send') {
      if (a.text === 'uci') emit(a, 'uciok')
      if (a.text === 'isready') emit(a, 'readyok')
      if (a.text.startsWith('position fen ')) fen = a.text.slice(13)
      if (a.timing) {
        const role = a.timing.role
        const move =
          role === 'scout'
            ? reply
            : role === 'forecast'
              ? 'h0g2'
              : fen === toFen(initial('xiangqi'))
                ? 'h2e2'
                : fen.includes(' b ')
                  ? reply
                  : 'b0c2'
        active = {
          ...a.timing,
          fen,
          move,
          at: performance.now(),
          id: a.session,
        }
        searches.push(active)
        emit(
          a,
          'info depth 11 score cp 31 pv ' +
            move +
            (move === 'h2e2' && hasPonder ? ' ' + reply : ''),
          active.task,
        )
        if (role === 'scout') emit(a, 'bestmove ' + move, active.task)
      }
      if (a.text === 'stop' && active)
        emit(
          a,
          'bestmove ' +
            active.move +
            (active.move === 'h2e2' && hasPonder ? ' ponder ' + reply : ''),
          active.task,
        )
      return true
    }
    if (a.op === 'arm') return 'original'
    if (['resumeMove', 'promoteSearch', 'claimSearch'].includes(a.op))
      return { ready: true }
    if (a.op === 'recheck') {
      assert.equal(a.fen, toFen(p))
      assert.equal(a.key, 'original')
      const job = searches.find((r) => r.task === a.task)
      assert(job)
      checked.push({ elapsed: performance.now() - job.at, ...job })
      return { ticket: 'one', frame: picture(p) }
    }
    if (a.op === 'play') {
      played.push(a)
      return true
    }
    if (a.op === 'thermal') return 'normal'
    if (a.op === 'samples') return { enabled: false }
    return true
  }
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    confirm: () => true,
    webkit: { messageHandlers: { native: { postMessage: native } } },
  }
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(require, mod, mod.exports)
  const renderer = createRenderer({
    insert() {},
    remove() {},
    createComment: () => ({}),
    parentNode: () => null,
    nextSibling: () => null,
  })
  const host = renderer.createApp({
    setup() {
      studio = mod.exports.useStudio()
      return () => null
    },
  })
  host.mount({})
  const feed = (value = p, count = 2) => {
    p = value
    for (let i = 0; i < count; i++)
      window.onScanBoxes({ ...picture(p), sequence: ++seq, session: 90 })
  }
  t.after(() => {
    closed = true
    host.unmount()
    globalThis.window = previous.window
    globalThis.localStorage = previous.storage
  })
  async function connect() {
    assert.equal(requests.filter((a) => a.op === 'start').length, 0)
    window.onScanStatus({ state: 'live', label: '本地测试窗口', session: 90 })
    feed(p, 1)
    assert.equal(searches.length, 0)
    feed(p, 1)
    if (auto) await waitFor(() => studio.e.phase === 'thinking')
  }
  const push = (m) => feed(advance(p, m))
  return {
    studio,
    played,
    searches,
    requests,
    checked,
    connect,
    push,
    receive,
    feed,
    position: () => p,
  }
}
for (const [kind, actual, hasPonder, fastHit] of [
  ['猜中', 'h9g7', true, true],
  ['猜错', 'b9c7', true, true],
  ['主动寻找应手', 'h9g7', false, true],
  ['命中仍按步时', 'h9g7', true, false],
]) {
  test('工作台整链 · ' + kind + '，只有当前手正式终值可提交', async (t) => {
    const f = setup(t, { hasPonder, fastHit }),
      c = f.studio.link.control
    await f.connect()
    await c.toggle()
    await waitFor(() => f.searches.some((x) => x.role === 'move'))
    f.studio.s.tab = 'score'
    f.feed()
    await delay(90)
    assert.equal(f.checked.length, 0)
    assert.equal(f.played.length, 0)
    await waitFor(() => f.played.length === 1)
    assert(f.checked[0].elapsed >= 260)
    assert.equal(f.played[0].move, 'h2e2')
    f.push('h2e2')
    await waitFor(() => f.searches.some((x) => x.role === 'forecast'))
    const branch = f.searches.find((x) => x.role === 'forecast')
    assert.equal(f.studio.e.delivery, null)
    assert.equal(f.studio.s.doc.nodes.length, 2)
    assert.equal(f.studio.current.value.score, undefined)
    assert.equal(f.studio.pos.value.turn, 'black')
    assert.equal(
      f.searches.some((x) => x.role === 'scout'),
      !hasPonder,
    )
    f.push(actual)
    await nextTick()
    if (actual === 'b9c7' || !fastHit) {
      await waitFor(
        () => f.searches.filter((r) => r.role === 'move').length === 2,
      )
      f.receive({ id: branch.id, task: branch.task, text: 'bestmove h0g2' })
      await delay(60)
      assert.equal(f.played.length, 1)
    }
    await waitFor(() => f.played.length === 2)
    assert.equal(f.played[1].fen, toFen(f.position()))
    const direct = actual === 'h9g7' && fastHit
    assert.equal(f.played[1].move, direct ? 'h0g2' : 'b0c2')
    assert.equal(
      f.requests.filter((r) => r.op === 'promoteSearch').length,
      direct ? 1 : 0,
    )
    if (!direct) assert(f.checked[1].elapsed >= 260)
    f.feed()
    await delay(55)
    assert.equal(f.played.length, 2)
    assert(c.armed.value)
  })
}
test('工作台整链 · 猜着期间急停，迟到的同坐标预测没有操作权', async (t) => {
  const f = setup(t)
  await f.connect()
  await f.studio.link.control.toggle()
  await waitFor(() => f.played.length === 1)
  f.push('h2e2')
  await waitFor(() => f.searches.some((r) => r.role === 'forecast'))
  const old = f.searches.at(-1)
  f.studio.emergency()
  f.push('h9g7')
  f.receive({ id: old.id, task: old.task, text: 'bestmove h0g2' })
  await delay(380)
  assert.equal(f.played.length, 1)
  assert(!f.studio.link.control.armed.value)
  assert.equal(f.studio.e.delivery, null)
})
test('工作台整链 · 单步确认只执行用户确认的一手，回读后不会接管下一步', async (t) => {
  const f = setup(t)
  await f.connect()
  f.studio.forceNow()
  await waitFor(() => f.studio.e.best)
  await f.studio.link.submitOnce()
  await waitFor(() => f.played.length === 1)
  f.push('h2e2')
  f.push('h9g7')
  await delay(350)
  assert.equal(f.played.length, 1)
  assert(!f.studio.link.control.armed.value)
})
test('换色赛的固定暗底和积分重算不泄露到盘面或重复计分', () => {
  const p = initial('jieqi'),
    s = pairMatch(p, { a: 'jieqi', b: 'jqe', seed: 130, maxPly: 4 })
  assert.deepEqual(refereeMap(p, 130), refereeMap(p, 130))
  assert.notDeepEqual(refereeMap(p, 130), refereeMap(p, 129))
  for (const g of s.games) {
    assert.equal(stateOf(g.doc).cells[81], 'X')
    playMatch(s, g, 'h0g2')
  }
  assert.equal(s.games[0].doc.nodes[1].reveal, s.games[1].doc.nodes[1].reveal)
  assert.equal(s.games[0].red, s.games[1].black)
  finishMatch(s.games[0], '1-0', '手工裁定')
  finishMatch(s.games[1], '0-1', '手工裁定')
  assert.deepEqual(points(s), [2, 0])
  finishMatch(s.games[0], '1/2-1/2', '改判')
  assert.deepEqual(points(s), [1.5, 0.5])
})

test('工作台实钟 · 选子后短暂失联，恢复时只补终点，双步回读继续走下一手', async (t) => {
  let partial = true,
    seq = 0,
    landed = 0
  const f = setup(t, {
    handleInput(a, p) {
      if (a.op === 'play' && partial) {
        partial = false
        return { phase: 'source', partial: '窗口位置已变', hand: 'local' }
      }
      if (a.op === 'reviewHand') {
        return {
          selected: true,
          sequence: ++seq,
          permit: 'held',
          frame: picture(p),
        }
      }
      if (a.op === 'landHand') {
        assert.equal(a.move, 'h2e2')
        assert.equal(a.hand, 'local')
        landed++
        return { landed: true }
      }
    },
  })
  await f.connect()
  const link = f.studio.link
  assert.equal(link.ui.route, 'window')
  await link.control.toggle()
  await waitFor(() => !partial)
  window.onStreamLag(90)
  await delay(350)
  assert.equal(landed, 0)
  f.feed()
  await waitFor(() => landed === 1)
  assert.equal(link.control.deliveryPhase.value, 'pair')
  assert.equal(f.requests.find((a) => a.op === 'arm').method, 'window')
  const pair = advance(advance(f.position(), 'h2e2'), 'h9g7')
  f.feed(pair)
  await waitFor(() => f.played.length === 1)
  assert.equal(link.ui.bridged, 1)
  assert.equal(f.played[0].move, 'b0c2')
  assert.equal(landed, 1)
  assert.equal(
    f.requests.filter((a) => a.op === 'play' && a.move === 'h2e2').length,
    1,
  )
  assert(link.control.armed.value)
})

test('工作台实钟 · 完整报送且连续 51 帧原局面时停止主动取帧，新着到达自动恢复', async (t) => {
  const f = setup(t)
  await f.connect()
  const c = f.studio.link.control
  await c.toggle()
  await waitFor(() => f.played.length === 1)
  for (let n = 0; n < 51; n++) {
    f.feed(undefined, 1)
    await delay(135)
  }
  assert(c.armed.value && c.waitingForChange.value)
  assert.equal(c.expectedForFollow(), '')
  assert.equal(c.expectedMove(), 'h2e2')
  const retries = () => f.requests.filter((a) => a.op === 'retry').length
  assert(retries() <= 4)
  const calls = retries()
  await delay(970)
  assert.equal(retries(), calls)
  assert.equal(f.played.length, 1)
  f.feed(advance(advance(f.position(), 'h2e2'), 'h9g7'))
  await waitFor(() => f.played.length === 2)
  assert.equal(f.played[1].move, 'b0c2')
  assert(!c.waitingForChange.value)
  assert(c.armed.value)
})

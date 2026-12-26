import test from 'node:test'
import assert from 'node:assert/strict'
import { CaptureTray } from '../src/studio/captureTray.js'
import {
  initial,
  readFen,
  toFen,
  validate,
  moves,
  legal,
  parseMove,
  hidden,
  advance,
  drawPiece,
  pack,
  hasMove,
  inCheck,
  opp,
  estimatePool,
} from '../src/studio/position.js'
import { paths, Follower } from '../src/studio/continuity.js'
import {
  createEngine,
  parseInfo,
  labelScore,
  parseProgress,
} from '../src/studio/engine.js'
import {
  depthLimitMs,
  isOpponentTurn,
  ownSideFor,
  shouldSkipOpponentSearch,
} from '../src/studio/analysisPolicy.js'
import {
  analysisKey,
  makeAnalysisEntry,
  usableAnalysis,
} from '../src/studio/analysisLibrary.js'
import { lessons } from '../src/studio/lessons.js'
import {
  readText,
  readDocument,
  pgn,
  stateOf,
  promote,
  prune,
  documentFor,
  recordMoves,
  changeCapture,
  capturesAt,
  append,
} from '../src/studio/notation.js'
import {
  logicalThreads,
  normalizeEngineSettings,
  MAX_DEPTH,
  MAX_THREADS,
} from '../src/studio/hardware.js'

const normal = () => initial('xiangqi')
const view = (p, extra = {}) => ({
  board: pack(p.cells),
  cells: p.cells.slice(),
  start: pack(p.cells) === pack(initial(p.variant).cells),
  count: p.cells.filter((c) => c !== '.').length,
  flipped: false,
  uncertain: 0,
  unseen: estimatePool(p.cells),
  evidence: [],
  ...extra,
})
const can = (p, m) => legal(p, ...parseMove(m))
test('普通象棋开局前三层合法着法计数与标准引擎一致', () => {
  function perft(p, depth) {
    const list = moves(p)
    return depth === 1
      ? list.length
      : list.reduce((n, m) => n + perft(advance(p, m), depth - 1), 0)
  }
  assert.deepEqual(
    [1, 2, 3].map((d) => perft(normal(), d)),
    [44, 1920, 79666],
  )
})
test('士、相、暗子首步遵守各自棋规', () => {
  const fen = '4k4/9/9/9/9/2B6/9/3A5/9/3K5 w - - 0 1'
  for (const mode of ['xiangqi', 'jieqi']) {
    const p = readFen(fen, mode)
    assert.equal(can(p, 'c4e6'), mode === 'jieqi')
    assert.equal(can(p, 'd2c3'), mode === 'jieqi')
  }
  assert(!can(initial(), 'd0c1'))
  assert(can(initial(), 'd0e1'))
  assert(!can(normal(), 'b0d1'))
  assert(can(normal(), 'b2b9'))
  assert(!can(normal(), 'b2b7'))
  assert(!can(readFen('4k4/9/9/9/9/4R4/9/9/9/4K4 w - - 0 1'), 'e4d4'))
})
test('FEN 双格式、翻子扣池、暗吃未知与已知分开记账', () => {
  const p = initial()
  const a = advance(p, 'h2h9', 'N')
  assert.equal(a.pool.N, 1)
  assert.equal(a.pool.n, 2)
  const b = advance(p, 'h2h9', 'N', 'r')
  assert.equal(b.pool.r, 1)
  assert.equal(b.captured.r, 1)
  assert.equal(toFen(readFen(toFen(b))), toFen(b))
  assert.equal(
    toFen(readFen(pack(p.cells) + ' A2B2N2R2C2P5a2b2n2r2c2p5 w - - 0 1')),
    toFen(p),
  )
  assert.throws(() => advance(p, 'h2h9', 'r'))
  assert.throws(() => readFen('4k4/9/9/9 w'))
  assert.equal(validate(normal()), '')
})
test('同一落点上的吃与回吃仅改变三格，仍能恢复双方着法', () => {
  const p = readFen('4k4/9/9/9/9/3p5/3r5/9/3C5/3NK4 w - - 0 1', 'jieqi')
  // 在两个交点间设置炮架，同时避免将帅照面。
  p.cells[67] = 'P'
  p.cells[66] = 'P'
  const a = advance(p, 'd1d3'),
    b = advance(a, 'd4d3')
  assert.equal(b.cells.filter((c, i) => c !== p.cells[i]).length, 3)
  assert.deepEqual(
    paths(p, b.cells)[0].map((s) => s.uci),
    ['d1d3', 'd4d3'],
  )
})
test('从两手画面无法推断暗子身份时不捏造翻子，也不多扣暗池', () => {
  const p = readFen(
    'x1x1k1xxx/4c1B2/1xa4x1/2xn4x/6N2/R8/2Nn5/5P2P/3K5/1PXX1XX2 b - - 0 1',
    'jieqi',
  )
  const a = advance(p, 'a9a4', 'p')
  const b = advance(a, 'c3a4')
  const [route] = paths(p, b.cells)
  assert(route[0].unknown)
  assert.equal(route[0].after, null)
  assert.equal(route[1].after.pool.p, p.pool.p)
  const doc = documentFor(p)
  recordMoves(doc, route, 'link')
  assert.equal(doc.nodes.length, 2)
  assert.equal(doc.nodes[1].pair.uci, 'a9a4')
  assert.throws(() => pgn(doc))
})
test('漏掉中间帧的吃暗与回吃各记一次，双方视角只补记自己看得到的身份', () => {
  const p = initial()
  const a = advance(p, 'b2b9', 'C')
  const b = advance(a, 'a9b9', 'r')
  for (const flipped of [false, true]) {
    const f = new Follower()
    f.anchor(p, view(p, { flipped }), true, 0)
    f.observe(view(b, { flipped }), { time: 100, sequence: 1 })
    const result = f.observe(view(b, { flipped }), { time: 200, sequence: 2 })
    assert.equal(result.kind, 'move')
    assert.equal(result.steps.length, 2)
    const doc = documentFor(p)
    const tray = new CaptureTray()
    const counts = Array(16).fill(0)
    tray.observe(doc, 0, 'start', p.cells, flipped, counts)
    recordMoves(doc, result.steps, 'link')
    assert.deepEqual(
      capturesAt(doc, 1).map((s) => s.taken),
      ['x', 'X'],
    )
    tray.observe(doc, 0, 'move', b.cells, flipped, counts)
    const next = counts.slice()
    next[flipped ? 5 : 10] = 1
    tray.observe(doc, 1, 'same', b.cells, flipped, next)
    assert.equal(
      tray.observe(doc, 1, 'same', b.cells, flipped, next),
      flipped ? 'C' : 'b',
    )
    const saved = readDocument(JSON.parse(JSON.stringify(doc)))
    assert.deepEqual(
      capturesAt(saved, 1).map((s) => s.capture || s.taken),
      flipped ? ['x', 'C'] : ['b', 'X'],
    )
    const after = stateOf(saved)
    assert.equal(after.pool.C, flipped ? 1 : 2)
    assert.equal(after.pool.b, flipped ? 2 : 1)
    assert.equal(after.captured.b || 0, flipped ? 0 : 1)
    assert.equal(after.captured.C || 0, 0)
    assert.equal(validate(after), '')
  }
})
test('双方连续吃子，迟到的吃子栏分批回填，不覆盖上一手', () => {
  let p = initial()
  const doc = documentFor(p),
    tray = new CaptureTray(),
    counts = Array(16).fill(0)
  tray.observe(doc, 0, 'start', p.cells, false, counts)
  for (const [uci, reveal] of [
    ['b2b9', 'C'],
    ['i9i8', 'p'],
    ['h2h9', 'N'],
  ]) {
    const next = advance(p, uci, reveal)
    const before = doc.cursor
    recordMoves(doc, paths(p, next.cells)[0], 'link')
    tray.observe(doc, before, 'move', next.cells, false, counts)
    p = next
  }
  for (const index of [12, 10]) {
    const next = counts.slice()
    next[index]++
    tray.observe(doc, doc.cursor, 'same', p.cells, false, next)
    tray.observe(doc, doc.cursor, 'same', p.cells, false, next)
    counts[index]++
  }
  assert.equal(doc.nodes[1].capture, 'r')
  assert.equal(doc.nodes[3].capture, 'b')
  assert.deepEqual(stateOf(doc).captured, { r: 1, b: 1 })
})
test('一帧翻子随即被回吃，吃子栏延迟至下一回合仍可补记', () => {
  const p = initial(),
    a = advance(p, 'b2b9', 'C'),
    b = advance(a, 'a9b9', 'r')
  const c = advance(b, 'a3a4', 'P')
  const doc = documentFor(p),
    f = new Follower(),
    tray = new CaptureTray()
  const counts = Array(16).fill(0)
  tray.observe(doc, 0, 'start', p.cells, false, counts)
  f.anchor(p, view(p), true, 0)
  f.observe(view(a), { time: 20, sequence: 1 })
  f.observe(view(b), { time: 90, sequence: 2 })
  const fast = f.observe(view(b), { time: 190, sequence: 3 })
  assert.equal(fast.kind, 'move')
  recordMoves(doc, fast.steps, 'link')
  assert.equal(doc.nodes[2].taken, 'C')
  tray.observe(doc, 0, 'move', b.cells, false, counts)
  recordMoves(doc, paths(b, c.cells)[0], 'link')
  const next = counts.slice()
  next[14]++
  tray.preview(next)
  assert.equal(tray.observe(doc, 2, 'move', c.cells, false, next), 'p')
  assert.equal(doc.nodes[1].capture, 'p')
  assert.equal(stateOf(doc).pool.p, 4)
  assert.equal(stateOf(doc).pool.P, 4)
  assert.equal(stateOf(doc).captured.p, 1)
})
test('断流接回按净减少数保留吃子，不伪造走法', () => {
  const p = initial()
  const b = advance(advance(p, 'b2b9', 'C'), 'a9b9', 'r')
  const doc = documentFor(p)
  append(doc, { source: 'gap', fen: toFen(b) })
  assert.deepEqual(
    capturesAt(doc, 1).map((s) => s.taken),
    ['X', 'x'],
  )
  assert.equal(doc.nodes[1].move, undefined)
})
test('确认被吃暗子身份后同步更新暗池、吃子记录和后续局面', () => {
  let p = initial('jieqi')
  p = advance(p, 'h2e2', 'R')
  p = advance(p, 'a9a8', 'r')
  const move = 'b2b9',
    [from, to] = parseMove(move)
  const unknown = advance(p, move, 'N', '')
  const known = advance(p, move, 'N', 'r')
  assert.equal(unknown.captured.r || 0, 0)
  assert.equal(known.captured.r, 1)
  assert.equal(unknown.pool.r - known.pool.r, 1)

  const doc = documentFor(p)
  recordMoves(
    doc,
    [
      {
        uci: move,
        reveal: 'N',
        capture: '',
        taken: p.cells[to],
        after: unknown,
      },
    ],
    'manual',
  )
  const next = moves(unknown).find(
    (m) => !hidden(unknown.cells[parseMove(m)[0]]),
  )
  const nextAfter = advance(unknown, next)
  const nextAfterKnown = advance(known, next)
  recordMoves(
    doc,
    [
      {
        uci: next,
        reveal: '',
        capture: '',
        taken: unknown.cells[parseMove(next)[1]],
        after: nextAfter,
      },
    ],
    'manual',
  )
  assert.equal(doc.nodes[1].capture, '')
  assert.equal(doc.nodes[2].fen, toFen(nextAfter))

  const fixed = changeCapture(doc, 1, 'r')
  assert.equal(fixed.nodes[1].capture, 'r')
  assert.equal(fixed.nodes[1].fen, toFen(known))
  assert.equal(fixed.nodes[2].fen, toFen(nextAfterKnown))
  assert.equal(stateOf(fixed, 2).captured.r, 1)
  // 原文档不被意外修改；错误阵营的身份和来自空池的身份会被拒绝。
  assert.equal(doc.nodes[1].capture, '')
  assert.equal(doc.nodes[2].fen, toFen(nextAfter))
  assert.throws(() => changeCapture(doc, 1, 'R'), /暗子池/)
  assert.throws(() => changeCapture(doc, 1, 'k'), /暗子池/)
  const reset = changeCapture(fixed, 1, '')
  assert.equal(reset.nodes[1].capture, '')
  assert.equal(reset.nodes[1].fen, toFen(unknown))
  assert.equal(reset.nodes[2].fen, toFen(nextAfter))
})
test('下方吃子栏延迟更新，两帧确认暗吃，仅扣一次；对方吃我方暗子保持未知', () => {
  for (const flipped of [false, true]) {
    const tray = new CaptureTray()
    const p = initial('jieqi')
    const doc = documentFor(p)
    const empty = Array(16).fill(0)
    tray.observe(doc, 0, 'start', p.cells, flipped, empty)
    const after = advance(p, 'b2b9', 'C')
    recordMoves(doc, [{ uci: 'b2b9', reveal: 'C', taken: 'x', after }], 'link')
    const observe = (counts, kind = 'same') =>
      tray.observe(doc, 0, kind, after.cells, flipped, counts)
    observe(empty, 'move')
    const counts = [...empty]
    counts[12] = 1
    observe(counts)
    assert.equal(doc.nodes[1].capture, '')
    observe(counts)
    observe(counts)
    assert.equal(doc.nodes[1].capture, flipped ? '' : 'r')
    assert.equal(stateOf(doc).pool.r, flipped ? 2 : 1)
  }
})
test('黑方在下时识别红暗子，换局后不回填旧记录', () => {
  const tray = new CaptureTray()
  const p = { ...initial('jieqi'), turn: 'black' }
  const doc = documentFor(p)
  const counts = Array(16).fill(0)
  tray.observe(doc, 0, 'start', p.cells, true, counts)
  const after = advance(p, 'b7b0', 'c')
  recordMoves(doc, [{ uci: 'b7b0', reveal: 'c', taken: 'X', after }], 'link')
  const next = [...counts]
  next[6] = 1
  tray.observe(doc, 0, 'move', after.cells, true, next)
  assert.equal(tray.observe(doc, 1, 'same', after.cells, true, next), 'P')
  assert.equal(stateOf(doc).pool.P, 4)
  tray.observe(doc, 1, 'start', p.cells, true, counts)
  assert.equal(tray.observe(doc, 1, 'same', after.cells, true, next), undefined)
})
test('已知轮次的快速双方着法、未知轮次歧义、投屏回执匹配', () => {
  const p = initial(),
    a = advance(p, 'h2h6', 'B'),
    b = advance(a, 'i6i5', 'p')
  assert.deepEqual(
    paths(p, b.cells)[0].map((t) => t.uci + t.reveal),
    ['h2h6B', 'i6i5p'],
  )
  assert.equal(paths(p, b.cells, { unknownTurn: true }).length, 2)
  assert.equal(paths(p, b.cells, { expected: 'b2b6' }).length, 0)
  assert.equal(paths(p, b.cells, { expected: 'h2h6' }).length, 1)
  assert.equal(paths(p, view(a).cells)[0][0].after.pool.B, 1)
})
test('连线忽略单帧漏子与缓存重复，随后自动接回', () => {
  const f = new Follower(),
    p = normal(),
    a = advance(p, 'h2e2'),
    b = advance(a, 'h9g7')
  f.anchor(p, view(p), true, 10)
  const missing = view(p)
  missing.cells[64] = '.'
  missing.board = pack(missing.cells)
  assert.equal(f.observe(missing, { time: 20, sequence: 1 }).kind, 'wait')
  assert.equal(f.observe(missing, { time: 6000, sequence: 2 }).kind, 'wait')
  assert.equal(f.observe(view(p), { time: 6100, sequence: 3 }).kind, 'same')
  for (let t = 6200; t < 7800; t += 220)
    assert.equal(
      f.observe(view(b, { uncertain: 1 }), { time: t, sequence: 4 }).kind,
      'wait',
    )
  assert.equal(f.observe(view(b), { time: 8000, sequence: 6 }).kind, 'move')
  assert.equal(toFen(f.current.p), toFen(b))
})
test('中间只有选中高亮，随后的清晰帧可验证多步连续路径', () => {
  const f = new Follower(),
    p = normal(),
    a = advance(p, 'h2e2'),
    b = advance(a, 'h9g7'),
    c = advance(b, 'h0g2')
  f.anchor(p, view(p), true, 0)
  assert.equal(
    f.observe(view(a, { lifted: true, uncertain: 1 }), { time: 10 }).kind,
    'wait',
  )
  f.observe(view(c), { time: 80 })
  const x = f.observe(view(c), { time: 240 })
  assert.deepEqual(
    x.steps.map((s) => s.uci),
    ['h2e2', 'h9g7', 'h0g2'],
  )
  assert.equal(x.kind, 'move')
})
test('长距离车滑动只校正同向落点', () => {
  const p = normal(),
    f = new Follower()
  f.anchor(p, view(p))
  const mid = view(advance(p, 'a0a1')),
    end = view(advance(p, 'a0a2'))
  f.observe(mid, { time: 100 })
  f.observe(mid, { time: 220 })
  f.observe(end, { time: 280 })
  assert.equal(f.observe(end, { time: 490 }).kind, 'finishSlide')
  assert.equal(f.current.p.turn, 'black')
})
test('普通棋谱主线、变着、批注在 JSON 与三种 PGN 中往返', () => {
  const d = readText('1. C2.5 H8+7 2. H2+3 (2. H8+7! {另一马}) R9=8')
  const last = toFen(stateOf(d))
  for (const format of ['ICCS', 'WXF', 'Chinese']) {
    const copy = readText(pgn(d, format))
    assert.equal(toFen(stateOf(copy)), last)
    assert.equal(copy.nodes.length, d.nodes.length)
    assert.equal(copy.nodes[4].comment, '另一马')
  }
  promote(d, 4)
  const copy = readDocument(JSON.parse(JSON.stringify(d)))
  assert.equal(copy.nodes[2].children[0], 4)
  prune(copy, 3)
  assert.equal(copy.nodes.length, 4)
  assert.equal(copy.cursor, 2)
})
test('揭棋棋谱保留翻子和吃暗信息', () => {
  const d = readText('1. h2-h9Nr', 'jieqi')
  assert.equal(toFen(stateOf(readText(pgn(d)))), toFen(stateOf(d)))
  assert.throws(() => readText('1. h2-h9', 'jieqi'))
})
test('全部内置练习只存在一个一步将死解', () => {
  for (const [type, list] of Object.entries(lessons))
    for (const [board, answer] of list) {
      const p = readFen(board + ' w - - 0 1', type)
      assert.equal(validate(p), '')
      const wins = moves(p).filter((m) => {
        const q = advance(p, m)
        return inCheck(q) && !hasMove(q)
      })
      assert.deepEqual(wins, [answer])
    }
})
test('评分以红方为存储基准，以我方为显示视角，轮到对方不倒转', () => {
  const black = parseInfo('info depth 7 score cp 54 pv b2e2', 'black')
  assert.equal(black.cp, -54)
  assert.equal(labelScore(black.cp, false, 'black'), '+54')
  assert.equal(labelScore(black.cp, false, 'red'), '-54')
  assert.equal(labelScore(0, false, 'black'), '0')
  assert.equal(labelScore(null, false, 'red'), '待分析')
  const saved = parseInfo('info depth 7 score mate -3 pv b2e2', 'black')
  assert.equal(labelScore(saved.cp, saved.mate, 'red'), '3步杀')
  assert.equal(labelScore(saved.cp, saved.mate, 'black'), '对方3步杀')
  for (const us of ['black', 'red']) {
    const win = parseInfo('info score mate 1 pv b2e2', us)
    const loss = parseInfo('info score mate -1 pv b2e2', us)
    assert.equal(labelScore(win.cp, true, us), '绝杀')
    assert.equal(labelScore(loss.cp, true, us), '对方绝杀')
    assert.equal(
      labelScore(parseInfo('info score mate 0 pv b2e2', us).cp, true, us),
      '我方被将死',
    )
  }
})
test('引擎查询被新查询取代，停算回执与过期进程不能写回', async () => {
  const log = []
  const engine = createEngine(
    async (op, msg) => {
      log.push({ op, ...msg })
    },
    { threads: 2, hash: 64 },
  )
  const frame = (id, text) => engine.receive({ id, text })
  const boot = (id) => {
    frame(id, 'uciok')
    frame(id, 'readyok')
  }
  try {
    const first = engine.search(normal(), { ms: 500 })
    const sid = log[0].session
    boot(sid)
    const second = engine.search(advance(normal(), 'h2e2'))
    assert.equal(await first, null)
    assert.equal(log.filter((d) => d.text?.startsWith('go')).length, 1)
    frame(sid, 'bestmove h2e2')
    assert.equal(log.filter((d) => d.text?.startsWith('go')).length, 2)
    engine.wake('jieqi')
    const next = engine.search(initial())
    assert.equal(await second, null)
    const sid2 = log.filter((x) => x.op === 'start').at(-1).session
    boot(sid2)
    frame(sid, 'bestmove b0c2')
    assert.equal(engine.ui.best, '')
    frame(sid2, 'bestmove h0g2')
    assert.equal((await next).move, 'h0g2')
  } finally {
    engine.close()
  }
})
test('手动深度和线程按逻辑处理器数量归一化', () => {
  assert.equal(logicalThreads(20), 20)
  assert.equal(logicalThreads(14), 14)
  assert.equal(logicalThreads(96), MAX_THREADS)
  assert.equal(logicalThreads(null), 8)
  assert.equal(logicalThreads('bad'), 8)
  assert.equal(logicalThreads(4.9), 4)

  assert.deepEqual(
    normalizeEngineSettings({ depth: 37, threads: 20 }, undefined, 20),
    { depth: 37, threads: 20 },
  )
  assert.deepEqual(
    normalizeEngineSettings({ depth: 999, threads: 999 }, undefined, 20),
    { depth: MAX_DEPTH, threads: 20 },
  )
  assert.deepEqual(
    normalizeEngineSettings({ depth: 0, threads: -2 }, undefined, 20),
    { depth: 1, threads: 1 },
  )
  assert.deepEqual(
    normalizeEngineSettings(
      { depth: '', threads: '' },
      { depth: 25, threads: 7 },
      20,
    ),
    { depth: 25, threads: 7 },
  )
  assert.deepEqual(
    normalizeEngineSettings({ depth: 18.6, threads: '12' }, undefined, 20),
    { depth: 19, threads: 12 },
  )
})
test('两种棋规下随机快走的落点、轮次和还原路径一致', () => {
  let seed = 918
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (const mode of ['xiangqi', 'jieqi'])
    for (let n = 0; n < 8; n++) {
      let p = initial(mode),
        last
      for (let round = 0; round < 40; round++) {
        const options = moves(p)
        if (!options.length) break
        const m = options[Math.floor(rand() * options.length)]
        const [a] = parseMove(m)
        const reveal = hidden(p.cells[a]) ? drawPiece(p.pool, p.turn, rand) : ''
        const after = advance(p, m, reveal)
        if (last) {
          const [route] = paths(last.p, after.cells, { expected: last.m })
          assert.deepEqual(
            route.map((t) => t.uci),
            [last.m, m],
          )
          assert.equal(route[1].after.turn, opp(p.turn))
        }
        last = { p, m }
        p = after
      }
    }
})

test('开局第一帧已走一手时，还原正确轮次而不要求手工指定', () => {
  const start = initial(),
    p = advance(start, 'h2h6', 'N')
  const f = new Follower()
  f.observe(view(p), { time: 20, sequence: 1 })
  const result = f.observe(view(p), { time: 240, sequence: 2 })
  assert.equal(result.kind, 'start')
  assert.equal(result.openingStep.uci, 'h2h6')
  assert(result.known)
  assert.equal(result.p.turn, 'black')
  assert.equal(toFen(result.p), toFen(p))
})
test('棋局结束原地揭子时保留最后的实战局面', () => {
  const f = new Follower()
  f.anchor(initial(), view(initial()))
  assert.equal(f.observe(view(normal())).kind, 'covered')
  assert.equal(pack(f.current.p.cells), pack(initial().cells))
})
test('长中断需要候选后的独立合法应手才能重新锚定，不能虚构丢失的着法', () => {
  const p = normal(),
    f = new Follower()
  const a = advance(advance(advance(p, 'h2e2'), 'h9g7'), 'h0g2')
  const b = advance(a, 'i9h9')
  f.anchor(p, view(p))
  for (const t of [0, 430, 960])
    assert.equal(f.observe(view(a), { time: t, sequence: t }).kind, 'wait')
  assert.equal(f.current.p, p)
  f.observe(view(b), { time: 1370, sequence: 6 })
  const result = f.observe(view(b), { time: 1540, sequence: 7 })
  assert.equal(result.kind, 'rejoin')
  assert.equal(result.steps.length, 1)
  assert(result.soft)
  assert.equal(result.steps[0].uci, 'i9h9')
  assert.equal(pack(f.current.p.cells), pack(b.cells))
})
test('计算中进程退出后仅在新进程继续尚未过期的任务', async () => {
  const log = []
  const engine = createEngine(
    async (op, msg) => {
      log.push({ op, ...msg })
    },
    { threads: 1, hash: 16 },
  )
  try {
    const response = engine.search(normal(), { ms: 500 })
    const first = log[0].session
    for (const text of ['uciok', 'readyok']) engine.receive({ id: first, text })
    engine.receive({ id: first, exited: true })
    await new Promise((done) => setTimeout(done, 460))
    const id = log.filter((e) => e.op === 'start').at(-1).session
    assert.notEqual(id, first)
    for (const text of ['uciok', 'readyok']) engine.receive({ id, text })
    engine.receive({ id: first, text: 'bestmove h2h9' })
    engine.receive({ id, text: 'bestmove h2e2' })
    assert.equal((await response).move, 'h2e2')
    assert.equal(engine.ui.restarts, 1)
  } finally {
    engine.close()
  }
})

test('中途接入缺少轮次时先保留两条解释，下一手明确后补齐且不重复', () => {
  let p = normal()
  for (const m of ['h2e2', 'h9g7', 'h0g2', 'i9h9']) p = advance(p, m)
  const f = new Follower()
  f.anchor(p, view(p), false, 0)
  const q = advance(advance(p, 'b0c2'), 'b9c7'),
    r = advance(q, 'a0b0')
  assert.equal(f.observe(view(q), { time: 100 }).kind, 'wait')
  assert.equal(f.observe(view(q), { time: 400 }).kind, 'wait')
  assert.equal(f.current.p, p)
  f.observe(view(r), { time: 700 })
  const final = f.observe(view(r), { time: 910 })
  assert.deepEqual(
    final.steps.map((m) => m.uci),
    ['b0c2', 'b9c7', 'a0b0'],
  )
  assert.equal(f.observe(view(r), { time: 1050 }).kind, 'same')
})
test('生成普通象棋引擎着法集只接受符合规则的本地走法', async () => {
  const emitted = []
  const api = createEngine(
    async (op, packet) => {
      emitted.push({ op, ...packet })
    },
    { threads: 1, hash: 16 },
  )
  try {
    const waiting = api.search(normal(), {
      ms: 300,
      only: ['h2e2', 'a0a9', 'b0b4', 'h2h9', 'x', 'bad'],
    })
    const id = emitted[0].session
    for (const text of ['uciok', 'readyok']) api.receive({ id, text })
    assert.equal(emitted.at(-1).text, 'go movetime 300 searchmoves h2e2 h2h9')
    api.receive({ id, text: 'bestmove h2e2' })
    assert.equal((await waiting).move, 'h2e2')
  } finally {
    api.close()
  }
})

test('思考计时仅包含本次搜索，忽略排队、停止回执和旧局面时间', async (t) => {
  let now = 1000,
    id
  t.mock.method(performance, 'now', () => now)
  const engine = createEngine(async (op, msg) => {
    if (op === 'start') id = msg.session
  }, {})
  const frame = (text) => engine.receive({ id, text })
  try {
    const first = engine.search(normal(), { mode: 'depth', depth: 25 })
    now += 500
    frame('uciok')
    frame('readyok')
    now += 4267
    frame('info depth 18 score cp 20 time 3000 pv h2e2')
    engine.cancel()
    assert.equal(await first, null)
    assert.equal(engine.ui.elapsedMs, 4267)
    const next = engine.search(advance(normal(), 'h2e2'), { mode: 'infinite' })
    now += 350
    frame('bestmove h2e2')
    assert.equal(engine.ui.elapsedMs, 0)
    now += 65123
    frame('bestmove b7e7')
    await next
    assert.equal(engine.ui.elapsedMs, 65123)
    engine.cancel(true)
    assert.equal(engine.ui.elapsedMs, 0)
  } finally {
    engine.close()
  }
})

test('长搜仅在节点增加时续期，停止后进度消息不能覆盖停止期限', (t) => {
  const alarms = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => alarms.push(ms))
  t.mock.method(globalThis, 'clearTimeout', () => {})
  let id
  const engine = createEngine(async (op, msg) => {
    if (op === 'start') id = msg.session
  }, {})
  const frame = (text) => engine.receive({ id, text })
  try {
    engine.search(initial(), { mode: 'depth', depth: 25, pv: 3 })
    frame('uciok')
    frame('readyok')
    alarms.length = 0
    frame('info nodes 1000 time 5000')
    frame('info nodes 1000 time 6000')
    frame('info nodes 2000 time 7000')
    assert.deepEqual(alarms, [60000, 60000])
    assert.deepEqual(engine.ui.pv, [])
    engine.cancel()
    frame('info nodes 3000 time 8000')
    assert.equal(alarms.at(-1), 3400)
    frame('bestmove a3a4')
    assert.equal(engine.ui.phase, 'ready')
    engine.search(initial(), { mode: 'time', ms: 500 })
    frame('info nodes 4000 time 5000')
    assert.equal(alarms.at(-1), 5500)
  } finally {
    engine.close()
  }
})

test('固定深度和连线限时取较短的有效值，局面库区分深度和限时', () => {
  const prefs = { depthSeconds: 10, autoDepthMs: 3000 }
  assert.equal(depthLimitMs(prefs), 10000)
  assert.equal(depthLimitMs(prefs, true), 3000)
  prefs.depthSeconds = 1
  assert.equal(depthLimitMs(prefs, true), 1000)
  prefs.autoDepthMs = 0
  assert.equal(depthLimitMs(prefs, true), 1000)
  prefs.depthSeconds = 0
  assert.equal(depthLimitMs(prefs), 0)
  assert.equal(depthLimitMs(prefs, true), 0)
  prefs.autoDepthMs = 3000
  assert.equal(depthLimitMs(prefs, true), 3000)
  const key = (depth, finishMs) =>
    analysisKey(initial(), 'jieqi', { mode: 'depth', depth, finishMs })
  assert.notEqual(key(80, 0), key(80, 1000))
  assert.notEqual(key(80, 2000), key(80, 1000))
  assert.notEqual(key(80, 1000), key(81, 1000))
})

test('普通分析先到深度就返回，旧的超时回调不能停止下一手', async (t) => {
  const calls = [],
    timers = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    timers.push({ fn, ms })
    return timers.length
  })
  t.mock.method(globalThis, 'clearTimeout', () => {})
  const api = createEngine(
    async (op, data) => calls.push({ op, ...data }),
    {},
    {},
  )
  try {
    const p = initial('xiangqi')
    const done = api.search(p, { mode: 'depth', depth: 1, finishMs: 2000 })
    const id = calls[0].session
    for (const text of ['uciok', 'readyok', 'bestmove h2e2'])
      api.receive({ id, text })
    assert.equal((await done).move, 'h2e2')
    const next = api.search(p, { mode: 'depth', depth: 80, finishMs: 1000 })
    timers.find((t) => t.ms === 2000).fn()
    assert.equal(calls.at(-1).text, 'go depth 80')
    timers.find((t) => t.ms === 1000).fn()
    assert.equal(calls.at(-1).text, 'stop')
    assert.equal(calls.at(-1).finish, true)
    api.receive({ id, text: 'bestmove h2e2' })
    assert.equal((await next).move, 'h2e2')
  } finally {
    api.close()
  }
})

test('自动走棋限时只收束当前搜索，仍须等合法 bestmove，取消时不能重用', async (t) => {
  const calls = [],
    timers = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    timers.push({ fn, ms })
    return timers.length
  })
  t.mock.method(globalThis, 'clearTimeout', () => {})
  const api = createEngine(
    async (op, data) => calls.push({ op, ...data }),
    {},
    { keepAlive: () => true },
  )
  try {
    const p = initial('xiangqi')
    const first = api.search(p, { mode: 'depth', depth: 36, finishMs: 5000 })
    const id = calls[0].session
    for (const text of [
      'uciok',
      'readyok',
      'info depth 13 score cp 44 pv h2e2',
    ])
      api.receive({ id, text })
    const expire = timers.find((x) => x.ms === 5000)
    assert(expire)
    expire.fn()
    assert.equal(calls.at(-1).text, 'stop')
    assert(calls.at(-1).finish)
    assert.equal(api.ui.best, '')
    api.receive({ id, text: 'bestmove h2e2' })
    assert.equal((await first).move, 'h2e2')
    const other = api.search(advance(p, 'h2e2'), {
      mode: 'depth',
      depth: 25,
      finishMs: 3000,
    })
    const late = timers.find((x) => x.ms === 3000)
    const count = calls.length
    expire.fn()
    assert.equal(calls.length, count)
    api.cancel(true)
    late.fn()
    assert.equal(calls.length, count + 1)
    assert.equal(calls.at(-1).text, 'stop')
    assert(!calls.at(-1).finish)
    api.receive({ id, text: 'bestmove b7e7' })
    assert.equal(await other, null)
    assert.equal(api.ui.best, '')
  } finally {
    api.close()
  }
})

test('自动分析按我方回合与电脑出招需求决定是否跳过对手', () => {
  assert.equal(ownSideFor({ ai: 'off', linkedSide: '', flipped: false }), 'red')
  assert.equal(
    ownSideFor({ ai: 'off', linkedSide: '', flipped: true }),
    'black',
  )
  // 连线时原窗口下方固定为我方，不随本地棋盘翻转。
  assert.equal(
    ownSideFor({ ai: 'off', linkedSide: 'black', flipped: false }),
    'black',
  )
  assert.equal(
    ownSideFor({ ai: 'black', linkedSide: '', flipped: false }),
    'red',
  )
  assert.equal(
    ownSideFor({ ai: 'red', linkedSide: '', flipped: true }),
    'black',
  )

  const local = { ai: 'off', linkedSide: '', flipped: false }
  assert.equal(isOpponentTurn({ ...local, turn: 'black' }), true)
  assert.equal(isOpponentTurn({ ...local, turn: 'red' }), false)
  assert.equal(
    shouldSkipOpponentSearch({
      ...local,
      turn: 'black',
      analyzeOpponent: false,
    }),
    true,
  )
  assert.equal(
    shouldSkipOpponentSearch({
      ...local,
      turn: 'black',
      analyzeOpponent: true,
    }),
    false,
  )
  assert.equal(
    shouldSkipOpponentSearch({
      ...local,
      turn: 'black',
      analyzeOpponent: false,
      manual: true,
    }),
    false,
  )

  // 人机对弈的电脑回合必须搜索才能出招，不能被该开关跳过。
  assert.equal(
    shouldSkipOpponentSearch({
      ai: 'black',
      linkedSide: '',
      flipped: false,
      turn: 'black',
      analyzeOpponent: false,
    }),
    false,
  )
  assert.equal(
    shouldSkipOpponentSearch({
      ai: 'both',
      linkedSide: '',
      flipped: false,
      turn: 'red',
      analyzeOpponent: false,
    }),
    false,
  )
  assert.equal(
    isOpponentTurn({
      ai: 'off',
      linkedSide: 'black',
      flipped: false,
      turn: 'red',
    }),
    true,
  )
})

test('本地局面库只复用同引擎、同搜索限制的完全相同局面', () => {
  const p = normal()
  const answer = {
    move: 'h2e2',
    pv: [
      {
        rank: 1,
        cp: 30,
        mate: false,
        pv: ['h2e2', 'h9g7'],
        depth: 12,
        nodes: 1000,
        time: 500,
        nps: 2000,
        bound: false,
        label: '红优 30',
      },
      {
        rank: 2,
        cp: 10,
        mate: false,
        pv: ['h0g2', 'h9g7'],
        depth: 12,
        nodes: 1000,
        time: 500,
        nps: 2000,
        bound: false,
        label: '红优 10',
      },
    ],
  }
  const options = { mode: 'time', ms: 1100, depth: 16 }
  const key = analysisKey(p, 'pika-next', options)
  const entry = makeAnalysisEntry({
    key,
    model: 'pika-next',
    variant: 'xiangqi',
    answer,
  })
  assert(entry)
  const hit = usableAnalysis(entry, {
    key,
    model: 'pika-next',
    p,
    pv: 2,
  })
  assert.equal(hit.move, 'h2e2')
  assert.equal(hit.pv.length, 2)
  assert.equal(hit.pv[0].pv[0], 'h2e2')
  // 内存和线程改变后不能拿旧设置的缓存代替一次新分析。
  assert.notEqual(
    analysisKey(p, 'pika-next', { ...options, resources: [3, 137, {}] }),
    analysisKey(p, 'pika-next', { ...options, resources: [9, 768, {}] }),
  )
  const malformed = {
    ...entry,
    pv: [entry.pv[0], { ...entry.pv[1], pv: ['a9a9'] }],
  }
  assert.equal(
    usableAnalysis(malformed, { key, model: 'pika-next', p, pv: 2 }),
    null,
  )
  assert.equal(
    usableAnalysis(entry, { key, model: 'pika-next', p, pv: 3 }),
    null,
  )
  assert.equal(usableAnalysis(entry, { key, model: 'fairy', p, pv: 1 }), null)
  assert.equal(
    usableAnalysis(entry, {
      key: analysisKey(p, 'pika-next', { mode: 'time', ms: 5000 }),
      model: 'pika-next',
      p,
      pv: 1,
    }),
    null,
  )
  assert.notEqual(analysisKey(p, 'pika-next', { mode: 'time', ms: 5000 }), key)
  assert.notEqual(
    analysisKey(p, 'pika-next', { mode: 'depth', depth: 18 }),
    key,
  )
  assert.notEqual(analysisKey(p, 'pika', options), key)
  assert.notEqual(analysisKey(advance(p, 'h2e2'), 'pika-next', options), key)
  assert.notEqual(
    analysisKey(p, 'pika-next', {
      ...options,
      engineFen: '4k4/9/9/9/9/9/9/9/9/4K4 w - -',
    }),
    key,
  )
  // 步数和回合计数不影响同一局面的命中。
  assert.equal(
    analysisKey({ ...p, half: 12, full: 30 }, 'pika-next', options),
    key,
  )
  assert.equal(
    makeAnalysisEntry({
      key,
      model: 'pika-next',
      variant: 'xiangqi',
      answer: { ...answer, move: 'a3a4' },
    }),
    null,
  )
})

test('本地局面库结果可直接发布给箭头和自动走棋共用的引擎界面', () => {
  const engine = createEngine(async () => {}, {})
  try {
    const p = normal()
    const line = {
      rank: 1,
      cp: 33,
      mate: false,
      pv: ['h2e2', 'h9g7'],
      depth: 12,
      nodes: 1000,
      time: 500,
      nps: 2000,
      bound: false,
      label: '红优 33',
    }
    engine.present(p, { move: 'h2e2', pv: [line] })
    assert.equal(engine.ui.phase, 'ready')
    assert.equal(engine.ui.fen, toFen(p))
    assert.equal(engine.ui.best, 'h2e2')
    assert.equal(engine.ui.delivery, null)
    assert.deepEqual(engine.ui.pv, [line])
    assert(engine.ui.lines.at(-1).includes('本地局面库'))
  } finally {
    engine.close()
  }
})

test('固定时间和固定深度只在 bestmove 后发布最终结果', async () => {
  const sent = []
  const engine = createEngine(
    async (op, msg) => {
      sent.push({ op, ...msg })
    },
    { threads: 1, hash: 16 },
  )
  try {
    const first = engine.search(normal(), { mode: 'time', ms: 5000, pv: 3 })
    const id = sent.find((x) => x.op === 'start').session
    engine.receive({ id, text: 'uciok' })
    engine.receive({ id, text: 'readyok' })
    const go = () => sent.filter((x) => /^go /.test(x.text || '')).at(-1).text
    assert.equal(go(), 'go movetime 5000')
    const finished = []
    first.then(() => finished.push('first'))
    for (const text of [
      'info depth 8 multipv 1 score cp 31 nodes 1200 nps 600 time 200 pv h2e2 h9g7',
      'info depth 8 multipv 2 score cp 12 pv h0g2 h9g7',
      'info depth 14 multipv 1 score cp 77 nodes 7000 nps 1200 time 900 pv b2e2 b9c7',
      'info depth 14 multipv 2 score cp 44 pv h2e2 h9g7',
    ])
      engine.receive({ id, text })
    await Promise.resolve()
    assert.deepEqual(finished, [])
    assert.equal(engine.ui.phase, 'thinking')
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.best, '')
    assert.deepEqual(engine.ui.progress, {
      depth: 14,
      nodes: 7000,
      time: 900,
      nps: 1200,
    })
    engine.receive({ id, text: 'info nodes 7600 time 1000' })
    assert.deepEqual(engine.ui.progress, {
      depth: 14,
      nodes: 7600,
      time: 1000,
      nps: 1200,
    })
    assert.deepEqual(engine.ui.pv, [])
    assert.deepEqual(parseProgress('info depth 7 nodes 4800'), {
      depth: 7,
      nodes: 4800,
    })

    engine.receive({ id, text: 'bestmove b2e2' })
    const one = await first
    assert.deepEqual(finished, ['first'])
    assert.equal(one.move, 'b2e2')
    assert.equal(engine.ui.best, 'b2e2')
    assert.deepEqual(
      engine.ui.pv.map((entry) => [entry.rank, entry.depth, entry.pv[0]]),
      [
        [1, 14, 'b2e2'],
        [2, 14, 'h2e2'],
      ],
    )

    const second = engine.search(normal(), { mode: 'depth', depth: 18, pv: 1 })
    assert.equal(go(), 'go depth 18')
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.best, '')
    assert.deepEqual(engine.ui.progress, {
      depth: 0,
      nodes: 0,
      time: 0,
      nps: 0,
    })
    engine.receive({
      id,
      text: 'info depth 12 score cp 20 nodes 1800 time 400 nps 900 pv a3a4',
    })
    engine.receive({
      id,
      text: 'info depth 18 score cp 55 nodes 5000 time 1000 nps 1500 pv h0g2',
    })
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.progress.depth, 18)
    assert.equal(engine.ui.progress.nodes, 5000)
    assert.equal(engine.ui.progress.time, 1000)
    engine.receive({ id, text: 'bestmove h0g2' })
    const two = await second
    assert.equal(two.move, 'h0g2')
    assert.equal(engine.ui.best, 'h0g2')
    assert.deepEqual(
      engine.ui.pv.map((entry) => [entry.depth, entry.pv[0]]),
      [[18, 'h0g2']],
    )
  } finally {
    engine.close()
  }
})

test('持续分析只在手动停止后发布最后一次完整评估', async () => {
  const sent = []
  const engine = createEngine(
    async (op, msg) => {
      sent.push({ op, ...msg })
    },
    { threads: 1, hash: 16 },
  )
  try {
    const first = engine.search(normal(), { mode: 'infinite', pv: 1 })
    const id = sent.find((x) => x.op === 'start').session
    engine.receive({ id, text: 'uciok' })
    engine.receive({ id, text: 'readyok' })
    assert.equal(
      sent.filter((x) => /^go /.test(x.text || '')).at(-1).text,
      'go infinite',
    )
    engine.receive({ id, text: 'info depth 11 score cp 25 pv h2e2 h9g7' })
    engine.receive({ id, text: 'info depth 15 score cp 63 pv b2e2 b9c7' })
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.best, '')

    engine.cancel(false, true)
    assert.equal(await first, null)
    assert.equal(engine.ui.phase, 'stopping')
    assert.deepEqual(
      engine.ui.pv.map((entry) => [entry.depth, entry.pv[0]]),
      [[15, 'b2e2']],
    )
    engine.receive({ id, text: 'bestmove b2e2' })
    assert.equal(engine.ui.phase, 'ready')
    assert.deepEqual(
      engine.ui.pv.map((entry) => entry.pv[0]),
      ['b2e2'],
    )

    const next = engine.search(normal(), { mode: 'infinite', pv: 1 })
    assert.deepEqual(engine.ui.pv, [])
    engine.receive({ id, text: 'info depth 9 score cp 15 pv h0g2' })
    assert.deepEqual(engine.ui.pv, [])
    engine.cancel(false)
    assert.equal(await next, null)
    assert.deepEqual(engine.ui.pv, [])
    engine.receive({ id, text: 'bestmove h0g2' })
    assert.equal(engine.ui.phase, 'ready')
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.best, '')
  } finally {
    engine.close()
  }
})

test('最终着法与搜索中首选不同时，不能借用其他候选的分数', async () => {
  let id
  const engine = createEngine(async (op, data) => {
    if (op === 'start') id = data.session
  }, {})
  const frame = (text) => engine.receive({ id, text })
  try {
    const first = engine.search(normal(), { pv: 2 })
    frame('uciok')
    frame('readyok')
    frame('info depth 9 multipv 1 score cp 66 pv h2e2')
    frame('info depth 9 multipv 2 score cp 42 pv b2e2')
    frame('bestmove b2e2')
    assert.equal((await first).main.cp, 42)
    assert.deepEqual(
      engine.ui.pv.map((line) => line.rank),
      [1, 2],
    )
    assert.equal(engine.ui.pv[0].pv[0], 'b2e2')
    const next = engine.search(normal())
    frame('info depth 2 score cp 60 pv h2e2')
    frame('bestmove b2e2')
    assert.equal((await next).main, null)
    assert.deepEqual(engine.ui.pv, [])
    assert.equal(engine.ui.best, 'b2e2')
  } finally {
    engine.close()
  }
})

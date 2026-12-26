import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  toFen,
  readFen,
  advance,
  keyOf,
  validate,
} from '../src/studio/position.js'
import {
  dbQuery,
  dbRows,
  parseCloud,
  parseBookText,
  xqbMove,
} from '../src/studio/bookFormats.js'
import {
  parseTray,
  TrayConsensus,
  reconcilePool,
  poolLabel,
  removedInHistory,
} from '../src/studio/inventory.js'
import { documentFor, recordMoves, stateOf } from '../src/studio/notation.js'
import { CaptureTray } from '../src/studio/captureTray.js'
import { perspectiveOf } from '../src/studio/records.js'

const p = initial('xiangqi')
test('同一枚暗马同时命中双侧库存与下方增量识别，补记棋谱只扣一次', () => {
  const start = initial('jieqi'),
    doc = documentFor(start)
  const tray = new CaptureTray()
  const counts = Array(16).fill(0)
  tray.observe(doc, 0, 'start', start.cells, false, counts)
  const after = advance(start, 'h2h9', 'R')
  recordMoves(doc, [{ uci: 'h2h9', reveal: 'R', taken: 'x', after }], 'link')
  tray.observe(doc, 0, 'move', after.cells, false, counts)
  const facts = parseTray({ bottom: [[3, 964, 351, true]] }, false)
  const fixed = reconcilePool(after, facts, removedInHistory(doc))
  doc.nodes[1].fen = toFen(fixed.p)
  const next = counts.slice()
  next[11] = 1
  for (let i = 0; i < 3; i++)
    tray.observe(doc, 1, 'same', after.cells, false, next)
  const actual = stateOf(doc)
  assert.equal(doc.nodes[1].capture, 'n')
  assert.equal(actual.captured.n, 1)
  assert.equal(actual.pool.n, 1)
  assert(!reconcilePool(actual, facts, removedInHistory(doc)).changed)
})
test('XQB 1 与作者公开的两个样本索引一致，反向换色和镜像后返回实际坐标', () => {
  const q = dbQuery(p)
  assert.equal(
    Buffer.from(q.key, 'base64').toString('hex'),
    'ceb7cef37ac801e079f7df7df00002ebaebaeb02c004653a56939440',
  )
  assert.equal(xqbMove(30580, q), 'h2e2')
  const next = advance(p, 'h2e2')
  const b = dbQuery(next)
  assert.equal(
    Buffer.from(b.key, 'base64').toString('hex'),
    'ceb7cef37ac801e3c1f7df7df00002ebaebaeb02c004653a56939440',
  )
  const m = dbQuery(advance(p, 'b2e2'))
  assert.equal(b.key, m.key)
  const rows = {
    format: 'XQB 1',
    rows: [
      { move: 38774, score: 80 },
      { move: 65535, score: 99 },
    ],
  }
  assert.equal(dbRows(next, rows, b).length, 1)
  assert.equal(xqbMove(38774, b), dbRows(next, rows, b)[0].move)
  assert.notEqual(xqbMove(38774, b), xqbMove(38774, m))
  assert.deepEqual(
    dbRows(
      p,
      { format: 'SQLite', rows: [{ move: 'x1z2' }, { move: 'e0e9' }] },
      {},
    ),
    [],
  )
  assert(!dbQuery(initial('jieqi')).key)
})
test('CSV、TSV、TXT、EPD、JSONL 中英文表头和错误行预检', () => {
  const fen = toFen(p)
  for (const text of [
    'FEN,move,priority,title,win,draw,lost\n"' +
      fen +
      '",h2e2,3,"炮,二",17,1,2',
    '着法\t局面\t备注\t优先级\t胜\nh2e2\t' + fen + '\t中炮\t3\t17',
    fen + ' h2e2 3 中炮',
    fen + ' bm h2e2; id "中炮";',
    JSON.stringify({ move: 'h2e2', fen, priority: 3 }) +
      '\n' +
      JSON.stringify({ move: 'g3g4', fen, priority: 2 }),
  ]) {
    const data = parseBookText(text)
    assert(!data.reason.length)
    assert(data.items[keyOf(p)].some((v) => v.move === 'h2e2'))
  }
  const bad = parseBookText(fen + ',h2e2,1\n?,c0e1,9')
  assert.equal(bad.reason.length, 1)
  assert.equal(bad.items[keyOf(p)].length, 1)
})
test('T32 云库仅采纳本盘合法着法，去重、剔除未知分与损坏响应', () => {
  const raw =
    'move:h2e2,score:14,rank:2,winrate:39,drawrate:51,lossrate:10,note:!|move:h2e2,score:88,rank:2|move:g3g4,score:??,rank:0|move:b2b1,score:9,rank:1|move:a1i2,score:177,rank:2\0'
  const rows = parseCloud(p, raw)
  assert.deepEqual(
    rows.map((x) => x.move),
    ['h2e2', 'b2b1'],
  )
  assert.equal(rows[0].draw, 51)
  assert.deepEqual(parseCloud(p, 'unknown'), [])
  assert.throws(() => parseCloud(p, 'invalid board'))
  assert.throws(() => parseCloud(p, '<body>404</body>'))
  assert.equal(
    parseCloud(
      initial('jieqi'),
      JSON.stringify({ moves: [{ move: 'h0g2', score: 45 }] }),
    )[0].move,
    'h0g2',
  )
})
// 使用棋规构造中途接入场景，输入只有盘面和识别统计，无用户图像、名称和原始对局文件。
const board = '1P1xkxxx1/9/a3b4/B8/2a3cA1/2A1P4/6b2/2n1R1N2/4P4/2X1KX1Xr'
const token = (kind, dim = false) => [kind, 921, 335, dim]
const tray = {
  top: [token(7), token(5), token(6)],
  bottom: [token(3), token(6), token(4), token(6, true)],
}
test('T43 中途接入，双独立画面修正候选，未知暗吃不指定身份，反向按座次换色', () => {
  const state = readFen(board + ' w - - 0 1', 'jieqi')
  const consensus = new TrayConsensus()
  const scene = { board, flipped: false }
  assert.equal(consensus.observe({ tray, sequence: 1 }, scene), null)
  assert.equal(consensus.observe({ tray, sequence: 1 }, scene), null)
  assert.equal(
    consensus.observe({ tray, sequence: 2, cached: true }, scene),
    null,
  )
  const evidence = consensus.observe({ tray, sequence: 3 }, scene)
  assert.deepEqual(evidence.removed, { C: 1, P: 1, n: 1, r: 1, p: 2 })
  assert.deepEqual(
    parseTray({ top: tray.bottom, bottom: tray.top }, true),
    evidence,
  )
  const { p, changed, rejected } = reconcilePool(state, evidence)
  assert(changed)
  assert.deepEqual(rejected, [])
  assert.equal(toFen(p).split(' ')[2], 'R1N1B1C1P1c1p3')
  assert.equal(validate(p), '')
  assert.deepEqual(poolLabel(p), [
    { actual: 3, unknown: 2, known: 0, color: 'red' },
    { actual: 4, unknown: 0, known: 1, color: 'black' },
  ])
  assert(!reconcilePool(p, evidence).changed)
  assert.equal(perspectiveOf(p).captured.p, undefined)
  assert.equal(perspectiveOf(p).pool.p, 4)
})
test('冲突、弱字、未知身份、开局和棋盘里已扣除的明子均不会造成重复扣除', () => {
  const start = initial('jieqi')
  const wrong = reconcilePool(start, parseTray(tray, false))
  assert(!wrong.changed)
  assert.equal(wrong.rejected.length, 2)
  assert.equal(
    parseTray(
      {
        top: [
          [5, 550, 400, false],
          [7, 999, 780, false],
        ],
      },
      false,
    ),
    null,
  )
  const first = advance(start, 'h2h9', 'R', 'n')
  const doc = documentFor(start)
  recordMoves(doc, [
    { uci: 'h2h9', taken: 'x', after: first, reveal: 'R', capture: 'n' },
  ])
  const again = reconcilePool(
    first,
    { removed: { n: 1 }, privateFaces: { n: 1 } },
    removedInHistory(doc),
  )
  assert(!again.changed)
  assert.equal(again.p.pool.n, 1)
  const mid = readFen(board + ' w - - 0 1', 'jieqi')
  const one = reconcilePool(mid, null, { n: 1, p: 2 })
  assert.equal(one.p.pool.n || 0, 0)
  assert.equal(one.p.pool.p, 3)
  assert.equal(reconcilePool(one.p, null, { n: 1, p: 2 }).changed, false)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  advance,
  parseMove,
  keyOf,
  toFen,
  validate,
} from '../src/studio/position.js'
import {
  readText,
  readDocument,
  pgn,
  grade,
  documentFor,
  recordMoves,
  stateOf,
  prune,
} from '../src/studio/notation.js'
import {
  conflicts,
  mirror,
  publicRecord,
  correctDark,
  recordText,
  perspectiveOf,
  takeEvaluation,
  chooseEvaluation,
  recordSummary,
} from '../src/studio/records.js'
import {
  planBooks,
  libraryV3,
  chooseOpening,
  lookup,
  updateEntry,
  mirrorMove,
  parseBank,
} from '../src/studio/opening.js'
import { Follower } from '../src/studio/continuity.js'

test('T21 摆棋冲突定位九宫、士象、朝向和库存，镜像两次还原', () => {
  const p = initial('xiangqi')
  assert.deepEqual(conflicts(p), [])
  p.cells[36] = 'a'
  p.cells[37] = 'B'
  assert(conflicts(p).includes(36) && conflicts(p).includes(37))
  assert(validate(p))
  p.cells.fill('.')
  p.cells[4] = 'k'
  p.cells[85] = 'K'
  assert.deepEqual(conflicts(p), [85, 4])
  const d = initial('jieqi')
  d.cells[41] = 'X'
  assert(conflicts(d).includes(41))
  assert.deepEqual(mirror(mirror(d)), d)
})
function hiddenGame() {
  const doc = documentFor(initial('jieqi'), '个人练习')
  function play(uci, reveal, capture) {
    const from = stateOf(doc),
      to = advance(from, uci, reveal, capture)
    recordMoves(doc, [
      { uci, reveal, capture, taken: from.cells[parseMove(uci)[1]], after: to },
    ])
  }
  play('h2h9', 'C', 'n')
  play('b7b0', 'c', 'R')
  doc.players.red = '隐私姓名'
  doc.nodes[1].comment = '该条私有'
  doc.nodes[1].score = { cp: 10, model: 'jieqi', pv: ['b7b0'], move: 'b7b0' }
  doc.nodes[1].bookmark = true
  doc.meta = { site: '私有场地', tags: '私有标签' }
  return doc
}
test('T22–23、T44 公开谱去姓名、私有暗吃、评注与评分，完整档保留身份和分支', () => {
  const doc = hiddenGame()
  const publicDoc = publicRecord(doc),
    stored = JSON.stringify(publicDoc)
  assert(!/隐私姓名|私有|个人练习|score|bookmark/.test(stored))
  const p = stateOf(doc)
  assert.deepEqual(p.captured, { R: 1, n: 1 })
  assert.deepEqual(perspectiveOf(p, 'red').captured, { n: 1 })
  assert.deepEqual(perspectiveOf(p, 'black').captured, { R: 1 })
  assert.deepEqual(stateOf(publicDoc).captured, {})
  assert.equal(stateOf(publicDoc).pool.R, 2)
  assert.equal(stateOf(publicDoc).pool.n, 2)
  assert.equal(stateOf(publicDoc).pool.C, 1)
  assert.equal(
    toFen(stateOf(readText(pgn(publicDoc)))),
    toFen(stateOf(publicDoc)),
  )
  const full = readDocument(doc)
  assert.equal(toFen(stateOf(full)), toFen(p))
  assert.equal(full.nodes[1].bookmark, true)
  assert.equal(full.meta.site, '私有场地')
  assert.throws(() => recordText(full))
  assert.equal(recordSummary(full).private, 2)
})
test('T43 在新谱校正实际翻子和暗吃，重放后继不改原谱，冲突原子拒绝', () => {
  const doc = hiddenGame(),
    old = JSON.stringify(doc)
  const fixed = correctDark(doc, 1, 'P', 'r')
  assert.notEqual(doc.id, fixed.id)
  assert.equal(stateOf(fixed).pool.P, 4)
  assert.equal(stateOf(fixed).pool.C, 2)
  assert.deepEqual(stateOf(fixed).captured, { R: 1, r: 1 })
  assert.equal(fixed.nodes[1].score, undefined)
  assert.equal(JSON.stringify(doc), old)
  assert.throws(() => correctDark(doc, 1, 'p', 'r'))
  assert.equal(JSON.stringify(doc), old)
})
test('T45 分数曲线不误评跨引擎或随机翻子，保留重评记录，删枝时撤掉过时索引', () => {
  const doc = readText('h2e2 h9g7')
  const [a, b] = doc.nodes
  a.score = { cp: 90, model: 'pika', move: 'g3g4' }
  b.score = { cp: -90, model: 'pika-next', move: 'h9g7' }
  assert.equal(grade(a, b), null)
  b.score.model = 'pika'
  assert.equal(grade(a, b).loss, 180)
  assert.equal(grade(a, { ...b, reveal: 'P' }), null)
  assert.equal(grade(a, { ...b, taken: 'x' }), null)
  takeEvaluation(doc, '原始', 'pika', 0)
  b.score.cp = 220
  const copy = readDocument(doc)
  chooseEvaluation(copy, 0)
  assert.equal(copy.nodes[1].score.cp, -90)
  assert.equal(b.score.cp, 220)
  prune(copy, 2)
  assert(!copy.evaluations)
})
test('T22 中文、PGN、ICCS 与纯着法往返保持主线', () => {
  const doc = readText('h2e2 h9g7 h0g2 b9c7')
  for (const text of [
    recordText(doc),
    pgn(doc),
    pgn(doc, 'Chinese'),
    pgn(doc, 'WXF'),
  ]) {
    assert.deepEqual(
      readText(text).nodes.map((n) => n.fen),
      doc.nodes.map((n) => n.fen),
    )
  }
})
test('T30 书库镜像与来源优先级明确，显示排序不参与选招', () => {
  const p = initial('xiangqi')
  assert.equal(mirrorMove('h2e2'), 'b2e2')
  const store = updateEntry(libraryV3(), p, { move: 'h2e2', priority: 9 })
  store.banks = [
    {
      name: '参考',
      enabled: true,
      items: {
        [keyOf(p)]: [
          { move: 'h2e2', priority: 1, won: 500 },
          { move: 'g3g4', priority: 3, won: 10 },
        ],
      },
    },
  ]
  const rows = lookup(store, p, { bookSort: 'samples', mirrorBook: true })
  assert.equal(rows[0].move, 'g3g4')
  assert.equal(chooseOpening(rows).move, 'h2e2')
  const m = rows.find((x) => x.move === 'h2e2')
  assert.equal(m.origins.length, 2)
  assert.equal(m.samples, 0)
  assert.equal(rows.find((x) => x.move === 'b2e2').origins[0].flipped, true)
  assert.equal(chooseOpening(rows, 'rate').move, 'g3g4')
  assert(!chooseOpening(lookup(store, p, { bookSide: 'black' })))
  assert(!chooseOpening(lookup(store, p, { minGames: 11 })))
  store.bans[keyOf(p)] = ['h2e2']
  assert.equal(chooseOpening(lookup(store, p)).move, 'g3g4')
  assert(!chooseOpening(lookup(store, initial('jieqi'))))
})
test('T31 制库先预检后写入，分方和重复批次不重计，保留坏谱原因', () => {
  const d = readText('h2e2 h9g7 h0g2 b9c7')
  d.result = '1-0'
  const original = libraryV3()
  const parts = planBooks(original, [d, d], { first: 1, last: 3, side: 'red' })
  assert.deepEqual(original.manual, {})
  assert.equal(parts.stats.added, 2)
  assert.equal(parts.stats.duplicate, 2)
  const more = planBooks(parts.next, [readDocument(d)], {
    first: 1,
    last: 3,
    side: 'both',
  })
  assert.equal(more.stats.added, 1)
  assert.equal(more.stats.duplicate, 2)
  assert.equal(chooseOpening(lookup(more.next, stateOf(d, 1))).lost, 1)
  assert.equal(chooseOpening(lookup(more.next, stateOf(d, 0))).won, 1)
  assert.equal(parseBank({ bad: [] }).reason.length, 1)
  assert.equal(Object.keys(parseBank(more.next.manual).items).length, 3)
})
test('T39 同一采样序号重放 5 秒不能自己累计新票，第二帧独立才接入', () => {
  const f = new Follower(),
    p = initial('xiangqi')
  const v = {
    cells: p.cells,
    board: toFen(p).split(' ')[0],
    flipped: false,
    count: 32,
    uncertain: 0,
  }
  for (const time of [0, 300, 5000])
    assert.equal(
      f.observe(v, { variant: 'xiangqi', requireNew: true, sequence: 8, time })
        .kind,
      'wait',
    )
  assert.equal(
    f.observe(v, {
      variant: 'xiangqi',
      requireNew: true,
      sequence: 9,
      time: 5200,
    }).kind,
    'start',
  )
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { decode } from '../src/vision.js'
import { Follower } from '../src/studio/continuity.js'
import {
  readFen,
  pack,
  hasMove,
  inCheck,
  advance,
  moves,
} from '../src/studio/position.js'
import { models, selectedModel } from '../src/studio/models.js'

const first = readFen(
  '6R2/3k3NC/3c5/9/6b2/9/9/9/2r1p1p2/5K3 b - - 0 1',
  'xiangqi',
)
const next = readFen(
  '3k4C/2P1a4/3n1a1RN/7r1/7n1/7p1/7p1/7pC/1crp1p3/4K4 w - - 0 1',
  'xiangqi',
)
const view = (p) => ({
  cells: p.cells,
  board: pack(p.cells),
  flipped: false,
  uncertain: 0,
  count: p.cells.filter((c) => c !== '.').length,
})
test('终局后接入另一道残局，缓存和单帧不能触发重置', () => {
  assert(inCheck(first) && !hasMove(first))
  const f = new Follower()
  f.anchor(first, view(first), true, 0)
  const sample = (time, sequence) =>
    f.observe(view(next), {
      time,
      sequence,
      variant: 'xiangqi',
      nextSide: 'red',
    })
  assert.equal(sample(0, 1).kind, 'wait')
  assert.equal(sample(660, 1).kind, 'wait')
  const change = sample(870, 2)
  assert(change.puzzle && change.estimated)
  assert.equal(change.kind, 'start')
  assert.equal(change.p.turn, 'red')
  assert.equal(f.current.known, false)
  assert.equal(sample(1000, 3).kind, 'same')
  const after = advance(next, 'h7h9')
  f.observe(view(after), { time: 1100, sequence: 4, variant: 'xiangqi' })
  const step = f.observe(view(after), {
    time: 1400,
    sequence: 5,
    variant: 'xiangqi',
  })
  assert.equal(step.steps[0].uci, 'h7h9')
  assert.equal(f.current.known, true)
})
test('终局后原地误读、浮子、遮挡和库存超限不能创建下一局', () => {
  const f = new Follower()
  f.anchor(first, view(first), true, 0)
  const noisy = { ...first, cells: [...first.cells] }
  noisy.cells[6] = '.'
  for (let i = 0; i < 8; i++) {
    const status = f.observe(view(noisy), {
      time: i * 510,
      sequence: i,
      variant: 'xiangqi',
    })
    assert.equal(status.kind, 'wait')
  }
  assert.equal(f.observe({ ...view(next), lifted: true }).kind, 'wait')
  assert.equal(f.current.p, first)
})
test('第三匹黑马须有独立证据才能改判成卒，不凭数量补子', () => {
  const categories = '.?KABNRCPkabnrcp'
  const layout = next.cells.map((c) => [categories.indexOf(c), 0.94, 0, 0.01])
  layout[52] = [categories.indexOf('n'), 0.91, 13, 0.01]
  const points = Array.from({ length: 90 }, (_, i) => [
    60 + (i % 9) * 100,
    60 + Math.floor(i / 9) * 100,
  ])
  const f = {
    layout,
    grid: [60, 60, 800, 900],
    points,
    source: [0, 0, 920, 1020],
  }
  assert.throws(() => decode(f), /同类棋子过多/)
  f.woodCheck = Array(90).fill(null)
  f.woodCheck[52] = [14, 937, 460, 61, 0, 20, false, 80]
  assert.throws(() => decode(f), /同类棋子过多/)
  f.glyphCheck = [[11, 0.98, 760, 560, 93, 93, 3, 0.998]]
  const result = decode(f)
  assert.equal(result.board, pack(next.cells))
  assert.equal(result.count, 19)
  assert.equal(result.uncertain, 0)
  assert.equal(result.flags[0].kind, '独立字形复核')
  f.glyphCheck[0][0] = 33
  assert.throws(() => decode(f), /同类棋子过多/)
})
test('内置选择按棋种隔离，未知或跨棋种标识回退到正确默认值', () => {
  assert.equal(models.xiangqi.length, 4)
  assert.equal(models.jieqi.length, 3)
  assert.equal(
    selectedModel('xiangqi', { xiangqiModel: 'abj' }).id,
    'pika-next',
  )
  assert.equal(selectedModel('jieqi', { jieqiModel: 'fairy' }).id, 'jieqi')
  assert.equal(selectedModel('jieqi', { jieqiModel: 'abj' }).id, 'abj')
})

test('重开同一道题须有续盘完成、按钮消失和不同采集序号的佐证', () => {
  const f = new Follower()
  f.anchor(next, view(next), true, 0)
  const feed = (time, sequence, clear, finished = true) =>
    f.observe(view(next), {
      variant: 'xiangqi',
      time,
      sequence,
      finished,
      nextSide: 'red',
      presetSide: 'red',
      restartBoard: clear ? pack(next.cells) : '',
    })
  assert.equal(feed(50, 1, false).kind, 'same')
  assert.equal(feed(150, 2, true, false).kind, 'same')
  assert.equal(feed(300, 3, true).kind, 'wait')
  assert.equal(feed(900, 3, true).kind, 'wait')
  assert.equal(feed(1000, 4, false).kind, 'same')
  assert.equal(feed(1300, 5, true).kind, 'wait')
  const reset = feed(1660, 6, true)
  assert.equal(reset.kind, 'start')
  assert(reset.known && reset.puzzle)
  assert.equal(reset.p.turn, 'red')
  assert.equal(feed(1900, 7, false).kind, 'same')
})

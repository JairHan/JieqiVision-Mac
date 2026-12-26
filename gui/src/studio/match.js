import { logicalThreads, hashLimit } from './hardware.js'
import {
  advance,
  drawPiece,
  hasMove,
  hidden,
  inCheck,
  keyOf,
  legal,
  parseMove,
  side,
  toFen,
  validate,
} from './position.js'
import { documentFor, recordMoves, stateOf } from './notation.js'
import { models } from './models.js'
import { bound } from './thinking.js'

// 两局共用同一张暗子分配表，换色时棋子身份不随引擎变化。只在执裁时读取，绝不传给搜索进程。
export function refereeMap(p, seed) {
  const pool = { ...p.pool },
    hiddenAt = {}
  let value = +seed >>> 0 || 1
  const rng = () => {
    value = (Math.imul(1664525, value) + 1013904223) >>> 0
    return value / 4294967296
  }
  p.cells.forEach((piece, i) => {
    if (!hidden(piece)) return
    const face = drawPiece(pool, side(piece), rng)
    hiddenAt[i] = face
    pool[face]--
  })
  return hiddenAt
}
export function pairMatch(root, choices) {
  const roster = models[root.variant]
  if (validate(root) || !hasMove(root)) throw Error('请选择仍可行棋的有效局面')
  const actors = [choices.a, choices.b].map((id) =>
    roster.find((m) => m.id === id),
  )
  if (!actors.every(Boolean) || choices.a === choices.b)
    throw Error('请选择两个不同的内置引擎')
  const stamp = Date.now().toString(36)
  const seed = Number(choices.seed) >>> 0
  return {
    id: stamp,
    schema: 1,
    rule: 'QiMou-local-1',
    root: toFen(root),
    variant: root.variant,
    actors,
    seed,
    ms: bound(choices.ms, 100, 30000, 500),
    threads: bound(choices.threads, 1, logicalThreads(), 1),
    hash: bound(choices.hash, 1, hashLimit(true), 32),
    maxPly: bound(choices.maxPly, 2, 500, 120),
    book: !!choices.book,
    inputs: false,
    background: false,
    games: [0, 1].map((i) => {
      const d = documentFor(root, '引擎双局赛 · 第 ' + (i + 1) + ' 局')
      d.players = { red: actors[i].short, black: actors[1 - i].short }
      return {
        id: stamp + '-' + i,
        red: i,
        black: 1 - i,
        doc: d,
        done: false,
        reason: '',
        manual: false,
      }
    }),
  }
}
export function finishMatch(game, result, reason, manual = false) {
  if (!['1-0', '0-1', '1/2-1/2', '*'].includes(result))
    throw Error('比赛结果无效')
  game.doc.result = result
  game.reason = reason
  game.manual = manual
  game.done = true
}
export function playMatch(match, game, move, source = 'engine') {
  if (game.done) throw Error('本局已经结束')
  const p = stateOf(game.doc),
    [a, b] = parseMove(move)
  if (!legal(p, a, b)) throw Error('比赛着法无效')
  const deck = refereeMap(stateOf(game.doc, 0), match.seed)
  const reveal = hidden(p.cells[a]) ? deck[a] : ''
  const capture = hidden(p.cells[b]) ? deck[b] : ''
  const after = advance(p, move, reveal, capture)
  recordMoves(
    game.doc,
    [{ uci: move, taken: p.cells[b], after, reveal, capture }],
    source,
  )
  if (!hasMove(after))
    finishMatch(
      game,
      p.turn === 'red' ? '1-0' : '0-1',
      inCheck(after) ? '将死' : '困毙',
    )
  else if (after.half >= 120) finishMatch(game, '1/2-1/2', '六十回合未吃子')
  else if (
    game.doc.nodes.filter(
      (node, i) => keyOf(stateOf(game.doc, i)) === keyOf(after),
    ).length >= 3
  )
    finishMatch(game, '*', '三次重复，待复核棋例')
  else if (game.doc.cursor >= match.maxPly)
    finishMatch(game, '*', '达到约定手数，待裁定')
  return after
}
export function points(match) {
  // 从两份唯一棋谱重建积分，重启、回滚和人工改判都不会重复计分。
  const scores = [0, 0]
  for (const game of match.games) {
    if (!game.done) continue
    const r = game.doc.result
    if (r === '1-0') scores[game.red]++
    else if (r === '0-1') scores[game.black]++
    else if (r === '1/2-1/2') {
      scores[0] += 0.5
      scores[1] += 0.5
    }
  }
  return scores
}

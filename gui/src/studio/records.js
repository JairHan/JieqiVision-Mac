import {
  advance,
  darkCount,
  hidden,
  homeBack,
  inCheck,
  keys,
  legal,
  names,
  notation,
  opp,
  palace,
  parseMove,
  row,
  col,
  side,
  stock,
  team,
  toFen,
  validate,
  facing,
} from './position.js'
import { documentFor, stateOf, lineOf } from './notation.js'

const clone = (x) => JSON.parse(JSON.stringify(x))
export function mirror(p) {
  return {
    ...p,
    cells: p.cells.map((_, i) => p.cells[row(i) * 9 + 8 - col(i)]),
  }
}
export function conflicts(p) {
  if (!p) return []
  const mark = new Set(),
    cells = p.cells
  const counts = {}
  for (const c of cells) counts[c] = (counts[c] || 0) + 1
  for (const [i, c] of cells.entries()) {
    if (c === '.') continue
    const s = side(c),
      role = c.toUpperCase(),
      j = s === 'red' ? 89 - i : i
    if (role === 'K' && (!palace(s, i) || counts[c] !== 1)) mark.add(i)
    if (hidden(c) && (homeBack(i) !== c || p.variant !== 'jieqi')) mark.add(i)
    if ((counts[c] || 0) + (p.pool[c] || 0) + (p.captured[c] || 0) > stock[c])
      mark.add(i)
    if (p.variant === 'xiangqi') {
      if (role === 'A' && ![3, 5, 13, 21, 23].includes(j)) mark.add(i)
      if (role === 'B' && ![2, 6, 18, 22, 26, 38, 42].includes(j)) mark.add(i)
      if (role === 'P' && (j < 27 || (j < 45 && col(j) % 2))) mark.add(i)
    }
  }
  if (counts.K === 1 && counts.k === 1) {
    if (facing(cells)) {
      mark.add(cells.indexOf('K'))
      mark.add(cells.indexOf('k'))
    } else if (inCheck(p, opp(p.turn)))
      mark.add(cells.indexOf(p.turn === 'red' ? 'k' : 'K'))
  }
  return [...mark]
}

// 暗吃者能看到自己吃掉的对方棋子。被吃的一方只知道原有候选，公开谱对双方都隐藏身份。
export function perspectiveOf(p, viewer = 'public') {
  if (p.variant !== 'jieqi' || viewer === 'full') return p
  const v = { ...p, pool: { ...p.pool }, captured: { ...p.captured } }
  for (const s of ['red', 'black'])
    if (viewer === 'public' || s === viewer) {
      for (const c of keys(s)) {
        if (darkCount(p.cells, s) && v.captured[c])
          v.pool[c] = (v.pool[c] || 0) + v.captured[c]
        delete v.captured[c]
      }
    }
  return v
}
export function publicRecord(doc) {
  const out = documentFor(perspectiveOf(stateOf(doc, 0)), '公开棋谱')
  out.cursor = doc.cursor
  out.result = doc.result
  out.nodes = doc.nodes.map((node, index) => {
    const fen = toFen(perspectiveOf(stateOf(doc, index)))
    const prior = node.parent >= 0 ? stateOf(doc, node.parent) : null
    const n = {
      parent: node.parent,
      children: [...node.children],
      fen,
      comment: '',
      mark: '',
      label: index ? '校正局面' : '初始局面',
      source: index ? 'record' : 'root',
    }
    if (
      prior &&
      node.move &&
      legal(prior, ...parseMove(node.move)) &&
      !node.pair
    ) {
      n.move = node.move
      n.taken = prior.cells[parseMove(node.move)[1]]
      n.reveal = hidden(prior.cells[parseMove(node.move)[0]])
        ? node.reveal || ''
        : ''
      n.label = notation(prior, node.move, n.reveal)
    } else if (node.pair && node.move) {
      n.pair = { uci: node.pair.uci, label: node.pair.uci }
      n.move = node.move
      n.label = node.pair.uci + ' · ' + node.move
    }
    return n
  })
  return out
}
export function metadataOf(data) {
  const values = {}
  for (const key of [
    'site',
    'round',
    'event',
    'clock',
    'source',
    'date',
    'tags',
    'engine',
  ]) {
    if (data?.[key] != null)
      values[key] = String(data[key]).trim().slice(0, 120)
  }
  return values
}
export function recordSummary(doc) {
  const list = doc.nodes
  return {
    moves: list.filter((n) => n.move).length,
    branches: list.reduce((a, n) => a + Math.max(0, n.children.length - 1), 0),
    comments: list.filter((n) => n.comment || n.mark).length,
    private: list.filter((n) => n.capture).length,
    reveals: list.filter((n) => n.reveal).length,
    gaps: list.filter((n, i) => i > 0 && (n.pair || !n.move)).length,
  }
}
export function openingPreview(d) {
  return {
    variant: d.variant,
    title: d.title,
    first: d.nodes[0].fen,
    last: d.nodes[lineOf(d).at(-1)].fen,
    ...recordSummary(d),
  }
}

export function recordText(doc) {
  const words = []
  for (const i of lineOf(doc).slice(1)) {
    const n = doc.nodes[i]
    if (!n.move || n.pair || n.reveal || n.capture)
      throw Error('当前谱含校正、翻子或暗吃，请使用 JSON')
    words.push(n.move)
  }
  return (
    'position fen ' +
    doc.nodes[0].fen +
    (words.length ? ' moves ' + words.join(' ') : '')
  )
}

// 校正只在完整的副本上重放所有后继分支。遇到缺帧、人工校正或库存冲突时整笔拒绝，原稿不受影响。
export function correctDark(doc, index, face, capture) {
  const entry = doc.nodes[index]
  if (doc.variant !== 'jieqi' || !entry?.move || entry.pair)
    throw Error('这一步没有完整的揭棋事件')
  const updated = clone(doc)
  const affected = new Set()
  const root = updated.nodes[index]
  root.reveal = face || ''
  root.capture = capture || ''
  for (let i = index; i < updated.nodes.length; i++) {
    const node = updated.nodes[i]
    if (i !== index && !affected.has(node.parent)) continue
    if (node.pair || !node.move)
      throw Error('后续存在缺步或人工校正，不能自动改写')
    const p = stateOf(updated, node.parent)
    const next = advance(p, node.move, node.reveal || '', node.capture || '')
    const reason = validate(next)
    if (reason) throw Error('第 ' + i + ' 个节点不成立，' + reason)
    node.fen = toFen(next)
    node.label = notation(p, node.move, node.reveal)
    node.taken = p.cells[parseMove(node.move)[1]]
    delete node.score
    affected.add(i)
  }
  delete updated.evaluations
  updated.id = documentFor(stateOf(doc, 0)).id
  updated.title = updated.title.slice(0, 64) + ' · 暗子校正版'
  updated.date = Date.now()
  return updated
}
export function darkEvent(doc, index) {
  const n = doc.nodes[index]
  if (!n?.move || n.pair || doc.variant !== 'jieqi') return null
  const p = stateOf(doc, n.parent),
    [a, b] = parseMove(n.move)
  if (!hidden(p.cells[a]) && !hidden(p.cells[b])) return null
  const options = (color) => keys(color).filter((c) => p.pool[c] > 0)
  return {
    face: hidden(p.cells[a]) ? options(p.turn) : [],
    eat: hidden(p.cells[b]) ? options(opp(p.turn)) : [],
    reveal: n.reveal || '',
    capture: n.capture || '',
    index,
  }
}
export function labelEvent(doc, index, viewer = 'full') {
  const event = darkEvent(doc, index)
  if (!event) return ''
  const e = []
  if (event.face.length) e.push('揭开' + names[event.reveal])
  if (event.eat.length) {
    const known =
      event.capture && viewer !== 'public' && viewer !== side(event.capture)
    e.push(
      '暗吃' +
        (known
          ? team(side(event.capture)) + names[event.capture]
          : ' · 身份未知'),
    )
  }
  return e.join('，')
}
export function safeScore(item) {
  if (!item || !Number.isFinite(item.cp)) return null
  return {
    model: String(item.model || '').slice(0, 36),
    cp: item.cp,
    mate: !!item.mate,
    depth: +item.depth || 0,
    move: String(item.move || '').slice(0, 4),
    pv: (Array.isArray(item.pv) ? item.pv : [])
      .filter((m) => /^[a-i]\d[a-i]\d$/.test(m))
      .slice(0, 20),
  }
}
export function takeEvaluation(doc, title, model, ms) {
  const scores = doc.nodes.map((n) => safeScore(n.score))
  if (!scores.some(Boolean)) return
  doc.evaluations = [
    { title, model, ms, date: Date.now(), scores },
    ...(doc.evaluations || []),
  ].slice(0, 6)
}
export function chooseEvaluation(doc, index) {
  const item = doc.evaluations?.[index]
  if (!item) return
  item.scores.forEach((score, i) => {
    if (!doc.nodes[i]) return
    if (score) doc.nodes[i].score = clone(score)
    else delete doc.nodes[i].score
  })
  doc.date = Date.now()
}

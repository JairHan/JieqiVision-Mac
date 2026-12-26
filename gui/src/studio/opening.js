import {
  keyOf,
  legal,
  notation,
  parseMove,
  readFen,
  validate,
} from './position.js'
import { mirror } from './records.js'
import { lineOf, stateOf } from './notation.js'
import { bookRows, addBook } from './library.js'

const cleanCopy = (x) => JSON.parse(JSON.stringify(x))
export const mirrorMove = (m) =>
  m.replace(/[a-i]/g, (c) => String.fromCharCode(202 - c.charCodeAt(0)))
const positive = (n) => Math.min(1e7, Math.max(0, Math.floor(Number(n) || 0)))
const stats = ['won', 'lost', 'draw', 'unknown']

export function libraryV3(legacy = {}) {
  return {
    version: 1,
    manual: legacy,
    banks: [],
    ledger: [],
    bans: {},
    manualFirst: true,
  }
}
export function parseBank(input, preferred = 'xiangqi') {
  if (!input || typeof input !== 'object') throw Error('开局库格式不正确')
  const items = {},
    reason = []
  const pairs = Array.isArray(input)
    ? input.map((r) => [r?.fen || r?.key, r?.moves])
    : Object.entries(input)
  for (const [k, rows] of pairs) {
    try {
      const key = String(k || '')
      const match = key.match(/^(jieqi|xiangqi) (.*)$/)
      const p = readFen(
        match ? match[2] : key,
        match ? match[1] : /[xX]/.test(key) ? 'jieqi' : preferred,
      )
      const err = validate(p)
      if (err || !Array.isArray(rows)) throw Error(err || '没有着法列表')
      for (const record of rows) {
        if (record.allowed === false) continue
        const m = record.move || record.uci_move
        addBook(
          items,
          p,
          m,
          record.title || record.comment,
          record.priority ?? 1,
        )
        const row = items[keyOf(p)][0]
        for (const k of stats) row[k] = positive(record[k])
      }
    } catch (err) {
      reason.push(err.message || '无效条目')
    }
  }
  return { items, reason }
}

function localLines(store, p, prefs) {
  const key = keyOf(p),
    opposite = mirror(p),
    other = keyOf(opposite)
  const rows = new Map()
  function visit(name, items, own = true) {
    for (const flipped of prefs.mirrorBook ? [false, true] : [false]) {
      const k = flipped ? other : key
      for (const row of items[k] || []) {
        const move = flipped ? mirrorMove(row.move) : row.move
        if (!/^[a-i]\d[a-i]\d$/.test(move) || !legal(p, ...parseMove(move)))
          continue
        if (!own && rows.has(move)) continue
        if (!rows.has(move))
          rows.set(move, {
            move,
            label: notation(p, move),
            title: row.title,
            own,
            priority: row.priority || 0,
            origins: [],
            won: 0,
            lost: 0,
            draw: 0,
            unknown: 0,
          })
        const item = rows.get(move)
        if (item.origins.some((r) => r.name === name)) continue
        item.origins.push({ name, flipped, priority: row.priority || 0 })
        // 多库可能包含同一批棋谱。采用最高顺位库的计数，其他来源单列，避免重复累加胜率。
        for (const k of stats) {
          const amount = positive(row[k])
          if (item.origins.length === 1) item[k] = amount
          item.origins.at(-1)[k] = amount
        }
      }
    }
  }
  if (store.manualFirst !== false) visit('自选库', store.manual)
  for (const bank of store.banks) if (bank.enabled) visit(bank.name, bank.items)
  if (store.manualFirst === false) visit('自选库', store.manual)
  const starter = bookRows(p, {})
  if (starter.length) visit('常见开局', { [key]: starter }, false)
  return [...rows.values()].map((item) => {
    item.samples = item.won + item.lost + item.draw
    item.winRate = item.samples
      ? (item.won + 0.5 * item.draw) / item.samples
      : null
    item.banned = !!store.bans[key]?.includes(item.move)
    item.eligible =
      item.own &&
      item.priority > 0 &&
      !item.banned &&
      item.samples >= (prefs.minGames || 0) &&
      (!prefs.bookSide ||
        prefs.bookSide === 'both' ||
        prefs.bookSide === p.turn)
    item.reason = item.banned
      ? '已禁用'
      : !item.own
        ? '仅供参考'
        : !item.priority
          ? '权重为零'
          : item.samples < (prefs.minGames || 0)
            ? '样本量不足'
            : !item.eligible
              ? '当前执子方未启用'
              : '可用于本地电脑'
    return item
  })
}
function sortRows(a, b, sort) {
  return (
    (sort === 'rate'
      ? (b.winRate ?? -1) - (a.winRate ?? -1)
      : sort === 'samples'
        ? b.samples - a.samples
        : 0) ||
    b.priority - a.priority ||
    b.samples - a.samples ||
    Number(a.origins[0].flipped) - Number(b.origins[0].flipped) ||
    a.move.localeCompare(b.move)
  )
}
export function lookup(store, p, prefs = {}) {
  return localLines(store, p, prefs).sort((a, b) =>
    sortRows(a, b, prefs.bookSort),
  )
}
export function chooseOpening(rows, policy = 'priority', random = Math.random) {
  // 选着不依赖当前表格的排序。连线模块不调用本函数，书着不能签发窗口控制票据。
  const candidates = rows
    .filter((x) => x.eligible)
    .sort((a, b) => sortRows(a, b, policy))
  if (policy !== 'weighted' || !candidates.length) return candidates[0]
  let pick = random() * candidates.reduce((n, r) => n + r.priority, 0)
  return candidates.find((r) => (pick -= r.priority) < 0) || candidates.at(-1)
}

export function planBooks(store, docs, scope = {}) {
  const next = cleanCopy(store),
    manual = next.manual
  const stats = {
    added: 0,
    updated: 0,
    duplicate: 0,
    omitted: 0,
    games: 0,
    errors: [],
    examples: [],
  }
  const first = positive(scope.first) || 1,
    last = positive(scope.last) || 30
  if (first > last) throw Error('起始手不能大于结束手')
  const ledger = new Map(next.ledger.map(([sig, ids]) => [sig, new Set(ids)]))
  for (const doc of docs) {
    const changes = []
    const identity = [
      doc.variant,
      doc.nodes[0].fen,
      doc.nodes
        .slice(1)
        .map((x) => [x.parent, x.move, x.reveal, x.capture].join(','))
        .join(';'),
    ].join('|')
    const seen = ledger.get(identity) || new Set()
    try {
      const ids = scope.variations ? doc.nodes.map((_, i) => i) : lineOf(doc)
      const depth = new Map([[0, 0]])
      for (const id of ids.slice(1)) {
        const node = doc.nodes[id]
        const ply = depth.get(node.parent) + (node.pair ? 2 : 1)
        depth.set(id, ply)
        if (ply < first || ply > last || !node.move || node.pair) continue
        const p = stateOf(doc, node.parent)
        if (scope.side && scope.side !== 'both' && scope.side !== p.turn)
          continue
        if (!legal(p, ...parseMove(node.move)))
          throw Error('第 ' + ply + ' 手不合法')
        const ownLine = doc.nodes[node.parent].children[0] === id
        // 不把实战胜负记在分析分支上。
        const regular =
          ownLine &&
          (!scope.variations || (node.source !== 'pv' && isMain(doc, id)))
        const result = regular ? doc.result : '*'
        if (result === '*' && scope.skipUnknown) {
          stats.omitted++
          continue
        }
        const metric =
          result === '*'
            ? 'unknown'
            : result === '1/2-1/2'
              ? 'draw'
              : (result === '1-0') === (p.turn === 'red')
                ? 'won'
                : 'lost'
        changes.push({ p, move: node.move, metric, key: keyOf(p), id })
      }
      if (!changes.length) {
        stats.omitted++
        continue
      }
      let changed = false
      for (const change of changes) {
        const { p, move, metric, key, id } = change
        if (seen.has(id)) {
          stats.duplicate++
          continue
        }
        const list = (manual[key] ||= [])
        let item = list.find((r) => r.move === move)
        if (!item) {
          item = { move, title: '棋谱统计', priority: 1 }
          list.push(item)
          stats.added++
        } else stats.updated++
        item[metric] = positive(item[metric]) + 1
        if (stats.examples.length < 4)
          stats.examples.push({ label: notation(p, move), metric })
        changed = true
        seen.add(id)
      }
      if (changed) {
        stats.games++
        ledger.set(identity, seen)
      }
    } catch (e) {
      stats.errors.push(String(e.message))
    }
  }
  next.ledger = Array.from(ledger, ([key, ids]) => [key, [...ids]])
  return { next, stats }
}
function isMain(doc, i) {
  while (i) {
    const parent = doc.nodes[i].parent
    if (doc.nodes[parent].children[0] !== i) return false
    i = parent
  }
  return true
}
export function updateEntry(state, p, values) {
  const next = cleanCopy(state),
    k = keyOf(p),
    m = values.move.trim().toLowerCase()
  const previous = next.manual[k]?.find((r) => r.move === m)
  addBook(next.manual, p, m, values.title, values.priority)
  if (previous)
    for (const key of stats)
      if (previous[key]) next.manual[k][0][key] = previous[key]
  return next
}

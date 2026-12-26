import { asMove, keyOf, legal, notation, parseMove, toFen } from './position.js'
import { mirror } from './records.js'
import { mirrorMove, parseBank } from './opening.js'

// XQB 1 公开格式见 github.com/fisherfan/xqbook 。先把行棋者归一到下方，再选左右唯一方向。
// 每个空点占 1 位，有子交点占 5 位。索引属于棋盘编码，无需读完整个库。
export function xqbKey(position) {
  if (position.variant !== 'xiangqi') throw Error('XQB 1 仅支持普通象棋')
  const rotated = position.turn === 'black'
  const grid = rotated ? position.cells.slice().reverse() : position.cells
  const entries = grid.map((c) => {
    if (c === '.') return -1
    const value = ' RNBAKCP rnbakcp'.indexOf(c)
    if (value <= 0) throw Error('XQB 无法编码暗子')
    return rotated ? value ^ 8 : value
  })
  const other = mirror({ cells: entries }).cells
  const index = entries.findIndex((v, i) => v !== other[i])
  const reflected = index >= 0 && entries[index] < other[index]
  const bytes = []
  let data = 0,
    used = 0
  for (const k of reflected ? other : entries) {
    const width = k < 0 ? 1 : 5
    data = data * (1 << width) + (k < 0 ? 0 : 16 + k)
    used += width
    if (used >= 8) {
      used -= 8
      bytes.push(data >> used)
      data &= (1 << used) - 1
    }
  }
  if (used) bytes.push(data << (8 - used))
  return { key: btoa(String.fromCharCode(...bytes)), rotated, reflected }
}
export function xqbMove(n, orientation) {
  if (!Number.isInteger(n) || n < 0 || n > 65535) return ''
  const point = (word) => {
    const r = word >> 4,
      c = word & 15
    if (r > 9 || c > 8) return -1
    const i = r * 9 + (orientation.reflected ? 8 - c : c)
    return orientation.rotated ? 89 - i : i
  }
  const a = point(n >> 8),
    b = point(n & 255)
  return a < 0 || b < 0 ? '' : asMove(a, b)
}
export function dbQuery(p) {
  const fen = toFen(p),
    full = keyOf(p)
  const base = fen.split(' ').slice(0, 4).join(' ')
  const terms = new Set([full, fen, base, base + ' 0 1', p.variant + ' ' + fen])
  if (p.variant === 'xiangqi') {
    const reduced = fen.split(' ').slice(0, 2).join(' ')
    terms.add(reduced)
    if (p.turn === 'red') terms.add(reduced.replace(/ w$/, ' r'))
  }
  return {
    variant: p.variant,
    terms: [...terms],
    ...(p.variant === 'xiangqi' ? xqbKey(p) : {}),
  }
}
export function dbRows(p, result, orientation, horizontal = false) {
  const rows = []
  for (const item of result.rows || []) {
    const text =
      result.format === 'XQB 1'
        ? xqbMove(item.move, orientation)
        : String(item.move || '')
            .trim()
            .replace('-', '')
            .toLowerCase()
    const move = horizontal ? mirrorMove(text) : text
    if (
      !/^[a-i]\d[a-i]\d$/.test(move) ||
      !legal(p, ...parseMove(move)) ||
      rows.some((r) => r.move === move)
    )
      continue
    const score = Number.isFinite(item.score) ? item.score : 0
    rows.push({
      ...item,
      move,
      priority: Math.min(99, Math.max(1, score)),
      title: item.memo || result.format,
      score,
    })
  }
  return rows
}
const scalar = (x) =>
  x !== null && x !== '' && x !== undefined && Number.isFinite(Number(x))
    ? Number(x)
    : null
export function parseCloud(p, raw) {
  const body = String(raw || '')
    .replaceAll('\0', '')
    .trim()
  if (['unknown', 'nobestmove', 'checkmate', 'stalemate', ''].includes(body))
    return []
  if (/invalid board/i.test(body)) throw Error('服务不接受这一局面')
  let entries
  if (body.startsWith('[') || body.startsWith('{')) {
    const data = JSON.parse(body)
    entries = Array.isArray(data) ? data : data.moves || data.rows
    if (!Array.isArray(entries)) throw Error('云库数据格式不正确')
  } else {
    if (!body.includes('move:')) throw Error('云库未返回棋谱数据')
    entries = body.split('|').map((t) =>
      Object.fromEntries(
        t.split(',').map((s) => {
          const colon = s.indexOf(':')
          return [s.slice(0, colon).trim(), s.slice(colon + 1).trim()]
        }),
      ),
    )
  }
  const rows = []
  for (const r of entries.slice(0, 256)) {
    const move = String(r?.move || r?.uci_move || '').trim()
    if (
      !/^[a-i]\d[a-i]\d$/.test(move) ||
      !legal(p, ...parseMove(move)) ||
      rows.some((x) => x.move === move)
    )
      continue
    const score = scalar(r.score),
      rank = scalar(r.rank)
    if (score === null && !(rank > 0)) continue
    rows.push({
      move,
      label: notation(p, move),
      score,
      rank,
      win: scalar(r.winrate),
      draw: scalar(r.drawrate),
      loss: scalar(r.lossrate),
      note: String(r.note || '').slice(0, 96),
    })
  }
  return rows.sort(
    (a, b) =>
      (b.rank || 0) - (a.rank || 0) ||
      (b.score ?? -Infinity) - (a.score ?? -Infinity),
  )
}

function fields(text, sep) {
  const rows = []
  let quoted = false,
    cell = '',
    row = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\n')) {
      row.push(cell.trim())
      cell = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else if (c !== '\r') cell += c
  }
  if (quoted) throw Error('表格的引号没有闭合')
  if (row.length || cell) rows.push([...row, cell.trim()])
  return rows
}
export function parseBookText(text, preferred = 'xiangqi') {
  const body = text.trim().replace(/^\uFEFF/, '')
  if (!body) throw Error('文件内容为空')
  const items = [],
    reason = []
  if (body.startsWith('{') || body.startsWith('[')) {
    let data
    try {
      data = JSON.parse(body)
    } catch {
      data = body
        .split(/\r?\n/)
        .filter(Boolean)
        .map((row) => JSON.parse(row))
    }
    if (data?.fen && (data.move || data.moves)) data = [data]
    if (Array.isArray(data) && Array.isArray(data[0]))
      data = data.map(([key, moves]) => ({ key, moves }))
    if (Array.isArray(data) && data[0]?.move)
      data = data.map((r) => ({ fen: r.fen || r.position, moves: [r] }))
    return parseBank(data.items || data, preferred)
  }
  const lines = body
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
  const first = lines[0] || ''
  const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : ''
  const add = (
    fen,
    move,
    priority = 1,
    title = '',
    won = 0,
    draw = 0,
    lost = 0,
  ) => {
    if (!fen || !move) {
      reason.push('缺少局面或着法')
      return
    }
    items.push({
      fen,
      moves: [
        {
          move: move.toLowerCase().replace('-', ''),
          priority,
          title,
          won,
          draw,
          lost,
        },
      ],
    })
  }
  if (sep) {
    const rows = fields(lines.join('\n'), sep)
    const head = rows[0].map((f) => f.toLowerCase())
    const names = [
      ['fen', 'key', 'position', '局面', '棋盘'],
      ['move', 'uci', 'iccs', 'uci_move', '着法', '走法'],
      ['priority', 'weight', 'score', '优先级', '分值', '权重'],
      ['title', 'memo', 'comment', '备注', '评注'],
      ['win', 'wins', 'won', '胜'],
      ['draw', 'draws', '和'],
      ['lost', 'loss', 'losses', '负'],
    ]
    const ids = names.map((opts) => head.findIndex((h) => opts.includes(h)))
    if (ids[0] >= 0 && ids[1] >= 0) rows.shift()
    else ids.forEach((_, i) => (ids[i] = i))
    for (const r of rows) add(...ids.map((k) => r[k]))
  } else
    for (const line of lines) {
      // 无表头文本允许「局面 着法 权重 备注」，也可用公开的 bm/最佳着法写法逐行列出。
      const m = line
        .trim()
        .match(
          /^(.*?)\s+(?:bm\s+)?([a-i]\d-?[a-i]\d)(?=\s|;|$)(?:\s+(-?\d+))?(.*)$/i,
        )
      if (!m) {
        reason.push('无法识别的局面行')
        continue
      }
      add(m[1], m[2], m[3] || 1, m[4].replace(/^\s*;?\s*/, ''))
    }
  const parsed = parseBank(items, preferred)
  return { items: parsed.items, reason: [...reason, ...parsed.reason] }
}

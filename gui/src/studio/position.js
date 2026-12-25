// 棋盘内部始终以红方在下存放。翻转只改变视图坐标，连线、棋谱、引擎统一用 ICCS 坐标。
export const STANDARD =
  'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR'
export const HIDDEN =
  'xxxxkxxxx/9/1x5x1/x1x1x1x1x/9/9/X1X1X1X1X/1X5X1/9/XXXXKXXXX'
export const names = {
  R: '车',
  N: '马',
  B: '相',
  A: '仕',
  K: '帅',
  C: '炮',
  P: '兵',
  r: '车',
  n: '马',
  b: '象',
  a: '士',
  k: '将',
  c: '砲',
  p: '卒',
  X: '暗',
  x: '暗',
}
export const stock = {
  R: 2,
  N: 2,
  B: 2,
  A: 2,
  C: 2,
  P: 5,
  r: 2,
  n: 2,
  b: 2,
  a: 2,
  c: 2,
  p: 5,
}
export const poolOrder = 'RNBACP'
export const sides = ['red', 'black']
export const side = (c) =>
  !c || c === '.' ? '' : c.toUpperCase() === c ? 'red' : 'black'
export const opp = (s) => (s === 'red' ? 'black' : 'red')
export const colorize = (c, s) =>
  s === 'red' ? c.toUpperCase() : c.toLowerCase()
export const team = (s) =>
  s === 'red' ? '红方' : s === 'black' ? '黑方' : '待定'
export const hidden = (c) => c === 'X' || c === 'x'
export const row = (i) => Math.floor(i / 9)
export const col = (i) => i % 9
export const coord = (i) => String.fromCharCode(97 + col(i)) + (9 - row(i))
export const indexOf = (sq) =>
  /^[a-i][0-9]$/.test(sq) ? (9 - Number(sq[1])) * 9 + sq.charCodeAt(0) - 97 : -1
export const parseMove = (m) => [
  indexOf(m?.slice(0, 2)),
  indexOf(m?.slice(2, 4)),
]
export const asMove = (from, to) => coord(from) + coord(to)
export const atView = (i, flipped) => (flipped ? 89 - i : i)
export const modeTitle = (mode) => (mode === 'xiangqi' ? '象棋' : '揭棋')
export const sumPool = (pool, s) =>
  Object.entries(pool).reduce((n, [c, k]) => n + (side(c) === s ? k : 0), 0)
export const darkCount = (cells, s) =>
  cells.filter((c) => c === colorize('X', s)).length
export const countPieces = (cells) =>
  cells.reduce((a, c) => a + Number(c !== '.'), 0)
export function unpack(board) {
  const rows = board
    .replace(/[eh]/gi, (c) => ({ e: 'b', h: 'n', E: 'B', H: 'N' })[c])
    .split('/')
  if (rows.length !== 10) throw Error('棋盘需要 10 行')
  return rows.flatMap((r, i) => {
    const a = r.replace(/[1-9]/g, (k) => '.'.repeat(+k))
    if (a.length !== 9 || /[^.rnbakcpRNBKACPxX]/.test(a))
      throw Error('第 ' + (i + 1) + ' 行不符合象棋格式')
    return [...a]
  })
}
export function pack(cells) {
  return Array.from({ length: 10 }, (_, r) =>
    cells
      .slice(r * 9, r * 9 + 9)
      .join('')
      .replace(/\.+/g, (s) => String(s.length)),
  ).join('/')
}
const roles = unpack(STANDARD)
const backs = unpack(HIDDEN)
export const homeRole = (i) => roles[i]
export const homeBack = (i) => backs[i]
export const roleAt = (cells, i) => (hidden(cells[i]) ? roles[i] : cells[i])
export const palace = (s, i) =>
  col(i) >= 3 && col(i) <= 5 && (s === 'red' ? row(i) >= 7 : row(i) <= 2)
export const ourBank = (s, i) => (s === 'red' ? row(i) >= 5 : row(i) < 5)
export const keys = (s) => [...poolOrder].map((c) => colorize(c, s))
function parseCounts(t) {
  const counts = {}
  if (!t || t === '-') return counts
  if (!/^(?:[rnabcpRNABCP][0-5])+$/.test(t)) throw Error('暗子池格式有误')
  for (const [k, n] of t.match(/../g)) {
    if (k in counts || +n > stock[k]) throw Error('暗子池数量异常')
    counts[k] = +n
  }
  return counts
}
export function stringifyPool(pool) {
  return (
    Object.keys(stock)
      .map((c) => (pool[c] ? c + pool[c] : ''))
      .join('') || '-'
  )
}
export function estimatePool(cells, known = {}) {
  const pool = {}
  for (const k of Object.keys(stock)) {
    if (darkCount(cells, side(k)))
      pool[k] = Math.max(
        0,
        stock[k] - cells.filter((c) => c === k).length - (known[k] || 0),
      )
  }
  return pool
}
export function initial(variant = 'jieqi') {
  return {
    variant,
    cells: unpack(variant === 'xiangqi' ? STANDARD : HIDDEN),
    turn: 'red',
    pool: variant === 'xiangqi' ? {} : { ...stock },
    captured: {},
    half: 0,
    full: 1,
  }
}
export function isStart(p) {
  return pack(p.cells) === (p.variant === 'xiangqi' ? STANDARD : HIDDEN)
}
export function toFen(p) {
  return [
    pack(p.cells),
    p.turn === 'black' ? 'b' : 'w',
    stringifyPool(p.pool),
    stringifyPool(p.captured),
    p.half || 0,
    p.full || 1,
  ].join(' ')
}
export function readFen(str, variant = '') {
  if (typeof str !== 'string' || str.length > 470)
    throw Error('请输入一条有效 FEN')
  let [board, turn, bag, taken, half, full, last] = str.trim().split(/\s+/)
  const cells = unpack(board)
  // 兼容旧版的「棋盘 暗子池 行棋方 - - 半回合 回合」及常见的 r 先手记法。
  if (
    !['w', 'b', 'r', undefined].includes(turn) &&
    ['w', 'b', 'r'].includes(bag)
  ) {
    ;[turn, bag, taken, half, full] = [bag, turn, '-', full, last]
  } else if (last && /[rnbacp]/i.test(last)) {
    bag = last
  } else if (full === undefined && taken !== undefined && /^\d+$/.test(taken)) {
    ;[full, half, taken] = [half, taken, '-']
  }
  if (turn !== undefined && !['r', 'b', 'w'].includes(turn))
    throw Error('行棋方应为 w 或 b')
  const dark = cells.some(hidden)
  const type =
    variant ||
    (dark || (bag && bag !== '-') || (taken && taken !== '-')
      ? 'jieqi'
      : 'xiangqi')
  if (
    type === 'xiangqi' &&
    (dark || (bag && bag !== '-') || (taken && taken !== '-'))
  )
    throw Error('暗子局面请切至揭棋模式')
  const captured = parseCounts(taken)
  const pool =
    dark && (!bag || bag === '-')
      ? estimatePool(cells, captured)
      : parseCounts(bag)
  const p = {
    variant: type,
    cells,
    turn: turn === 'b' ? 'black' : 'red',
    pool,
    captured,
    half: Number(half ?? 0),
    full: Number(full ?? 1),
  }
  if (p.full === 0) p.full = 1
  if ([p.half, p.full].some((n) => !Number.isInteger(n) || n < 0 || n > 99999))
    throw Error('回合计数不正确')
  return p
}
export const keyOf = (p) =>
  p.variant + ' ' + toFen(p).split(' ').slice(0, 4).join(' ')
export function validate(p, { strict = true } = {}) {
  if (
    !p ||
    !['jieqi', 'xiangqi'].includes(p.variant) ||
    !sides.includes(p.turn) ||
    p.cells?.length !== 90
  )
    return '局面不完整'
  const counts = {}
  for (const [i, c] of p.cells.entries()) {
    if (c === '.') continue
    if (!names[c]) return '存在未知棋子'
    const s = side(c),
      r = c.toUpperCase()
    counts[c] = (counts[c] || 0) + 1
    if (hidden(c) && (p.variant !== 'jieqi' || backs[i] !== c))
      return coord(i) + ' 不是该方暗子起始格'
    if (r === 'K' && !palace(s, i)) return '将帅须在各自九宫内'
    if (p.variant === 'xiangqi') {
      const idx = s === 'red' ? 89 - i : i
      if (r === 'A' && ![3, 5, 13, 21, 23].includes(idx))
        return '仕士必须在九宫斜线上'
      if (r === 'B' && ![2, 6, 18, 22, 26, 38, 42].includes(idx))
        return '相象须在本方合法象位'
      if (r === 'P' && (idx < 27 || (idx < 45 && col(idx) % 2)))
        return '兵卒未过河时须在原路前进'
    }
  }
  if (counts.K !== 1 || counts.k !== 1) return '请各放一枚将和帅'
  for (const c of Object.keys(stock)) {
    const rem = p.pool?.[c] || 0,
      used = p.captured?.[c] || 0
    if (
      [rem, used].some((n) => !Number.isInteger(n) || n < 0) ||
      (counts[c] || 0) + rem + used > stock[c]
    )
      return team(side(c)) + names[c] + ' 数量超限'
    if (p.variant === 'xiangqi' && (rem || used)) return '普通象棋不含暗子'
  }
  for (const s of sides) {
    if (darkCount(p.cells, s) > sumPool(p.pool, s))
      return team(s) + '暗子池不足'
    if (p.cells.filter((c) => side(c) === s).length > 16)
      return team(s) + '棋子过多'
  }
  if (facing(p.cells)) return '将帅不能照面'
  if (strict && inCheck(p, opp(p.turn)))
    return '非行棋方正被将军，请切换行棋方或调整棋子'
  return ''
}
function clearCount(cells, a, b) {
  const delta = row(a) === row(b) ? 1 : 9
  let n = 0
  for (let i = Math.min(a, b) + delta; i < Math.max(a, b); i += delta)
    if (cells[i] !== '.') n++
  return n
}
export function facing(cells) {
  const a = cells.indexOf('K'),
    b = cells.indexOf('k')
  return a >= 0 && b >= 0 && col(a) === col(b) && !clearCount(cells, a, b)
}
export function attacks(p, a, b) {
  if (a === b || b < 0 || b > 89 || a < 0 || a > 89) return false
  const v = p.cells,
    c = v[a],
    s = side(c)
  if (!s) return false
  const dy = row(b) - row(a),
    dx = col(b) - col(a),
    y = Math.abs(dy),
    x = Math.abs(dx)
  const classic = p.variant === 'xiangqi'
  switch (roleAt(v, a).toUpperCase()) {
    case 'K':
      return x + y === 1 && palace(s, b)
    case 'A':
      return x === 1 && y === 1 && (!(classic || hidden(c)) || palace(s, b))
    case 'B':
      return (
        x === 2 &&
        y === 2 &&
        v[(a + b) / 2] === '.' &&
        (!classic || ourBank(s, b))
      )
    case 'N':
      return (
        x * y === 2 &&
        v[a + (x === 2 ? Math.sign(dx) : Math.sign(dy) * 9)] === '.'
      )
    case 'R':
      return (!x || !y) && !clearCount(v, a, b)
    case 'C':
      return (!x || !y) && clearCount(v, a, b) === (v[b] === '.' ? 0 : 1)
    case 'P':
      return (
        (!x && dy === (s === 'red' ? -1 : 1)) ||
        (!y && x === 1 && !ourBank(s, a))
      )
    default:
      return false
  }
}
export function inCheck(p, s = p.turn) {
  const i = p.cells.indexOf(colorize('K', s))
  if (i < 0 || facing(p.cells)) return true
  for (let j = 0; j < 90; j++)
    if (side(p.cells[j]) === opp(s) && attacks(p, j, i)) return true
  return false
}
export function legal(p, a, b) {
  const cells = p.cells,
    c = cells[a],
    t = cells[b]
  if (
    !t ||
    side(c) !== p.turn ||
    side(t) === p.turn ||
    t.toUpperCase() === 'K' ||
    !attacks(p, a, b)
  )
    return false
  // 对己方将帅的安全性只取决于落点是否被占，翻开后的具体棋种不改变此检查。
  const after = cells.slice()
  after[a] = '.'
  after[b] = roleAt(cells, a)
  return !inCheck({ ...p, cells: after }, p.turn)
}
export function destinations(p, a) {
  const res = []
  if (side(p.cells[a]) === p.turn)
    for (let b = 0; b < 90; b++) if (legal(p, a, b)) res.push(b)
  return res
}
export function moves(p) {
  const out = []
  for (let i = 0; i < 90; i++)
    if (side(p.cells[i]) === p.turn)
      for (const j of destinations(p, i)) out.push(asMove(i, j))
  return out
}
export function hasMove(p) {
  for (let i = 0; i < 90; i++)
    if (side(p.cells[i]) === p.turn)
      for (let j = 0; j < 90; j++) if (legal(p, i, j)) return true
  return false
}
export function choices(pool, s) {
  return keys(s).filter((c) => pool[c] > 0)
}
export function drawPiece(pool, s, random = Math.random) {
  const n = sumPool(pool, s)
  if (n < 1) throw Error('暗子池不足')
  let idx = Math.floor(random() * n)
  for (const c of choices(pool, s)) {
    idx -= pool[c]
    if (idx < 0) return c
  }
}
// 已知翻子和确认的暗吃才从池中扣除。投屏没有透露被吃暗子的身份时保留未知量。
export function advance(p, m, reveal = '', capture = '', check = true) {
  const [from, to] = parseMove(m)
  if (check && !legal(p, from, to)) throw Error('这步棋不合法')
  const moving = p.cells[from],
    taken = p.cells[to]
  const next = {
    ...p,
    cells: p.cells.slice(),
    turn: opp(p.turn),
    pool: { ...p.pool },
    captured: { ...p.captured },
    half: taken === '.' ? (p.half || 0) + 1 : 0,
    full: (p.full || 1) + Number(p.turn === 'black'),
  }
  if (hidden(moving)) {
    if (side(reveal) !== p.turn || !(next.pool[reveal] > 0))
      throw Error('翻出的棋子与暗子池不符')
    next.pool[reveal]--
  } else if (reveal) throw Error('明子无法再次翻开')
  if (capture) {
    if (
      !hidden(taken) ||
      side(capture) !== opp(p.turn) ||
      !(next.pool[capture] > 0)
    )
      throw Error('吃暗记录不合法')
    next.pool[capture]--
    next.captured[capture] = (next.captured[capture] || 0) + 1
  }
  next.cells[from] = '.'
  next.cells[to] = reveal || moving
  for (const s of sides) {
    if (!darkCount(next.cells, s)) for (const c of keys(s)) delete next.pool[c]
  }
  return next
}
export const digits = '零一二三四五六七八九'
export function notation(p, m, reveal = '') {
  const [i, j] = parseMove(m)
  if (i < 0 || j < 0 || !side(p.cells[i])) return m
  const s = side(p.cells[i]),
    red = s === 'red',
    role = roleAt(p.cells, i),
    name = names[role]
  const num = (n) => (red ? digits[n] : String(n))
  const file = (n) => num(red ? 9 - col(n) : 1 + col(n))
  const line = p.cells
    .map((c, n) =>
      c !== '.' && col(n) === col(i) && roleAt(p.cells, n) === role ? n : -1,
    )
    .filter((n) => n >= 0)
  if (!red) line.reverse()
  let src = name + file(i)
  if (line.length > 1) {
    const order = line.indexOf(i)
    const prefix =
      line.length === 2
        ? ['前', '后'][order]
        : line.length === 3
          ? ['前', '中', '后'][order]
          : order === 0
            ? '前'
            : order === line.length - 1
              ? '后'
              : num(order + 1)
    src = prefix + name
  }
  const flat = row(i) === row(j),
    forward = red ? j < i : j > i
  return (
    src +
    (flat ? '平' : forward ? '进' : '退') +
    (flat || col(i) !== col(j) ? file(j) : num(Math.abs(row(j) - row(i)))) +
    (reveal ? '·' + names[reveal] : '')
  )
}
export function pvText(p, sequence, n = 10) {
  const out = []
  for (const m of sequence.slice(0, n)) {
    const [a, b] = parseMove(m)
    if (!legal(p, a, b)) break
    out.push(notation(p, m))
    if (hidden(p.cells[a])) break
    p = advance(p, m)
  }
  return out.join('  ')
}

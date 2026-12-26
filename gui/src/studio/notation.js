import { metadataOf, safeScore } from './records.js'
import {
  initial,
  readFen,
  toFen,
  validate,
  side,
  opp,
  roleAt,
  col,
  row,
  pack,
  hidden,
  notation,
  legal,
  moves,
  advance,
  choices,
  keys,
  darkCount,
  parseMove,
  modeTitle,
} from './position.js'
import { reconcile } from './continuity.js'

const stamp = () =>
  Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
export function documentFor(p, title = '') {
  return {
    // 棋谱格式独立于产品名，旧版本也能读取棋眸保存的棋谱。
    format: 'JieqiVision/2',
    id: stamp(),
    variant: p.variant,
    title: title || modeTitle(p.variant) + '对局',
    date: Date.now(),
    players: { red: '红方', black: '黑方' },
    result: '*',
    nodes: [
      {
        parent: -1,
        children: [],
        fen: toFen(p),
        label: '初始局面',
        comment: '',
        mark: '',
        source: 'root',
      },
    ],
    cursor: 0,
  }
}
export function stateOf(doc, i = doc.cursor) {
  return readFen(doc.nodes[i].fen, doc.variant)
}
export function pathTo(doc, i = doc.cursor) {
  const path = []
  while (i >= 0 && path.length <= doc.nodes.length) {
    path.push(i)
    i = doc.nodes[i].parent
  }
  return path.reverse()
}
export function lineOf(doc) {
  const list = pathTo(doc)
  let node = doc.nodes[list.at(-1)]
  while (node?.children.length && list.length <= doc.nodes.length) {
    const n = node.children[0]
    list.push(n)
    node = doc.nodes[n]
  }
  return list
}
export function append(doc, data) {
  const parent = doc.cursor,
    old = doc.nodes[parent]
  let idx = old.children.find(
    (n) =>
      doc.nodes[n].move === data.move &&
      doc.nodes[n].pair?.uci === data.pair?.uci &&
      doc.nodes[n].fen === data.fen,
  )
  if (idx === undefined) {
    idx = doc.nodes.length
    doc.nodes.push({ parent, children: [], mark: '', comment: '', ...data })
    old.children.push(idx)
  }
  doc.cursor = idx
  doc.date = Date.now()
  return idx
}
export function recordMoves(doc, steps, source = 'manual') {
  let p = stateOf(doc),
    pending = null
  for (const step of steps) {
    const text = notation(p, step.uci, step.reveal)
    if (!step.after) {
      // 翻开的棋种没有出现在可用帧里时合并记录两步，避免制造一个虚假的中间 FEN。
      pending = {
        label: text,
        uci: step.uci,
        taken: step.taken || '.',
        capture: step.capture || '',
      }
      continue
    }
    const idx = append(doc, {
      fen: toFen(step.after),
      label: pending ? pending.label + ' · ' + text : text,
      move: step.uci,
      reveal: step.reveal || '',
      capture: step.capture || '',
      taken: step.taken || '.',
      pair: pending,
      source,
    })
    if (pending)
      doc.nodes[idx].comment = '连走两步，翻出的暗子立即被吃，身份未知。'
    p = step.after
    pending = null
  }
  return doc.cursor
}
// 合并节点的前手和回吃可能各吃一枚。断流只按两端的子数差记账，不编造着法。
export function capturesAt(doc, id) {
  const node = doc.nodes[id]
  if (node.source === 'gap' && node.parent >= 0) {
    const before = stateOf(doc, node.parent).cells
    const after = stateOf(doc, id).cells
    return ['X', 'x'].flatMap((taken) => {
      const same = (c) => side(c) === side(taken)
      const lost = before.filter(same).length - after.filter(same).length
      return Array.from({ length: lost }, () => ({
        taken,
        label: '缺步期间被吃',
      }))
    })
  }
  return [node.pair, node].filter((step) => step?.taken && step.taken !== '.')
}

// 先翻开、随即被回吃的棋子属于明吃。未看清时仅借一个占位走完两步，
// 最终恢复该方的候选池；识别到字形后按真实翻子重放，不重复扣除。
function replayNode(before, node) {
  if (!node.move) throw Error('后续存在手动调整的局面，请使用“校正暗子池”')
  if (!node.pair)
    return advance(before, node.move, node.reveal || '', node.capture || '')
  const unknown = hidden(node.taken)
  const face = unknown ? choices(before.pool, before.turn)[0] : node.taken
  const mid = advance(before, node.pair.uci, face, node.pair.capture || '')
  if (node.pair.uci.slice(2) !== node.move.slice(2))
    throw Error('回吃落点不一致')
  const after = advance(mid, node.move, node.reveal || '')
  if (unknown && darkCount(after.cells, before.turn))
    for (const c of keys(before.turn)) after.pool[c] = before.pool[c] || 0
  return after
}

// 被吃暗子的身份可由吃子栏或人工补录。修正一个节点后，后续所有分支的
// 暗子池和已吃记录都需要按新的候选池重新推算；存在无法重放的记录时整体回滚。
export function changeCapture(doc, nodeId, piece = '') {
  const source = doc.nodes[nodeId]
  if (!source || source.parent < 0 || !source.move)
    throw Error('该记录不能修改被吃暗子')
  const updated = {
    ...doc,
    nodes: doc.nodes.map((node) => ({
      ...node,
      children: [...node.children],
    })),
  }
  const node = updated.nodes[nodeId]
  const before = stateOf(updated, node.parent)
  if (node.pair) {
    if (!piece || !before.pool[piece]) throw Error('连走两步的棋子不在暗子池中')
    if (side(piece) === before.turn && hidden(node.taken)) {
      node.taken = piece
      if (node.comment === '连走两步，翻出的暗子立即被吃，身份未知。')
        node.comment = '连走两步，已从吃子栏识别翻出的棋子。'
    } else if (side(piece) !== before.turn && hidden(node.pair.taken)) {
      node.pair = { ...node.pair, capture: piece }
    } else throw Error('该连走记录没有对应暗子')
  } else {
    const [, to] = parseMove(node.move)
    if (!hidden(before.cells[to])) throw Error('这步没有吃掉暗子')
    if (
      piece &&
      (side(piece) !== opp(before.turn) || !(before.pool[piece] > 0))
    )
      throw Error('所选棋子不在可被吃的暗子池中')
    node.capture = piece || ''
  }
  const update = (id) => {
    const child = updated.nodes[id]
    const parent = stateOf(updated, child.parent)
    const fen = toFen(replayNode(parent, child))
    if (child.fen !== fen) delete child.score
    child.fen = fen
    for (const next of child.children) update(next)
  }
  update(nodeId)
  return updated
}
export function promote(doc, id) {
  const node = doc.nodes[id]
  if (!node || node.parent < 0) return
  const list = doc.nodes[node.parent].children
  list.splice(list.indexOf(id), 1)
  list.unshift(id)
}
export function prune(doc, id) {
  if (!id || !doc.nodes[id]) return
  const parent = doc.nodes[id].parent
  const deleted = new Set([id])
  const index = new Map(),
    kept = []
  for (const [i, n] of doc.nodes.entries()) {
    if (deleted.has(n.parent)) deleted.add(i)
    if (!deleted.has(i)) {
      index.set(i, kept.length)
      kept.push(n)
    }
  }
  for (const n of kept) {
    n.parent = index.get(n.parent) ?? -1
    n.children = n.children.filter((c) => index.has(c)).map((c) => index.get(c))
  }
  doc.cursor = index.get(doc.cursor) ?? index.get(parent)
  delete doc.evaluations
  doc.nodes = kept
}
export function grade(parent, node) {
  // 翻子、暗吃和识别纠正会改变已知信息，分差不能简单归咎于走子质量。
  if (
    !parent?.score ||
    !node?.score ||
    node.pair ||
    !node.move ||
    node.reveal ||
    node.capture ||
    ['x', 'X'].includes(node.taken) ||
    ['repair', 'edit', 'gap'].includes(node.source)
  )
    return null
  const red = parent.fen.split(' ')[1] === 'w'
  if (
    parent.score.model &&
    node.score.model &&
    parent.score.model !== node.score.model
  )
    return null
  const loss = Math.max(0, (parent.score.cp - node.score.cp) * (red ? 1 : -1))
  const same = parent.score.move === node.move
  const mark = same
    ? '首选'
    : loss >= 220
      ? '失误'
      : loss >= 85
        ? '疑问'
        : loss >= 35
          ? '次优'
          : '可行'
  return { loss, mark, red }
}
const noteText = (s = '') => s.replace(/[{}]/g, ' ').trim()
// WXF 将纵线按走棋方视角编号。与 ICCS 不同，前进和后退的末位有时表示路数，有时是距离。
export function wxf(p, m) {
  const [a, b] = parseMove(m),
    s = side(p.cells[a]),
    red = s === 'red'
  const role = roleAt(p.cells, a),
    file = (i) => (red ? 9 - col(i) : 1 + col(i))
  const peers = p.cells
    .map((c, i) => (col(i) === col(a) && roleAt(p.cells, i) === role ? i : -1))
    .filter((i) => i >= 0)
  if (!red) peers.reverse()
  const which = peers.indexOf(a)
  const index =
    peers.length === 1
      ? file(a)
      : which === 0
        ? '+'
        : which === peers.length - 1
          ? '-'
          : '='
  const label = role.toUpperCase().replace('N', 'H').replace('B', 'E')
  const action = row(b) === row(a) ? '.' : (red ? b < a : b > a) ? '+' : '-'
  return (
    label +
    index +
    action +
    (col(a) === col(b) ? Math.abs(row(b) - row(a)) : file(b))
  )
}
export function pgn(doc, format = 'ICCS') {
  if (doc.variant === 'jieqi' && format !== 'ICCS')
    throw Error('揭棋请使用含翻子记录的 ICCS 或 JSON')
  const root = doc.nodes[0],
    esc = (s) => String(s || '').replace(/["\\\r\n]/g, ' ')
  const meta = {
    Event: doc.title,
    Date: new Date(doc.date).toISOString().slice(0, 10).replaceAll('-', '.'),
    ...(doc.meta?.site ? { Site: doc.meta.site } : {}),
    ...(doc.meta?.round ? { Round: doc.meta.round } : {}),
    ...(doc.meta?.clock ? { TimeControl: doc.meta.clock } : {}),
    Red: doc.players.red,
    Black: doc.players.black,
    Game: doc.variant === 'jieqi' ? 'Jieqi' : 'Chinese Chess',
    Format: format,
    Result: doc.result,
    FEN: root.fen,
  }
  const tags = Object.entries(meta)
    .map(([k, v]) => '[' + k + ' "' + esc(v) + '"]')
    .join('\n')
  function branch(n, includePeers = true, depth = 0) {
    if (depth > 80) throw Error('变着层数过深，请改用 JSON 导出')
    const words = []
    while (n != null) {
      const v = doc.nodes[n],
        parent = doc.nodes[v.parent]
      if (!v.move || v.pair)
        throw Error('含校正、未知翻子或跳转的棋谱请导出完整 JSON')
      const p = readFen(parent.fen, doc.variant)
      const notationText =
        format === 'WXF'
          ? wxf(p, v.move)
          : format === 'Chinese'
            ? notation(p, v.move)
            : v.move.slice(0, 2) +
              '-' +
              v.move.slice(2) +
              (v.reveal || '') +
              (v.capture || '')
      words.push(
        String(p.full) + (p.turn === 'red' ? '.' : '...'),
        notationText + (v.mark || ''),
      )
      if (v.comment) words.push('{' + noteText(v.comment) + '}')
      if (includePeers)
        for (const peer of parent.children.slice(1))
          words.push('(' + branch(peer, false, depth + 1) + ')')
      includePeers = true
      n = v.children[0]
    }
    return words.join(' ')
  }
  return (
    tags +
    '\n\n' +
    (root.comment ? '{' + noteText(root.comment) + '} ' : '') +
    branch(root.children[0]) +
    ' ' +
    doc.result
  )
}

function parsedMove(p, word) {
  const m = word
    .replace(/[- ]/g, '')
    .match(/^([a-i]\d[a-i]\d)([RNABCP]{0,2})([!?]{0,2})$/i)
  if (!m) return null
  const uci = m[1].toLowerCase()
  if (!legal(p, ...parseMove(uci))) return null
  const reveal = [...m[2]].find((c) => side(c) === p.turn) || ''
  const capture = [...m[2]].find((c) => side(c) !== p.turn) || ''
  return { uci, reveal, capture, mark: m[3] }
}
function normalizeChinese(s) {
  const letters = '〇一二三四五六七八九'
  return s
    .normalize('NFKC')
    .replace(/[〇一二三四五六七八九]/g, (c) => letters.indexOf(c))
    .replace(/[車俥]/g, '车')
    .replace(/[馬傌]/g, '马')
    .replace(/[砲炮]/g, '炮')
    .replace(/進/g, '进')
    .replace(/後/g, '后')
    .replace(/帥/g, '帅')
    .replace(/將/g, '将')
}
function applyToken(doc, word) {
  const p = stateOf(doc)
  let step = parsedMove(p, word)
  if (!step) {
    const raw = normalizeChinese(word.replace(/[!?]+$/, ''))
    const western = raw
      .toUpperCase()
      .replace(/^N/, 'H')
      .replace(/^B/, 'E')
      .replace(/([1-9+\-=])=([1-9])$/, '$1.$2')
    const matches = moves(p).filter(
      (m) => normalizeChinese(notation(p, m)) === raw || wxf(p, m) === western,
    )
    if (matches.length === 1)
      step = { uci: matches[0], mark: word.match(/[!?]+$/)?.[0] || '' }
  }
  if (!step)
    throw Error(
      '无法还原第 ' + doc.nodes.length + ' 步「' + word.slice(0, 20) + '」',
    )
  const [a, b] = parseMove(step.uci)
  if (hidden(p.cells[a]) && !step.reveal)
    throw Error('揭棋棋谱缺少翻子信息，请使用含局面的 JSON')
  step.taken = p.cells[b]
  step.after = advance(p, step.uci, step.reveal, step.capture)
  const n = recordMoves(doc, [step], 'import')
  doc.nodes[n].mark = step.mark || ''
}
function checked(p) {
  const err = validate(p)
  if (err) throw Error(err)
  return p
}
function metadata(doc, meta) {
  doc.meta = metadataOf({
    site: meta.site || meta.Site,
    round: meta.round || meta.Round,
    clock: meta.TimeControl,
  })
  doc.title = String(meta.event || meta.Event || doc.title).slice(0, 128)
  doc.players = {
    red: String(meta.white || meta.Red || meta.White || '红方').slice(0, 60),
    black: String(meta.black || meta.Black || '黑方').slice(0, 60),
  }
  doc.result = ['1-0', '0-1', '1/2-1/2'].includes(meta.result || meta.Result)
    ? meta.result || meta.Result
    : '*'
}
// 所有导入先在独立文档校验，失败时不能覆盖当前盘面。纯文本允许 ICCS、FEN 及中文着法。
export function readText(text, preferred = 'xiangqi') {
  if (typeof text !== 'string' || !text.trim() || text.length > 6_000_000)
    throw Error('棋谱为空或超过 6 MB')
  const raw = text.trim().replace(/^\uFEFF/, '')
  if (raw.startsWith('{') && /^\{\s*"/.test(raw))
    return readDocument(JSON.parse(raw))
  const meta = {}
  let body = raw.replace(
    /\[([a-zA-Z0-9_]+)\s+"([^"\n]{0,500})"\s*\]/g,
    (_, k, v) => {
      meta[k] = v
      return ' '
    },
  )
  const fields = body
    .trim()
    .replace(/^position\s+fen\s+/i, '')
    .split(/\s+moves\s+/)
  const fen =
    meta.FEN ||
    meta.Fen ||
    (fields[0].split(/\s+/)[0].split('/').length === 10 ? fields[0] : '')
  if (fen && !meta.FEN && !meta.Fen) body = fields[1] || ''
  const variant =
    /jieqi|揭棋/i.test(meta.Game) || (fen && /[xX]/.test(fen))
      ? 'jieqi'
      : meta.Game ||
          meta.Format ||
          fen.split(' ')[0] === pack(initial('xiangqi').cells)
        ? 'xiangqi'
        : preferred
  const doc = documentFor(
    checked(fen ? readFen(fen, variant) : initial(variant)),
  )
  metadata(doc, meta)
  const stack = []
  const tokens =
    body
      .replace(/;[^\r\n]*|\/\/[^\r\n]*/g, '')
      .replace(/(^|[\s(])\d+\.{1,3}/g, '$1')
      .replace(/[,，]/g, ' ')
      .match(/\{[^}]*\}|[()]|[^\s(){}]+/g) || []
  if (tokens.length > 12000) throw Error('棋谱过长')
  for (const t of tokens) {
    if (t === '(') {
      if (doc.cursor === 0 || stack.length >= 80) throw Error('变着起点无效')
      stack.push(doc.cursor)
      doc.cursor = doc.nodes[doc.cursor].parent
    } else if (t === ')') {
      if (!stack.length) throw Error('变着括号不匹配')
      doc.cursor = stack.pop()
    } else if (t.startsWith('{'))
      doc.nodes[doc.cursor].comment = t.slice(1, -1).trim().slice(0, 4000)
    else if (['*', '1-0', '0-1', '1/2-1/2'].includes(t)) doc.result = t
    else if (!/^\$\d+$/.test(t)) applyToken(doc, t)
  }
  if (stack.length) throw Error('变着没有结束')
  if (!fen && doc.nodes.length === 1) throw Error('没有找到可用着法')
  return doc
}
export function readDocument(data) {
  if (data?.format === 'JieqiVision/2') {
    if (
      !Array.isArray(data.nodes) ||
      !data.nodes.length ||
      data.nodes.length > 10000 ||
      !['xiangqi', 'jieqi'].includes(data.variant)
    )
      throw Error('棋谱结构无效')
    const doc = documentFor(checked(readFen(data.nodes[0].fen, data.variant)))
    metadata(doc, {
      event: data.title,
      white: data.players?.red,
      black: data.players?.black,
      result: data.result,
    })
    if (
      Number.isSafeInteger(data.date) &&
      data.date > 0 &&
      data.date < 8640000000000000
    )
      doc.date = data.date
    doc.meta = metadataOf(data.meta)
    if (Array.isArray(data.evaluations))
      doc.evaluations = data.evaluations
        .filter((x) => x && Array.isArray(x.scores))
        .slice(0, 6)
        .map((x) => ({
          title: String(x.title || '评分').slice(0, 72),
          date: Number(x.date) || 0,
          model: String(x.model || '').slice(0, 32),
          ms: Number(x.ms) || 0,
          scores: x.scores.slice(0, data.nodes.length).map(safeScore),
        }))
    doc.nodes = data.nodes.map((n, i) => {
      if (
        !Number.isInteger(n.parent) ||
        n.parent >= i ||
        n.parent < (i ? 0 : -1)
      )
        throw Error('棋谱分支损坏')
      const p = checked(readFen(n.fen, data.variant))
      const item = {
        parent: n.parent,
        fen: toFen(p),
        children: [],
        comment: String(n.comment || '').slice(0, 4000),
        mark: String(n.mark || '').slice(0, 3),
        label: String(n.label || '局面').slice(0, 35),
        source: String(n.source || 'import').slice(0, 20),
      }
      if (n.move && /^[a-i]\d[a-i]\d$/.test(n.move)) {
        item.move = n.move
        for (const f of ['taken', 'reveal', 'capture'])
          item[f] = String(n[f] || '').slice(0, 1)
        if (i && n.pair && /^[a-i]\d[a-i]\d$/.test(n.pair.uci))
          item.pair = {
            uci: n.pair.uci,
            taken: readFen(data.nodes[n.parent].fen, data.variant).cells[
              parseMove(n.pair.uci)[1]
            ],
            capture: String(n.pair.capture || '').slice(0, 1),
            label: String(n.pair.label || '').slice(0, 14),
          }
      }
      if (n.score && Number.isFinite(n.score.cp))
        item.score = {
          model: String(n.score.model || '').slice(0, 32),
          cp: n.score.cp,
          mate: !!n.score.mate,
          depth: Number(n.score.depth) || 0,
          move: String(n.score.move || '').slice(0, 4),
          pv: (Array.isArray(n.score.pv) ? n.score.pv : [])
            .filter((t) => /^[a-i]\d[a-i]\d$/.test(t))
            .slice(0, 30),
        }
      if (n.bookmark) item.bookmark = true
      if (Array.isArray(n.arrows))
        item.arrows = n.arrows
          .filter(
            (a) =>
              Array.isArray(a) &&
              a.length === 2 &&
              a.every((v) => Number.isInteger(v) && v >= 0 && v < 90),
          )
          .slice(0, 24)
      return item
    })
    for (let i = 1; i < doc.nodes.length; i++)
      doc.nodes[doc.nodes[i].parent].children.push(i)
    for (const [i, n] of doc.nodes.entries()) {
      const first = data.nodes[i].children?.[0]
      if (n.children.includes(first)) promote(doc, first)
    }
    doc.cursor =
      Number.isInteger(data.cursor) && doc.nodes[data.cursor]
        ? data.cursor
        : doc.nodes.length - 1
    return doc
  }
  const meta = data?.metadata
  if (!meta || !Array.isArray(data.moves) || data.moves.length > 10000)
    throw Error('不支持的棋谱格式')
  const p = checked(
    readFen(
      meta.initialFen ||
        (!data.moves.length && meta.currentFen) ||
        toFen(initial('jieqi')),
    ),
  )
  const doc = documentFor(p)
  metadata(doc, meta)
  doc.nodes[0].comment = String(meta.openingComment || '')
  for (const node of data.moves) {
    const prev = stateOf(doc)
    let target = node.fen ? readFen(node.fen, p.variant) : null
    const steps = target && reconcile(prev, { cells: target.cells })?.steps
    if (steps) {
      steps[steps.length - 1].after = checked(target)
      recordMoves(doc, steps, 'import')
    } else if (node.type === 'adjust' && target)
      append(doc, {
        fen: toFen(checked(target)),
        label: '暗子调整',
        source: 'edit',
      })
    else applyToken(doc, String(node.data))
    doc.nodes[doc.cursor].comment = String(node.comment || '')
    doc.nodes[doc.cursor].mark = String(node.annotation || '')
  }
  return doc
}

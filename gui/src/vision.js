import { distinguish } from './pieceEvidence.js'
// 棋盘网络按阵营分类，字形网络按本地 ONNX 文件中的元数据排列，顺序不能互用。
const labels = '-----acrbknp' + 'x'.repeat(15) + 'ACRBKNP'
const glyphs = 'ARNPKCB'
const initial =
  'xxxxkxxxx.........' +
  '.x.....x.' +
  'x.x.x.x.x' +
  '.'.repeat(18) +
  'X.X.X.X.X' +
  '.X.....X.' +
  '.........' +
  'XXXXKXXXX'
const stock = {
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
const red = (c) => c === c.toUpperCase()
export const sideName = (c) => (red(c) ? 'red' : 'black')
export const opposite = (t) => (t === 'red' ? 'black' : 'red')
export function decode(frame) {
  if (frame.error) throw Error(frame.error)
  if (frame.layout) return decodeLayout(frame)
  if (
    (frame.jj?.solid >= 5 || frame.jj?.woodPreferred) &&
    frame.jj.squares.filter((s) => s[0] < 0).length >= 23
  )
    return decodeJJ(frame)
  return decodeGeneric(frame)
}

// 明棋模型已为每个交点给出前两类概率。颜色、将帅和库存仍走统一的棋规检查。
function decodeLayout(frame) {
  const kinds = '.?KABNRCPkabnrcp',
    cells = [],
    evidence = [],
    flags = []
  if (frame.layout.length !== 90) throw Error('画面不完整')
  const counts = {}
  for (const [id] of frame.layout) counts[id] = (counts[id] || 0) + 1
  let uncertain = 0
  for (let i = 0; i < 90; i++) {
    let [id, score, runner, next] = frame.layout[i]
    // 数量异常只触发复核。新棋种须同时获得格内笔画、独立定位和单字模型的支持。
    const excess = counts[id] > (stock[kinds[id]] ?? 1)
    const conflict = 'rncpRNCP'.includes(kinds[id])
    if (id > 1 && (score < 0.7 || excess || conflict) && frame.woodCheck?.[i]) {
      const [glyph, match, lead, wood, , , lifted] = frame.woodCheck[i]
      const letter = 'KABNRCPXkabnrcpx'[glyph]
      const [x, y] = frame.points[i],
        dx = frame.grid[2] / 8,
        dy = frame.grid[3] / 9
      const confirm = frame.glyphCheck?.find(
        (b) =>
          (b[1] > 0.68 ||
            (b[1] > 0.32 && labels[b[0]] === letter && b[7] > 0.98)) &&
          Math.abs(b[2] - x) < dx * 0.21 &&
          Math.abs(b[3] - y) < dy * 0.21 &&
          b[7] > 0.95,
      )
      if (
        confirm &&
        match >= 730 &&
        lead > 180 &&
        wood > 40 &&
        // 库存正常时覆盖高分结果需要更严格的三重证据，不能只看某个模型。
        !lifted &&
        (score < 0.7 ||
          (labels[confirm[0]] === letter &&
            confirm[7] > 0.98 &&
            (excess
              ? match >= 785 && lead > 230
              : match >= 845 &&
                lead > 290 &&
                wood >= 48 &&
                confirm[1] >= 0.88))) &&
        letter &&
        letter.toUpperCase() === glyphs[confirm[6]] &&
        red(kinds[id]) === red(letter) &&
        kinds.includes(letter)
      ) {
        if (kinds[id] !== letter)
          flags.push({
            kind: '独立字形复核',
            row: Math.floor(i / 9),
            col: i % 9,
            detected: kinds[id],
            selected: letter,
          })
        const support = Math.min(confirm[7], match / 1000)
        score = kinds[id] === letter ? Math.max(score, support) : support
        id = kinds.indexOf(letter)
      } else if (
        conflict &&
        letter &&
        letter !== kinds[id] &&
        red(letter) === red(kinds[id]) &&
        match >= 745 &&
        lead > 220 &&
        wood > 38 &&
        frame.glyphCheck?.some(
          (b) =>
            labels[b[0]] === letter &&
            b[1] > 0.91 &&
            glyphs[b[6]] === letter.toUpperCase() &&
            b[7] > 0.78 &&
            Math.abs(b[2] - x) < dx * 0.2 &&
            Math.abs(b[3] - y) < dy * 0.2,
        )
      ) {
        // 结算缩略图有时只剩微弱笔画。冲突不能当作稳定局面，更不能用于自动走棋。
        throw Error(cellName(i) + '字形冲突，正在重新识别')
      }
    }
    if (!kinds[id] || id === 1 || score < 0.31)
      throw Error(cellName(i) + '暂时被挡住')
    cells.push(kinds[id])
    if (score < 0.62 || score - next < 0.2) {
      flags.push({
        kind: '交点复核',
        col: i % 9,
        row: Math.floor(i / 9),
        first: kinds[id],
        second: kinds[runner],
      })
      uncertain++
    }
    evidence.push(
      id ? { quality: score, visual: score, matched: score > 0.78 } : null,
    )
  }
  const [x, y, w, h] = frame.grid
  const p = validateBoard(
    frame,
    cells,
    evidence,
    flags,
    uncertain,
    [x, y, w / 8, h / 9],
    false,
  )
  p.layout = true
  if (frame.skew > (frame.points?.length === 90 ? 0.075 : 0.046))
    p.manualReview = true
  return p
}

function decodeGeneric(frame) {
  let [x, y, w, h] = frame.grid
  let dx = w / 8,
    dy = h / 9
  if (dx / dy < 0.7 || dx / dy > 1.4) throw Error('棋盘比例异常，请重新框选')
  const flags = []
  let uncertain = 0
  const outlines = frame.boxes.filter((b) => b[0] === -1)
  const detection = frame.boxes.filter((b) => b[0] >= 5)
  const nearby = (a, b) =>
    Math.abs(a[2] - b[2]) < dx * 0.33 && Math.abs(a[3] - b[3]) < dy * 0.33
  const position = (b) => [
    Math.round((b[2] - x) / dx),
    Math.round((b[3] - y) / dy),
  ]
  // 弱框只有在独立定位器也检测出实体、且字形一致时才补回。无证据的空格不填子。
  for (const b of outlines) {
    const [col, row] = position(b)
    if (
      b[1] < 0.78 ||
      col < 0 ||
      col > 8 ||
      row < 0 ||
      row > 9 ||
      Math.abs((b[2] - x) / dx - col) > 0.3 ||
      Math.abs((b[3] - y) / dy - row) > 0.3 ||
      b[4] < 0.6 * dx ||
      b[4] > 1.3 * dx ||
      b[5] < 0.6 * dy ||
      b[5] > 1.3 * dy
    )
      continue
    const found = detection.find((a) => nearby(a, b))
    if (found && found[1] >= 0.19) continue
    const label = found ? labels[found[0]] : null
    const ink = Math.max(b[9], b[10])
    if (label === 'x' && found[1] > 0.1 && b[1] > 0.83 && ink < 75) {
      detection.push([12, 0.54, ...b.slice(2, 6)])
      flags.push({ kind: '补检暗子', col, row })
    } else if (
      ink >= 165 &&
      b[7] >= 0.86 &&
      b[1] >= 0.83 &&
      (!found ||
        label?.toUpperCase() === glyphs[b[6]] ||
        (found[6] === b[6] && found[7] > 0.87))
    ) {
      const isRed = b[9] > b[10] * 1.9
      if (!isRed && b[10] <= b[9] * 1.9) {
        uncertain++
        flags.push({ kind: '阵营待核对', col, row })
        continue
      }
      let c = glyphs[b[6]]
      if (!isRed) c = c.toLowerCase()
      if (
        c.toLowerCase() === 'k' &&
        (col < 3 || col > 5 || (row > 2 && row < 7))
      )
        continue
      detection.push([labels.indexOf(c), 0.55, ...b.slice(2)])
      flags.push({ kind: '补检明子', col, row, c })
      if (!found || label?.toUpperCase() !== c.toUpperCase()) uncertain++
    } else if (b[1] > 0.87 && (ink > 130 || (found && found[1] > 0.09))) {
      flags.push({ kind: '疑似漏子', col, row })
      uncertain++
    }
  }
  const useful = detection.filter(
    ([k, s, u, v, a, b]) =>
      s >= 0.19 &&
      a / dx > 0.52 &&
      b / dy > 0.52 &&
      a / dx < 1.35 &&
      b / dy < 1.35 &&
      u > x - 0.45 * dx &&
      u < x + w + 0.45 * dx &&
      v > y - 0.45 * dy &&
      v < y + h + 0.45 * dy,
  )
  // 以棋盘检测框给出初值，再按棋子中心拟合两轴。允许手机投屏横纵缩放略有差异。
  function fit(axis, l, d, max) {
    const pairs = useful
      .filter((b) => b[1] >= 0.36)
      .map((b) => [Math.round((b[axis] - l) / d), b[axis]])
      .filter(
        ([i, u]) => i >= 0 && i <= max && Math.abs((u - l) / d - i) < 0.38,
      )
    if (pairs.length < 5) return [l, d]
    let m = 0,
      n = 0,
      ss = 0,
      st = 0
    for (const [i, u] of pairs) {
      m += i
      n += u
      ss += i * i
      st += i * u
    }
    const slope = (pairs.length * st - m * n) / (pairs.length * ss - m * m)
    const off = (n - slope * m) / pairs.length
    if (Math.abs(slope / d - 1) < 0.1 && Math.abs(off - l) < 0.37 * d)
      return [off, slope]
    return [l, d]
  }
  ;[x, dx] = fit(2, x, dx, 8)
  ;[y, dy] = fit(3, y, dy, 9)
  const cells = Array(90).fill('.')
  const evidence = Array(90).fill(null)
  for (const box of useful) {
    const [k, score, u, v, , , id, belief] = box
    const col = Math.round((u - x) / dx),
      row = Math.round((v - y) / dy)
    if (row < 0 || row > 9 || col < 0 || col > 8) continue
    if (
      Math.max(Math.abs((u - x) / dx - col), Math.abs((v - y) / dy - row)) >
      0.33
    )
      throw Error('棋子正在移动或网格有偏差')
    let c = labels[k]
    let quality = score,
      visual = 0
    if (c !== 'x') {
      const glyph = glyphs[id]
      // JJ 木纹棋子的車和卒容易混淆。只在字形分类足够明确时修正首轮判断。
      const cannonHorse = 'CN'.includes(c.toUpperCase())
      const alternate = outlines.find((o) => nearby(box, o))
      const decision = cannonHorse ? distinguish(box, alternate, c) : null
      if (
        decision &&
        (!glyph ||
          'CN'.includes(glyph) ||
          belief < 0.8 ||
          Math.max(decision.shape.C, decision.shape.N) > 0.92)
      ) {
        visual = decision.shape[decision.kind]
        if (
          visual > 0.9 &&
          visual - decision.shape[decision.kind === 'N' ? 'C' : 'N'] > 0.12
        )
          quality = Math.max(quality, visual)
        if (decision.conflict)
          flags.push({
            kind: '炮马分歧',
            col,
            row,
            detected: c,
            selected: decision.kind,
            cannon: decision.c,
            horse: decision.n,
            shape: decision.shape,
          })
        c = red(c) ? decision.kind : decision.kind.toLowerCase()
        if (decision.uncertain) uncertain++
      } else if (glyph && glyph !== c.toUpperCase()) {
        if (
          belief > 0.92 ||
          (score < 0.69 && belief > 0.78) ||
          (glyph === 'R' && 'PBN'.includes(c.toUpperCase()) && belief > 0.55)
        )
          c = red(c) ? glyph : glyph.toLowerCase()
        else if (score < 0.6) uncertain++
      }
      if (score < 0.36 && belief < 0.83) uncertain++
    } else if (score < 0.45) uncertain++
    const i = 9 * row + col
    if (cells[i] !== '.') throw Error('同一格检测到重叠棋子')
    evidence[i] = {
      quality,
      visual,
      matched: (frame.outline || []).some((o) => o[1] > 0.8 && nearby(box, o)),
    }
    cells[i] = c
  }
  return validateBoard(
    frame,
    cells,
    evidence,
    flags,
    uncertain,
    [x, y, dx, dy],
    false,
  )
}

// 行列始终从投屏左上角开始计数，避免黑方在下时把问题格指反。
const cellName = (i) =>
  '第' + (Math.floor(i / 9) + 1) + '行第' + ((i % 9) + 1) + '列'
const weakCell = ([id, match, lead, wood]) =>
  id >= 0 && (match < 620 || lead < 90 || wood < 30)

// 独立定位、字形和棋规都通过后才展示候选。清晰格不能冲突，弱格不能凭空增减棋子。
function reviewJJ(frame, cells, evidence, seen, weak) {
  if (!frame.alternate || weak.length > 3) return null
  let p
  try {
    p = decodeGeneric({ ...frame, ...frame.alternate })
  } catch {
    return null
  }
  if (p.uncertain) return null
  for (let i = 0; i < 90; i++) {
    const j = p.flipped ? 89 - i : i
    const c = p.cells[j]
    if (!weak.includes(i)) {
      const expected = cells[i] === 'x' ? evidence[i].back : cells[i]
      if (expected !== c) return null
      continue
    }
    const [prior, score] = seen.get(i) ?? ['.', 0]
    const [, , , wood, , shade] = frame.jj.squares[i]
    if (shade > 64) return null
    if (c === '.') {
      if (wood >= 30 || prior !== '.') return null
    } else if (
      wood < 30 ||
      score < 0.65 ||
      prior !== (c === 'X' ? 'x' : c) ||
      !p.evidence[j]?.matched ||
      p.evidence[j].quality < 0.72
    )
      return null
    p.flags.push({
      kind: '通用复核',
      col: i % 9,
      row: Math.floor(i / 9),
      selected: c,
    })
  }
  p.review = weak.map(cellName).join('、')
  p.uncertain = weak.length
  p.manualReview = true
  return p
}

const jjKinds = 'KABNRCPXkabnrcpx'

// 抬起的棋子会遮住正上方交点的一小部分。只验证上一盘面是否仍然成立，
// 不补新棋、不改变轮次，也不把该帧用作自动走棋的复核依据。
export function matchesSelection(frame, previous) {
  if (!previous || previous.uncertain || previous.manualReview || !(frame.jj?.solid >= 5))
    return false
  const { squares, fit } = frame.jj
  const selected = squares.findIndex((s) => s[6])
  if (selected < 0 || squares.some((s, i) => s[6] && i !== selected)) return false
  const [x, y, dx, dy] = fit
  const expected = (i) => previous.cells[previous.flipped ? 89 - i : i]
  const seen = new Map()
  for (const [k, score, u, v] of frame.boxes) {
    if (k < 5 || score < .5) continue
    const col = Math.round((u - x) / dx), row = Math.round((v - y) / dy)
    if (col < 0 || col > 8 || row < 0 || row > 9) continue
    const i = row * 9 + col
    if (expected(i) === '.' || seen.has(i)) return false
    seen.set(i, [labels[k], score])
  }
  if (!seen.has(selected)) return false
  return squares.every((s, i) => {
    const [id, match, lead, wood, , shade] = s
    const old = expected(i)
    if (old === '.') {
      if (shade > 64) return false
      return id < 0 || selectionOverlay(s, i, selected)
    }
    if (jjKinds[id] !== old) return false
    if (match >= 670 && lead >= 110 && wood >= 30) return true
    // 正上方的暗子被挡住一部分时，要求检测器与木纹、阵营均一致。
    const [label, score] = seen.get(i) || []
    return i === selected - 9 && label === 'x' && score > .85 &&
      old.toLowerCase() === 'x' && match > 480 && lead > 180 && wood >= 60
  })
}

// JJ 选子后的小红点会落在空格中心。只有上帧为空、无检测框、
// 木纹覆盖很少且没有可读字形，才作为落点提示处理。
function selectionOverlay(s, i, selected) {
  const [, match, , wood, ink, shade] = s
  return (i === selected - 9 && wood < 30 && match < 450) ||
    (wood < 27 && ink >= 10 && shade <= 12 && match < 360)
}

// 前一手尚未连续确认，对手已经选子。选中格必须与上次相同，
// 其余变化必须独立构成一步合法走棋。仅用于跟随，不用于点击复核。
export function beforeSelection(frame, previous, turn, legalMoves) {
  if (!previous || previous.uncertain || previous.manualReview || !turn ||
      !(frame.jj?.solid >= 5)) return null
  const { squares, fit: [x, y, dx, dy] } = frame.jj
  const selected = squares.findIndex(s => s[6])
  if (selected < 0 || squares.some((s, i) => s[6] && i !== selected)) return null
  const old = i => previous.cells[previous.flipped ? 89 - i : i]
  const [id, score, lead] = squares[selected]
  if (old(selected) !== jjKinds[id] || sideName(old(selected)) === turn ||
      score < 750 || lead < 160) return null
  const seen = new Set()
  for (const [k, s, u, v] of frame.boxes) {
    if (k >= 5 && s >= .34)
      seen.add(9 * Math.round((v - y) / dy) + Math.round((u - x) / dx))
  }
  if (!seen.has(selected)) return null
  const clean = squares.map((s, i) => {
    if (i === selected) return [...s.slice(0, 6), 0, s[7]]
    if (old(i) === '.' && !seen.has(i) && selectionOverlay(s, i, selected))
      return [-1, 0, 0, 0, 0, 0, 0, 0]
    return s
  })
  const p = decodeJJ({ ...frame, jj: { ...frame.jj, squares: clean } }, selected)
  if (p.uncertain || p.flipped !== previous.flipped) return null
  const move = transition(previous, p)
  if (!move || move.turn === turn || !legalMoves().includes(move.uci)) return null
  return p
}

// 对木纹 JJ 棋子，用逐格笔画证据复查漏框和同色误判。动画和结算界面只等待，不猜棋种。
function decodeJJ(frame, selected = -1) {
  const { fit, squares } = frame.jj
  const [x, y, dx, dy] = fit
  const cells = Array(90).fill('.'),
    evidence = Array(90).fill(null),
    flags = []
  const seen = new Map()
  for (const [k, s, u, v, w, h] of frame.boxes) {
    if (
      k < 5 ||
      s < 0.34 ||
      w < dx * 0.53 ||
      w > dx * 1.38 ||
      h < dy * 0.53 ||
      h > dy * 1.38
    )
      continue
    const col = Math.round((u - x) / dx),
      row = Math.round((v - y) / dy)
    if (col < 0 || row < 0 || col > 8 || row > 9) continue
    const pos = row * 9 + col
    const raised = (squares[pos][6] || pos === selected) && v < y + row * dy
    if (
      Math.abs((u - x) / dx - col) > 0.32 ||
      Math.abs((v - y) / dy - row) > (raised ? 0.44 : 0.32)
    ) {
      if (s > 0.65) throw Error('棋子偏离交点，请检查框选范围')
      continue
    }
    if (!seen.has(pos) || seen.get(pos)[1] < s) seen.set(pos, [labels[k], s])
  }
  // 半透明横幅会压低局部对比度。与同一画面中的其他暗子比较，避免把整窗偏暗当成遮挡。
  const backs = squares
    .filter(
      ([id, match, , , , , , contrast]) =>
        (id === 7 || id === 15) && match >= 690 && contrast > 0,
    )
    .map((entry) => entry[7])
    .sort((a, b) => a - b)
  const dim = backs.length >= 5 ? backs[Math.floor(backs.length / 2)] * 0.55 : 0
  const weak = []
  let uncertain = 0
  for (let i = 0; i < 90; ++i) {
    const [id, match, lead, wood, redInk, shade, lifted] = squares[i]
    const [prior, confidence] = seen.get(i) ?? ['.', 0]
    if (id < 0) {
      if (confidence > 0.72 || shade > 64)
        throw Error(cellName(i) + '有遮挡或动效，请检查棋盘')
      continue
    }
    if ((id === 7 || id === 15) && squares[i][7] < dim)
      throw Error(cellName(i) + '暗子局部变淡，请检查遮挡')
    if (weakCell(squares[i])) {
      weak.push(i)
      continue
    }
    const label = jjKinds[id]
    const c = label === 'X' ? 'x' : label
    if (!c) throw Error('棋子字形不清')
    const row = Math.floor(i / 9),
      col = i % 9
    if (prior !== c) {
      const pair = ['CN', 'NC', 'cn', 'nc'].includes(prior + c)
      flags.push({
        kind: prior === '.' ? '逐格补检' : pair ? '炮马复核' : '字形复核',
        col,
        row,
        detected: prior,
        selected: label,
        match,
        lead,
      })
      if (match < 740 || lead < 155) uncertain++
    }
    if (lifted || match < 670 || lead < 110) uncertain++
    cells[i] = c
    evidence[i] = {
      matched: prior !== '.' || match >= 780,
      visual: match / 1000,
      quality: match / 1000,
      back: label,
    }
  }
  if (weak.length) {
    const candidate = !uncertain && reviewJJ(frame, cells, evidence, seen, weak)
    if (candidate) return candidate
    throw Error(cellName(weak[0]) + '字形不清，请放大窗口或框选棋盘')
  }
  const answer = validateBoard(
    frame,
    cells,
    evidence,
    flags,
    uncertain,
    fit,
    true,
  )
  answer.lifted = squares.some((entry) => entry[6])
  return answer
}

function validateBoard(frame, cells, evidence, flags, uncertain, fitted, jj) {
  const black = cells.indexOf('k'),
    white = cells.indexOf('K')
  if (
    [white, black].some(
      (i) => i < 0 || i % 9 < 3 || i % 9 > 5 || (i >= 27 && i < 63),
    ) ||
    Math.abs(white - black) < 36 ||
    cells.lastIndexOf('k') !== black ||
    cells.lastIndexOf('K') !== white
  )
    throw Error('请保持将帅和完整棋盘可见')
  const flipped = white < black
  if (flipped) {
    cells.reverse()
    evidence.reverse()
  }
  // 帅将必须位于各自九宫，防止误认黑卒或高亮标记为将帅。
  if (cells.indexOf('k') > 26 || cells.indexOf('K') < 63)
    throw Error('请核对将帅位置')
  let count = 0
  const unseen = { ...stock }
  for (let i = 0; i < 90; i++) {
    let c = cells[i]
    if (c === '.') continue
    count++
    if (c === 'x') {
      if (initial[i]?.toLowerCase() !== 'x')
        throw Error('暗子偏离起始格，请检查框选范围')
      if (jj && evidence[i].back !== initial[i])
        throw Error(
          cellName(flipped ? 89 - i : i) + '暗子颜色异常，请检查投屏或翻子动画',
        )
      cells[i] = initial[i]
    } else if (c in unseen && --unseen[c] < 0)
      throw Error('同类棋子过多，请检查识别结果')
  }
  for (const color of ['red', 'black']) {
    if (cells.filter((c) => c !== '.' && sideName(c) === color).length > 16)
      throw Error('棋子数量异常')
  }
  let rows = []
  for (let i = 0; i < 90; i += 9)
    rows.push(
      cells
        .slice(i, i + 9)
        .join('')
        .replace(/\.+/g, (s) => String(s.length)),
    )
  return {
    evidence,
    flags,
    fitted,
    jj,
    source: frame.source,
    flipped,
    board: rows.join('/'),
    cells,
    unseen,
    count,
    uncertain,
    start: cells.join('') === initial,
  }
}
function poolToText(pool) {
  return (
    Object.entries(pool)
      .filter(([c, n]) => n > 0)
      .map(([c, n]) => c + n)
      .join('') || '-'
  )
}
export function fen(p, turn, counts = p.unseen, captured = {}) {
  const adjusted = { ...counts }
  for (const mark of ['X', 'x']) {
    if (!p.cells.includes(mark))
      for (const c of Object.keys(adjusted))
        if (red(c) === red(mark)) adjusted[c] = 0
  }
  return [
    p.board,
    turn === 'red' ? 'w' : 'b',
    poolToText(adjusted),
    poolToText(captured),
    0,
    1,
  ].join(' ')
}
// 使用前后盘面差分恢复着法，暗子翻开时允许其棋种改变，吃掉的未知暗子维持未知。
export function transition(prev, now) {
  const a = prev.cells,
    b = now.cells
  const diff = a.map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0)
  if (diff.length !== 2) return null
  const src = diff.find((i) => b[i] === '.' && a[i] !== '.'),
    dst = diff.find((i) => b[i] !== '.')
  if (
    src === undefined ||
    dst === undefined ||
    red(a[src]) !== red(b[dst]) ||
    b[dst].toLowerCase() === 'x'
  )
    return null
  if (a[dst] !== '.' && red(a[src]) === red(a[dst])) return null
  const reveal = a[src].toLowerCase() === 'x'
  if (!reveal && a[src] !== b[dst]) return null
  const sq = (i) => String.fromCharCode(97 + (i % 9)) + (9 - Math.floor(i / 9))
  return {
    uci: sq(src) + sq(dst),
    turn: opposite(sideName(b[dst])),
    reveal: reveal ? b[dst] : null,
    taken: a[dst],
  }
}

// 吃子特效可能挡住棋盘中央，边缘的翻子仍可读。仅记录证据，不提交残缺棋盘。
export function observeReveal(frame, prev, turn) {
  if (!prev || !turn || prev.uncertain || prev.manualReview || !(frame.jj?.solid >= 10))
    return null
  const { squares, fit: [x, y, dx, dy] } = frame.jj
  const missing = [], revealed = []
  for (let i = 0; i < 90; i++) {
    const j = prev.flipped ? 89 - i : i
    const near = b => Math.abs((b[2] - x) / dx - j % 9) < .18 &&
      Math.abs((b[3] - y) / dy - Math.floor(j / 9)) < .18
    const old = prev.cells[i]
    const [id, match, lead, wood, , shade, lifted] = squares[j]
    const piece = jjKinds[id]
    if (old.toLowerCase() === 'k' && (piece !== old || match < 700)) return null
    if (old.toLowerCase() === 'x' && sideName(old) === turn && id < 0 &&
        wood < 10 && shade < 15 && !frame.boxes.some(b => b[0] >= 5 && near(b)))
      missing.push(i)
    if (!piece || !stock[piece] || sideName(piece) !== turn ||
        (old !== '.' && sideName(old) === turn) || lifted ||
        match < 850 || lead < 220 || wood < 30) continue
    // 模板和独立分类器必须一致，阵营还要通过中心墨色检查。
    if (frame.alternate?.boxes.some(b =>
      b[1] >= .5 && near(b) && glyphs[b[6]] === piece.toUpperCase() &&
      b[7] >= .8 && (red(piece) ? b[9] > 160 && b[9] > 2*b[10] :
                                b[10] > 160 && b[10] > 2*b[9])))
      revealed.push({ dst: i, piece })
  }
  if (missing.length !== 1 || revealed.length !== 1) return null
  return { prev, turn, src: missing[0], ...revealed[0] }
}

// 短时间内双方各走一步时，只有两边都能唯一确定起止格才允许跨帧同步。
export function twoPlies(prev, now, turn, legalRecapture, observed) {
  if (!turn) return null
  const a = prev.cells,
    b = now.cells
  const diff = a.map((c, i) => (c === b[i] ? -1 : i)).filter((i) => i >= 0)
  // 连续两手落在同一格时，第一手明子已被吃掉，只有三个格点变化。
  // 若第一手是暗子，必须有本次局面中途翻明的证据。
  if (diff.length === 3 && legalRecapture && !now.uncertain && !now.manualReview) {
    const emptied = diff.filter((i) => b[i] === '.')
    const dst = diff.find((i) => b[i] !== '.')
    if (emptied.length !== 2 || dst === undefined || sideName(b[dst]) === turn)
      return null
    const src = emptied.find((i) => sideName(a[i]) === turn)
    if (src === undefined || a[src].toLowerCase() === 'k') return null
    const hidden = a[src].toLowerCase() === 'x'
    if (hidden && (!observed || observed.prev !== prev || observed.turn !== turn ||
        observed.src !== src || observed.dst !== dst || !stock[observed.piece] ||
        now.flipped !== prev.flipped)) return null
    const cells = a.slice()
    cells[src] = '.'
    cells[dst] = hidden ? observed.piece : a[src]
    const first = transition(prev, { cells })
    const second = transition({ cells }, now)
    if (!first || !second || !legalRecapture(first.uci, second.uci, first.reveal)) return null
    return [first, second]
  }
  if (diff.length !== 4) return null
  const moves = []
  for (const color of [turn, opposite(turn)]) {
    const src = diff.filter(
      (i) => b[i] === '.' && a[i] !== '.' && sideName(a[i]) === color,
    )
    const dst = diff.filter((i) => b[i] !== '.' && sideName(b[i]) === color)
    if (src.length !== 1 || dst.length !== 1) return null
    const cells = a.slice()
    cells[src[0]] = '.'
    cells[dst[0]] = b[dst[0]]
    const move = transition(prev, { cells })
    if (!move) return null
    moves.push(move)
  }
  return moves
}

// 两帧一致后再处理没有走子痕迹的局部纠错。单子消失可能是漏检，不直接当作吃子。
export function localRepair(prev, next, hidden) {
  if (!prev || next.uncertain || prev.flipped !== next.flipped) return null
  const diff = prev.cells
    .map((c, i) => (c === next.cells[i] ? -1 : i))
    .filter((i) => i >= 0)
  if (diff.length !== 1) return null
  const i = diff[0],
    a = prev.cells[i],
    b = next.cells[i],
    e = next.evidence?.[i]
  if (!e || b === '.') return null
  const pair = ['NC', 'CN', 'cn', 'nc'].includes(a + b)
  const fill = a === '.' && e.matched && e.quality > 0.73
  if (
    !fill &&
    !(
      pair &&
      e.visual > 0.89 &&
      e.matched &&
      e.visual > (prev.evidence?.[i]?.visual ?? 0) + 0.045
    )
  )
    return null
  const pool = { ...hidden }
  if (pair) pool[a] = Math.min(next.unseen[a], (pool[a] || 0) + 1)
  if (!'XxKk'.includes(b)) {
    if (!pool[b]) return null
    pool[b]--
  }
  const mark = b === b.toUpperCase() ? 'X' : 'x'
  const remaining = Object.keys(stock)
    .filter((c) => red(c) === red(mark))
    .reduce((a, c) => a + (pool[c] || 0), 0)
  if (next.cells.filter((c) => c === mark).length > remaining) return null
  return {
    pool,
    index: i,
    kind: pair ? '纠正炮马' : '补回漏子',
    from: a,
    to: b,
  }
}

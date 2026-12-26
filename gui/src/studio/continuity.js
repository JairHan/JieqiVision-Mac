import {
  side,
  opp,
  sides,
  asMove,
  legal,
  choices,
  advance,
  hidden,
  pack,
  validate,
  estimatePool,
  initial,
  isStart,
  hasMove,
  roleAt,
  parseMove,
  col,
  row,
} from './position.js'
import { localRepair } from '../vision.js'

// 全程在红下黑上的规范坐标中比较。只靠不同格数推断步数会丢掉回吃、交换和落到原格的应手。
const changed = (a, b) => {
  const diff = []
  for (let i = 0; i < 90; i++) if (a[i] !== b[i]) diff.push(i)
  return diff
}
export function single(p, cells) {
  const diff = changed(p.cells, cells)
  if (diff.length !== 2) return null
  const from = diff.find((i) => cells[i] === '.'),
    to = diff.find((i) => cells[i] !== '.')
  if (from === undefined || to === undefined || !legal(p, from, to)) return null
  const moving = p.cells[from],
    face = cells[to]
  if (side(face) !== p.turn || hidden(face)) return null
  const reveal = hidden(moving) ? face : ''
  if (reveal ? !p.pool[face] : moving !== face) return null
  const uci = asMove(from, to)
  return {
    uci,
    turn: opp(p.turn),
    taken: p.cells[to],
    reveal,
    after: advance(p, uci, reveal, '', false),
  }
}
// 第二步只能有一枚对方棋子移动。先限制第一步的起落点，再逐步检查将军、蹩腿和子池。
function pairs(p, cells, diff, accept) {
  if (diff.length < 2 || diff.length > 4) return
  const us = p.turn,
    them = opp(us),
    a = p.cells
  const fronts = diff.filter((i) => side(cells[i]) === us)
  if (fronts.length > 1) return
  const targets = fronts.length
    ? fronts
    : cells
        .map((c, i) => (side(c) === them && !hidden(c) ? i : -1))
        .filter((i) => i >= 0)
  for (const from of diff) {
    if (side(a[from]) !== us || side(cells[from]) === us) continue
    for (const to of targets) {
      if (!legal(p, from, to)) continue
      const recaptured = !fronts.length
      const dark = hidden(a[from]),
        unknown = dark && recaptured
      // 暗子翻开后马上被吃，截图无法知道棋种。占位只供检测第二步是否合法，不写入棋谱或暗子池。
      const reveal = dark ? (unknown ? choices(p.pool, us)[0] : cells[to]) : ''
      if (
        dark ? !reveal || !p.pool[reveal] : !recaptured && a[from] !== cells[to]
      )
        continue
      const uci = asMove(from, to)
      const mid = advance(p, uci, reveal, '', false)
      const reply = single(mid, cells)
      if (!reply) continue
      if (unknown) {
        for (const k of Object.keys(p.pool))
          if (side(k) === us && cells.includes(us === 'red' ? 'X' : 'x'))
            reply.after.pool[k] = p.pool[k]
        reply.taken = a[from]
      }
      accept([
        {
          uci,
          turn: them,
          taken: a[to],
          reveal: unknown ? '' : reveal,
          unknown,
          after: unknown ? null : mid,
        },
        reply,
      ])
    }
  }
}
export function paths(p, cells, { unknownTurn = false, expected = '' } = {}) {
  const diff = changed(p.cells, cells)
  if (diff.length < 2 || diff.length > 4) return []
  const result = [],
    orders = unknownTurn ? sides : [p.turn]
  const accept = (steps) => {
    if (expected && steps[0].uci !== expected) return
    result.push(steps)
  }
  for (const turn of orders) {
    const pos = turn === p.turn ? p : { ...p, turn }
    if (diff.length === 2) {
      const step = single(pos, cells)
      if (step) accept([step])
    }
    if (diff.length >= 3 || diff.every((i) => cells[i] === '.'))
      pairs(pos, cells, diff, accept)
  }
  return result
}
function asPosition(vision, variant, turn = 'red') {
  const cells = vision.cells.slice()
  return {
    cells,
    variant,
    turn,
    pool: variant === 'xiangqi' ? {} : estimatePool(cells),
    captured: {},
    half: 0,
    full: 1,
  }
}
function identify(v, variant) {
  if (v.cells.some(hidden)) return 'jieqi'
  if (isStart(asPosition(v, 'xiangqi'))) return 'xiangqi'
  return variant
}
export function observed(v, preferred, turn = '') {
  const variant = identify(v, preferred)
  let p = asPosition(v, variant, turn || 'red')
  // 若一方正在被将军，另一方不可能是行棋方。中局没有明确依据时不猜轮次。
  const bad = validate(p),
    other = { ...p, turn: opp(p.turn) }
  if (bad && validate(other)) throw Error(bad)
  let known = !!turn || isStart(p)
  if (bad) {
    p = other
    known = true
  } else if (validate(other)) known = true
  return { p, known }
}
function unique(list) {
  const map = new Map(
    list.map((line) => [line.map((m) => m.uci + m.reveal).join(','), line]),
  )
  return map.size === 1 ? [...map.values()][0] : null
}
// 一帧就被下个着法盖掉的清晰中间局面只作为证据，不能直接当作确认结果。
function viaBridge(p, cells, bridges, unknownTurn, expected) {
  const routes = []
  for (const b of bridges) {
    const prefixes = b.steps
      ? [b.steps]
      : paths(p, b.cells, { unknownTurn, expected })
    for (const prefix of prefixes) {
      const rest = paths(prefix.at(-1).after, cells)
      for (const end of rest)
        if (prefix.length + end.length <= 6) routes.push([...prefix, ...end])
    }
  }
  // 由多个框证明同一条路径时优先保留真实翻子；不根据一串未确认帧任意补步。
  const shortest = Math.min(...routes.map((r) => r.length))
  return unique(routes.filter((r) => r.length === shortest))
}

export function reconcile(
  p,
  vision,
  { unknownTurn = false, expected = '', bridges = [] } = {},
) {
  const candidates = paths(p, vision.cells, { unknownTurn, expected })
  let steps = unique(candidates)
  if (!steps || steps.some((m) => m.unknown)) {
    const bridged = viaBridge(p, vision.cells, bridges, unknownTurn, expected)
    if (
      bridged &&
      (!steps ||
        steps.map((m) => m.uci).join() === bridged.map((m) => m.uci).join())
    )
      steps = bridged
  }
  if (!steps) return null
  return { steps, position: steps.at(-1).after, first: opp(steps[0].turn) }
}

// 连线确认器保留最后可靠局面。解码失败、动画、单帧身份抖动均不能重置历史或切换行棋方。
export class Follower {
  constructor() {
    this.reset()
  }
  reset() {
    this.tail = null
    this.recovery = null
    this.current = null
    this.bridges = []
    this.key = ''
    this.votes = 0
    this.from = 0
    this.lastSeq = null
    this.lastStrong = 0
    this.best = null
    this.problemAt = null
    this.lastRetry = 0
    this.history = []
  }
  anchor(p, v, known = true, at = performance.now()) {
    this.tail = null
    this.recovery = null
    this.current = { p, v, known }
    this.bridges = []
    this.votes = 0
    this.key = ''
    this.best = null
    this.lastSeq = null
    this.lastStrong = at
    this.problemAt = null
    this.lastRetry = 0
    this.history.push(pack(p.cells))
    this.history = this.history.slice(-4)
  }
  miss(message, at = performance.now(), covered = false) {
    this.votes = 0
    this.key = ''
    this.best = null
    this.lastSeq = null
    if (covered) {
      this.recovery = null
      this.tail = null
      this.bridges = []
      this.problemAt = null
    }
    return this.hold(message, at, covered ? 'covered' : 'wait')
  }
  hold(message, at, kind = 'wait') {
    if (this.problemAt === null) this.problemAt = at
    const age = at - this.problemAt
    const retry =
      kind !== 'covered' &&
      age > 420 &&
      (!this.lastRetry || at - this.lastRetry > Math.min(4800, 700 + age / 3))
    if (retry) this.lastRetry = at
    return { kind, message, age, retry }
  }
  observe(
    v,
    {
      variant = 'jieqi',
      time = performance.now(),
      sequence = null,
      requireNew = false,
      photo = false,
      expected = '',
      preferredTurn = '',
      finished = false,
      restartBoard = '',
      nextSide = '',
      presetSide = '',
    } = {},
  ) {
    const now = time,
      base = this.current,
      // 只有本轮按钮已点完并在新截图中消失，才允许相同的开局棋盘触发重开。
      restarting = !!(
        base &&
        finished &&
        !photo &&
        !expected &&
        sequence != null &&
        restartBoard === v.board
      ),
      id = v.board + ':' + v.flipped + (restarting ? ':restart' : '')
    const soft = !!(v.uncertain || v.review || v.lifted)
    // 结算前有的客户端会在原地一次性翻开所有暗子，不能把这当作双方连续走棋。
    if (!photo && base && base.p.variant === 'jieqi' && !v.cells.some(hidden)) {
      const different = changed(base.p.cells, v.cells)
      if (
        different.length >= 2 &&
        different.every(
          (i) =>
            hidden(base.p.cells[i]) &&
            side(v.cells[i]) === side(base.p.cells[i]),
        )
      )
        return this.miss('暗子已揭示，等待下一局', now, true)
    }
    this.bridges = this.bridges.filter((b) => now - b.at < 50000)
    // 高亮、刚落下的棋子可能只在一帧里可见。它只作连续走子的中间证据，
    // 必须和前后棋盘都能按合法着法接起来，不能据此发出点击。
    if (
      base &&
      base.v.board !== v.board &&
      v.flipped === base.v.flipped &&
      !photo &&
      (v.uncertain || 0) <= 2 &&
      !this.bridges.some((b) => b.board === v.board)
    ) {
      const prev = this.bridges.filter(
        (b) =>
          b.board !== v.board && (!expected || b.steps[0]?.uci === expected),
      )
      const chain = reconcile(base.p, v, {
        unknownTurn: !base.known,
        expected,
        bridges: prev,
      })
      if (chain)
        this.bridges.push({
          board: v.board,
          cells: v.cells,
          steps: chain.steps,
          at: now,
        })
      else if (!base.known && !soft && !expected) {
        // 中局刚接入若两方先后均能解释，暂存两种次序。以后续一手确定先后，不给任一方抢先落子。
        const both = paths(base.p, v.cells, { unknownTurn: true })
        if (both.length === 2 && both[0][0].turn !== both[1][0].turn)
          for (const steps of both)
            this.bridges.push({
              board: v.board,
              cells: v.cells,
              steps,
              at: now,
            })
      }
      this.bridges = this.bridges.slice(-8)
    }
    if (v.lifted && !photo) return this.miss('选子或翻子中', now)
    if (
      !restarting &&
      base &&
      base.v.board === v.board &&
      base.v.flipped === v.flipped
    ) {
      this.problemAt = null
      this.lastRetry = 0
      this.recovery = null
      this.key = ''
      this.votes = 0
      this.best = null
      this.lastSeq = null
      if (!soft) {
        this.lastStrong = now
        base.v = v
      }
      return { kind: 'same', vision: v, soft }
    }
    if (id !== this.key) {
      this.key = id
      this.from = now
      this.votes = 0
      this.lastSeq = null
      this.best = null
    }
    if (!soft) {
      this.best = v
    }
    if (sequence === null || this.lastSeq !== sequence) {
      this.votes++
      this.lastSeq = sequence
    }
    const candidate = this.best || v
    const trusted = !soft && !!this.best
    // Mac 实时跟随至少要有两个独立采集序号，单帧经过再长时间也不代表第二次确认。
    const stable =
      this.votes >= 2 || (!requireNew && now - this.from >= 170 && !!this.best)
    if (!photo && !stable) return this.hold('正在核对下一帧', now)
    const elapsed = now - this.from
    const strongEnough = trusted || (this.votes >= 3 && elapsed >= 330)
    const opening = initial(identify(v, variant))
    let openingStep = null
    if (
      !photo &&
      !expected &&
      trusted &&
      !preferredTurn &&
      v.count >= 31 &&
      (!base || base.v.count < 27)
    ) {
      // 刚接入时客户端可能已经走完第一步，完整初始布局与唯一合法的首着可以还原行棋方。
      openingStep = single(opening, candidate.cells)
    }
    const openingReset =
      base &&
      (isStart(asPosition(v, identify(v, variant))) || openingStep) &&
      !isStart(base.p)
    // 闯关的下一题可能是任意合法残局。终局后子力/位置整体改变或大量新子同时出现，
    // 必须在独立帧重复出现，才能丢弃上一题的走子约束。单格漏子和纯翻面不算新关。
    if (
      restarting &&
      (!trusted || candidate.manualReview || this.votes < 2 || elapsed < 230)
    )
      return this.hold('正在核对重新开始的棋局', now)
    let puzzle = restarting
    if (
      base &&
      !openingReset &&
      !photo &&
      !expected &&
      candidate.board !== base.v.board &&
      trusted &&
      !candidate.manualReview &&
      !candidate.lifted
    ) {
      const delta = changed(base.p.cells, candidate.cells)
      const appeared = delta.filter(
        (i) => base.p.cells[i] === '.' && candidate.cells[i] !== '.',
      ).length
      const lost = delta.filter(
        (i) => base.p.cells[i] !== '.' && candidate.cells[i] === '.',
      ).length
      const over = finished || (base.known && !hasMove(base.p))
      const rebuilt =
        appeared >= 4 &&
        candidate.count >= base.v.count + 3 &&
        delta.length >= 7
      const finishedChange =
        over &&
        delta.length >= 3 &&
        (appeared >= 2 || (appeared >= 1 && lost >= 1))
      if (finishedChange || rebuilt) {
        if (this.votes < (over ? 2 : 3) || elapsed < (over ? 170 : 420))
          return this.hold('正在确认下一局', now)
        puzzle = true
      }
    }
    const newGame = openingReset || puzzle
    if (!base || newGame || photo) {
      // 完整开局阵型由 32 个格位共同校验，置信度略低也可先用于只读同步。
      if (
        !photo &&
        !v.start &&
        !isStart(asPosition(v, 'xiangqi')) &&
        (!strongEnough || (!this.best && elapsed < 1250))
      )
        return this.hold('正在复核初始局面', now)
      let start
      try {
        start = observed(candidate, variant, newGame ? '' : preferredTurn)
      } catch (e) {
        return this.hold(e.message, now)
      }
      if (openingStep) start = { p: openingStep.after, known: true }
      // 无轮次提示的残局可先按我方视角分析，但不能拿估计轮次发出点击。
      if (puzzle && !start.known && sides.includes(presetSide)) {
        const configured = { ...start.p, turn: presetSide }
        if (!validate(configured)) start = { p: configured, known: true }
      }
      const estimated =
        (puzzle ||
          (!base && start.p.variant === 'xiangqi' && candidate.count < 31)) &&
        !start.known &&
        sides.includes(nextSide)
      if (estimated) start.p.turn = nextSide
      this.history = []
      this.anchor(start.p, candidate, start.known, now)
      return {
        kind: 'start',
        ...start,
        openingStep,
        puzzle,
        estimated,
        vision: candidate,
        soft: !trusted,
      }
    }
    if (base.v.board === v.board) {
      if (!stable || !strongEnough) return this.hold('正在确认方向', now)
      this.anchor(base.p, candidate, base.known, now)
      return { kind: 'orientation', vision: candidate, soft: !trusted }
    }
    const options = {
      unknownTurn: !base.known,
      expected,
      bridges: this.bridges.filter(
        (b) =>
          b.board !== v.board && (!expected || b.steps[0]?.uci === expected),
      ),
    }
    let result = reconcile(base.p, candidate, options)
    // 跨多个快速着法的连续证据在后面的清晰帧再次出现时也可被确认。
    if (!result) {
      const prior = unique(
        this.bridges
          .filter(
            (b) =>
              b.board === v.board && (!expected || b.steps[0].uci === expected),
          )
          .map((b) => b.steps),
      )
      if (prior)
        result = {
          steps: prior,
          position: prior.at(-1).after,
          first: opp(prior[0].turn),
        }
    }
    // 车、炮长距离滑动时可能在途中的交点停留两个采样周期。只允许同一来源沿同向
    // 延伸到更远的合法终点，且旧落点原本为空。不能把对方的新动作改写成己方一步。
    const tail = this.tail
    if (
      !expected &&
      trusted &&
      tail &&
      now - tail.at < 2700 &&
      (!result || result.steps.length > 1)
    ) {
      const corrected = single(tail.before, v.cells)
      if (
        corrected &&
        corrected.uci.slice(0, 2) === tail.step.uci.slice(0, 2) &&
        corrected.reveal === tail.step.reveal &&
        tail.step.taken === '.'
      ) {
        const [from, before] = parseMove(tail.step.uci),
          to = parseMove(corrected.uci)[1]
        const sameRay =
          (row(from) === row(before) && row(from) === row(to)) ||
          (col(from) === col(before) && col(from) === col(to))
        if (
          sameRay &&
          (to - before) * (before - from) > 0 &&
          'RC'.includes(roleAt(tail.before.cells, from).toUpperCase())
        ) {
          this.anchor(corrected.after, candidate, true, now)
          return {
            kind: 'finishSlide',
            steps: [corrected],
            position: corrected.after,
            vision: candidate,
            soft: true,
          }
        }
      }
    }
    if (result && strongEnough) {
      if (!trusted && !this.best && (elapsed < 630 || this.votes < 3))
        return this.hold('正在核对着法', now)
      if (this.history.at(-2) === v.board && elapsed < 600)
        return this.hold('忽略短暂的旧画面', now)
      const before =
        result.steps.length > 1
          ? result.steps.at(-2).after
          : { ...base.p, turn: result.first }
      this.anchor(result.position, candidate, true, now)
      if (before) this.tail = { before, step: result.steps.at(-1), at: now }
      return { kind: 'move', ...result, vision: candidate, soft: !trusted }
    }
    // 原地修正只允许有独立证据的炮马纠正和漏子补回，不把漏掉一个棋子当作吃子。
    if (
      trusted &&
      !expected &&
      this.votes >= 3 &&
      elapsed >= 420 &&
      base.v.flipped === v.flipped
    ) {
      const corrected = localRepair(
        base.v,
        candidate,
        base.p.variant === 'jieqi' ? base.p.pool : base.v.unseen,
      )
      if (corrected) {
        const p = {
          ...base.p,
          cells: candidate.cells.slice(),
          pool: base.p.variant === 'jieqi' ? corrected.pool : {},
        }
        if (!validate(p)) {
          this.anchor(p, candidate, base.known, now)
          return {
            kind: 'repair',
            position: p,
            vision: candidate,
            message: corrected.kind,
            soft: true,
          }
        }
      }
    }
    const diff = changed(base.p.cells, candidate.cells)
    if (
      !base.known &&
      this.bridges.filter((b) => b.board === candidate.board).length > 1
    ) {
      return this.hold('等待后续着法确认先后', now)
    }
    if (
      (diff.length === 1 && candidate.cells[diff[0]] === '.') ||
      (diff.length === 2 &&
        diff.every(
          (i) => hidden(base.p.cells[i]) || hidden(candidate.cells[i]),
        ))
    )
      return this.hold('等待完整落点', now)
    // 长时间缺画时，单凭一张新图不能重置棋局。先保留独立取帧确认的候选，
    // 等它再产生合法、唯一的一手，才能注明缺步并接回分析。绝不凭空补写中间着法。
    if (
      !expected &&
      trusted &&
      !v.manualReview &&
      base.v.flipped === v.flipped
    ) {
      const pending = this.recovery
      if (
        pending &&
        now - pending.time < 45000 &&
        pending.board !== candidate.board &&
        this.votes >= 2
      ) {
        const replies = paths(pending.p, candidate.cells, { unknownTurn: true })
        if (replies.length === 1 && replies[0].length === 1) {
          const step = replies[0][0]
          const before = { ...pending.p, turn: opp(step.turn) }
          if (!validate(before) && !validate(step.after)) {
            this.anchor(step.after, candidate, true, now)
            return {
              kind: 'rejoin',
              vision: candidate,
              before,
              steps: [step],
              soft: true,
            }
          }
        }
      }
      if (
        this.votes >= 3 &&
        elapsed >= 650 &&
        diff.length >= 3 &&
        diff.length <= 18 &&
        candidate.count <= base.v.count
      ) {
        const p = asPosition(candidate, base.p.variant)
        // 吃掉的明子不应重新出现。已知翻开的棋不能补回暗池，已知暗吃信息继续保留。
        if (p.variant === 'jieqi') {
          p.captured = { ...base.p.captured }
          for (const k of Object.keys(p.pool))
            p.pool[k] = Math.min(p.pool[k], base.p.pool[k] || 0)
        }
        if (!validate(p, { strict: false }))
          this.recovery = { p, board: v.board, time: now }
      }
    }
    return this.hold(
      result ? '正在交叉确认' : expected ? '等待落子回读' : '正在比对连续局面',
      now,
      elapsed > 2750 && trusted && this.votes >= 3 ? 'unresolved' : 'wait',
    )
  }
}

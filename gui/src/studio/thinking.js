import { MAX_DEPTH } from './hardware.js'
import {
  advance,
  countPieces,
  hasMove,
  hidden,
  keyOf,
  legal,
  parseMove,
  toFen,
  validate,
} from './position.js'

export const bound = (value, min, max, fallback) =>
  Math.max(
    min,
    Math.min(max, Math.round(Number.isFinite(+value) ? +value : fallback)),
  )
export const modes = {
  exact: '精确步时',
  time: '最长用时',
  depth: '固定深度',
  smart: '阶段配时',
}
export const budgets = [
  { name: '快棋', mode: 'exact', ms: 800 },
  { name: '标准', mode: 'exact', ms: 3000 },
  { name: '慢棋', mode: 'exact', ms: 8000 },
  { name: '抢时', mode: 'time', ms: 500 },
  { name: '定深', mode: 'depth', depth: 18, autoDepthMs: 5000 },
]
export const seconds = (ms) =>
  (Math.max(0, Number(ms) || 0) / 1000).toFixed(2).replace(/\.?0+$/, '') || '0'
export function timePlan(input) {
  return {
    mode: Object.hasOwn(modes, input.mode) ? input.mode : 'exact',
    ms: bound(input.ms, 100, 120000, 1100),
    depth: bound(input.depth, 1, MAX_DEPTH, 16),
    autoDepthMs: bound(input.autoDepthMs, 200, 120000, 5000),
    minMs: bound(input.minMs, 0, 30000, 0),
    earlyMs: bound(input.earlyMs, 100, 120000, 1000),
    endMs: bound(input.endMs, 100, 120000, 2000),
  }
}
export function describePlan(plan) {
  if (plan.mode === 'depth')
    return plan.depth + ' 层 · 最长 ' + seconds(plan.autoDepthMs) + ' 秒'
  if (plan.mode === 'smart')
    return (
      '阶段配时 · ' +
      [plan.earlyMs, plan.ms, plan.endMs].map(seconds).join(' / ') +
      ' 秒'
    )
  return modes[plan.mode] + ' ' + seconds(plan.ms) + ' 秒'
}

// 拆棋、前台托管、电脑对局和复盘的计时互不借用。精确模式直接长搜，达到单调时钟的截止点再要求终值。
export function decisionPlan(p, prefs, override) {
  const plan = timePlan(override || prefs)
  let detail = describePlan(plan),
    ms = plan.ms
  if (plan.mode === 'smart') {
    const ending = countPieces(p.cells) <= 12
    const opening = !ending && p.full <= 8 && countPieces(p.cells) >= 24
    ms = ending ? plan.endMs : opening ? plan.earlyMs : plan.ms
    detail =
      (ending ? '残局' : opening ? '开局' : '中局') +
      ' · 最长 ' +
      seconds(ms) +
      ' 秒'
  }
  const exact = plan.mode === 'exact'
  return {
    role: 'move',
    mode: exact ? 'infinite' : plan.mode === 'depth' ? 'depth' : 'time',
    exact,
    ms,
    depth: plan.depth,
    minMs: plan.minMs,
    finishMs: plan.mode === 'depth' ? plan.autoDepthMs : ms,
    detail,
    pv: prefs.pv,
  }
}

export function readPlan(prefs) {
  return {
    role: 'read',
    mode: 'infinite',
    live: true,
    pv: prefs.pv,
    detail: '持续分析',
  }
}
export function playingPlan(prefs, clockLeft = Infinity) {
  const ms = bound(
    Math.min(+prefs.aiMs || 1000, clockLeft / 14),
    100,
    120000,
    1000,
  )
  return {
    role: 'ai',
    mode: 'time',
    ms,
    finishMs: ms,
    pv: 1,
    detail: '电脑用时',
  }
}

// 预测只能由本轮同一正式着法带出的应手生成。即使坐标符合也不能预先填入未揭示或未证实的棋子。
export function prediction(origin, answer, actual, history = []) {
  if (!answer || answer.fen !== toFen(origin) || !answer.move)
    return { reason: '没有匹配上一手的引擎结果' }
  const a = parseMove(answer.move)
  if (!legal(origin, ...a) || a.some((i) => hidden(origin.cells[i])))
    return { reason: '本手涉及暗子，按实际揭示再预测', scout: true }
  if (toFen(advance(origin, answer.move)) !== toFen(actual))
    return { reason: '落子回读与计算起点不符' }
  const b =
    answer.ponder ||
    (answer.main?.pv?.[0] === answer.move ? answer.main.pv[1] : '')
  return responseBranch(actual, b, history)
}
export function responseBranch(actual, b, history = []) {
  if (!b || !/^[a-i]\d[a-i]\d$/.test(b) || !legal(actual, ...parseMove(b)))
    return { reason: '本手未给出可验证的预计应手', scout: true }
  if (parseMove(b).some((i) => hidden(actual.cells[i])))
    return { reason: '预计应手涉及翻子或暗吃，等实际揭示' }
  const p = advance(actual, b)
  if (
    validate(p) ||
    !hasMove(p) ||
    p.half >= 120 ||
    history.includes(keyOf(p)) ||
    history.includes(keyOf(actual))
  )
    return { reason: '终局或重复局面，等真实应手' }
  return { move: b, p, fen: toFen(p), before: toFen(actual) }
}
export function hit(forecast, proof) {
  return !!(
    forecast?.move &&
    proof.steps?.length === 1 &&
    !proof.uncertain &&
    forecast.move === proof.steps[0].uci &&
    !proof.steps[0].capture &&
    !proof.steps[0].reveal &&
    forecast.before === proof.before &&
    forecast.fen === toFen(proof.position) &&
    forecast.p.variant === proof.position.variant &&
    forecast.context === proof.context
  )
}

// 协议中的候选层和终值分开。多路中同一首着只出现一次，收束时把与终值一致的那行放在首位。
export function rankLines(lines, best = '') {
  const seen = new Set()
  const rows = lines.filter(
    (l) => l?.pv?.length && !l.bound && !seen.has(l.pv[0]) && seen.add(l.pv[0]),
  )
  if (best) {
    const i = rows.findIndex((l) => l.pv[0] === best)
    if (i < 0) return []
    rows.unshift(...rows.splice(i, 1))
  }
  return rows.map((l, i) => ({ ...l, rank: i + 1 }))
}

export function parseOption(line) {
  const raw = line.match(
    /^option name (.*?) type (spin|check|combo|string|button)(.*)$/,
  )
  if (!raw) return null
  const [, name, type, rest] = raw
  if (/file|path|log|network|book|syzygy|eval/i.test(name)) return null
  const field = (k) =>
    rest.match(new RegExp(' ' + k + ' (.*?)(?= (?:min|max|var) |$)'))?.[1]
  return {
    name,
    type,
    initial: field('default') || '',
    min: +field('min'),
    max: +field('max'),
    values: [...rest.matchAll(/ var (.*?)(?= var |$)/g)].map((x) => x[1]),
  }
}

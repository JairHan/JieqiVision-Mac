import {
  advance,
  choices,
  hasMove,
  hidden,
  keyOf,
  moves,
  opp,
  parseMove,
  readFen,
  toFen,
  validate,
} from './position.js'
import {
  analysisKey,
  makeAnalysisEntry,
  usableAnalysis,
} from './analysisLibrary.js'

export const maxBatch = 100000

export function cacheOptions(prefs, model, settings) {
  return {
    ...settings,
    resources: [prefs.threads, prefs.hash, prefs.tuning?.[model] || {}],
  }
}

// 先展开候选着，再覆盖其他合法着法。翻子按暗池剩余数量排序。
// 暗吃同时考虑身份未知和已补记两种情况，不把模拟信息写回实盘。
export function* continuations(p, preferred, alternatives = false) {
  const order = alternatives
    ? moves(p).filter((m) => !preferred.includes(m))
    : preferred
  const pool = (color) =>
    choices(p.pool, color).sort((a, b) => p.pool[b] - p.pool[a])
  for (const m of order) {
    const [from, to] = parseMove(m)
    const reveals = hidden(p.cells[from]) ? pool(p.turn) : ['']
    const captures = hidden(p.cells[to]) ? ['', ...pool(opp(p.turn))] : ['']
    for (const capture of captures)
      for (const reveal of reveals) yield advance(p, m, reveal, capture, false)
  }
}

// 推荐着优先延伸到对手应手，其他走法延后两层展开。
// 队列只保存父局面的 FEN 和候选首着，不一次性创建所有子局面。
export async function generateAnalysis({
  root,
  model,
  options,
  task,
  read,
  store,
  search,
  cancelled,
}) {
  const queue = []
  const seen = new Set()
  let failures = 0
  let first = true
  async function visit(p, depth) {
    const id = keyOf(p)
    if (seen.has(id)) return
    seen.add(id)
    if (validate(p) || !hasMove(p)) return
    const key = analysisKey(p, model, options)
    const query = { key, model, p, pv: options.pv }
    const previous = await read(key)
    if (cancelled()) return
    let entry = usableAnalysis(previous, query)
    if (entry) task.skipped++
    else {
      // 起点最容易再次遇到。短搜索缺少完整候选时重试一次，其余分支直接跳过。
      let fresh
      for (let attempt = 0; attempt < (depth === 0 ? 2 : 1); attempt++) {
        const answer = await search(p, {
          ...options,
          role: 'precompute',
          newGame: first,
        })
        first = false
        if (cancelled()) return
        fresh = makeAnalysisEntry({ key, model, variant: p.variant, answer })
        entry = usableAnalysis(fresh, query)
        if (entry) break
      }
      if (entry) {
        await store(fresh)
        task.done++
        failures = 0
      } else {
        task.failed++
        if (++failures >= 5)
          throw Error('连续 5 次未取得完整评分，请检查引擎或减少候选路数')
      }
    }
    const parent = [toFen(p), entry?.pv.map((line) => line.pv[0]) || []]
    if (parent[1].length) (queue[depth + 1] ??= []).push([parent, false])
    ;(queue[depth + 3] ??= []).push([parent, true])
  }
  await visit(root, 0)
  for (let i = 1; i < queue.length && task.done < task.target; i++) {
    for (const [[fen, preferred], alternatives] of queue[i] || []) {
      if (cancelled() || task.done >= task.target) return
      for (const child of continuations(
        readFen(fen, root.variant),
        preferred,
        alternatives,
      )) {
        if (cancelled() || task.done >= task.target) return
        await visit(child, i)
      }
    }
    queue[i] = null
  }
}

import {
  colorize,
  darkCount,
  keys,
  names,
  side,
  sides,
  stock,
  sumPool,
  team,
  toFen,
  validate,
} from './position.js'

// 盘外小棋子只代表已经移除的子。颜色取决于它在原窗口的上栏还是下栏，不取决于本地视图。
export function parseTray(tray, flipped) {
  if (!tray) return null
  const removed = {},
    privateFaces = {}
  let tokens = 0
  for (const row of ['top', 'bottom']) {
    const lower = row === 'bottom'
    const camp = lower !== !!flipped ? 'black' : 'red'
    for (const [kind, match, lead, dim] of tray[row] || []) {
      if (!Number.isInteger(kind) || kind < 1 || kind >= 7) continue
      if (match < (dim ? 835 : 795) || lead < 220) continue
      const c = colorize('KABNRCP'[kind], camp)
      removed[c] = (removed[c] || 0) + 1
      // 深色字面只记录使用者能看见的身份。导出公开谱时按私有信息处理。
      if (dim) privateFaces[c] = (privateFaces[c] || 0) + 1
      tokens++
    }
  }
  return tokens ? { removed, privateFaces } : null
}
export class TrayConsensus {
  reset() {
    this.key = ''
    this.seq = null
    this.latest = null
  }
  observe(picture, v, photo = false) {
    if (v.uncertain || v.manualReview || v.lifted || picture.cached) return null
    const known = parseTray(picture.tray, v.flipped)
    if (!known) {
      this.reset()
      return null
    }
    const key = v.board + '|' + v.flipped + '|' + JSON.stringify(known)
    const stable =
      key === this.key &&
      picture.sequence != null &&
      picture.sequence !== this.seq
    this.key = key
    this.seq = picture.sequence
    if (!stable && !photo) return null
    this.latest = known
    return known
  }
}

// 候选上界 = 原始库存 − 盘上明子 − 已确认移除。历史已经扣过的明子不能再扣，
// 未知暗吃不等同于少一枚指定棋种。按阵营独立校验，任何一侧低于盘上暗子数都拒绝该侧。
export function reconcilePool(p, facts, knownRemoved = {}) {
  if (p.variant !== 'jieqi')
    return { p, changed: false, changes: [], rejected: [] }
  const next = { ...p, pool: { ...p.pool }, captured: { ...p.captured } }
  const changes = [],
    rejected = []
  for (const color of sides) {
    const left = darkCount(p.cells, color)
    const missing = 16 - p.cells.filter((c) => side(c) === color).length
    const removed = facts?.removed || {}
    if (sumPool(removed, color) > missing) {
      rejected.push(color)
      continue
    }
    const proposal = {},
      known = {}
    let invalid = false
    for (const c of keys(color)) {
      const visible = p.cells.filter((x) => x === c).length
      const taken = Math.max(p.captured[c] || 0, facts?.privateFaces?.[c] || 0)
      const out = Math.max(
        removed[c] || 0,
        taken,
        (knownRemoved[c] || 0) + (p.captured[c] || 0),
      )
      const cap = stock[c] - visible - out
      if (cap < 0) {
        invalid = true
        break
      }
      if (taken) known[c] = taken
      proposal[c] = left ? Math.min(p.pool[c] || 0, cap) : 0
    }
    if (invalid || sumPool(proposal, color) < left) {
      rejected.push(color)
      continue
    }
    for (const c of keys(color)) {
      const diff = (p.pool[c] || 0) - proposal[c]
      if (diff > 0)
        changes.push({
          c,
          count: diff,
          text: team(color)[0] + names[c] + ' −' + diff,
        })
      if (proposal[c] > 0) next.pool[c] = proposal[c]
      else delete next.pool[c]
      if (known[c]) next.captured[c] = known[c]
    }
  }
  if (validate(next, { strict: false }))
    return { p, changed: false, changes: [], rejected: sides }
  return { p: next, changed: toFen(next) !== toFen(p), changes, rejected }
}

export function removedInHistory(doc, index = doc.cursor) {
  const counts = {}
  for (let i = index; i > 0; i = doc.nodes[i].parent) {
    const node = doc.nodes[i]
    if (node.source === 'edit') break
    if (node.taken in stock) counts[node.taken] = (counts[node.taken] || 0) + 1
  }
  return counts
}
export function poolLabel(p) {
  return sides.map((color) => {
    const actual = darkCount(p.cells, color)
    const unknown = Math.max(0, sumPool(p.pool, color) - actual)
    return { color, actual, unknown, known: sumPool(p.captured, color) }
  })
}

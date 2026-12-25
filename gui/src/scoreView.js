// 棋谱和复盘内部统一保留红方分数。只在呈现时转换一次，轮到对手也不会把我方优劣反过来。
export function scoreFor(redCp, side) {
  if (!Number.isFinite(redCp)) return null
  return redCp === 0 ? 0 : side === 'black' ? -redCp : redCp
}

export function mateLabel(distance, favorable) {
  const n = Math.abs(distance)
  if (n === 0) return favorable ? '已将死对方' : '我方被将死'
  if (n === 1) return favorable ? '绝杀' : '对方绝杀'
  return (favorable ? '' : '对方') + n + '步杀'
}

export function labelScore(cp, mate = false, side = 'red') {
  const mine = scoreFor(cp, side)
  if (mine == null) return '待分析'
  if (mate) return mateLabel(30000 - Math.abs(mine), mine > 0)
  return mine > 0 ? '+' + mine : String(mine)
}

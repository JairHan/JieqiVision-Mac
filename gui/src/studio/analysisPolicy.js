// 棋盘下方是我方；连线时以原窗口下方为准，不随本地朝向翻转。
// 人机对弈里把人类一方视为我方，电脑自己的回合仍需搜索才能走棋。
export function ownSideFor({ ai, linkedSide, flipped }) {
  if (ai === 'red') return 'black'
  if (ai === 'black') return 'red'
  return linkedSide || (flipped ? 'black' : 'red')
}

export function isOpponentTurn({ ai, turn, linkedSide, flipped }) {
  if (ai === 'both' || ai === turn) return false
  return turn !== ownSideFor({ ai, linkedSide, flipped })
}

export function shouldSkipOpponentSearch({
  ai,
  turn,
  linkedSide,
  flipped,
  analyzeOpponent,
  manual = false,
}) {
  return (
    !manual &&
    !analyzeOpponent &&
    isOpponentTurn({ ai, turn, linkedSide, flipped })
  )
}

// 0 只关闭对应的时间上限，连线自动走棋仍受另一个有效上限约束。
export function depthLimitMs(prefs, autoMove = false) {
  const search = prefs.depthSeconds * 1000
  const auto = autoMove ? prefs.autoDepthMs : 0
  return search && auto ? Math.min(search, auto) : search || auto || 0
}

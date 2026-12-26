import { decode, matchesSelection } from './vision.js'

// 回执先放宽「首着必须相同」的约束，再停止主动取帧。跟随器始终继续读真实棋盘。
// 等待超时没有投递含义，也不能据此清除已发着法。
export const receiptPlan = [650, 1550, 2800, 4400, 6500]
export const proofBackoff = [280, 480, 780]
export const landingBackoff = [180, 280, 540, 920, 1600]

export function squareOf(move, flipped) {
  const index = (9 - Number(move[1])) * 9 + move.charCodeAt(0) - 97
  return flipped ? 89 - index : index
}

// 木纹棋子可能被提起，导致普通的静态识别返回不确定。此时只允许刚才那一枚棋子
// 在原处呈选中态，原始 90 格和另一套检测框须共同支持同一局面。
export function selectedGrid(frame, previous, move) {
  if (!previous || !frame || frame.cached || frame.covered || frame.error)
    return null
  const source = squareOf(move, previous.flipped)
  try {
    for (const rows of [frame.jj?.squares, frame.woodCheck]) {
      if (rows?.some((v, i) => v?.[6] && i !== source)) return null
    }
    if (frame.jj?.squares?.[source]?.[6] && matchesSelection(frame, previous))
      return frame.jj.fit
    const view = decode(frame)
    if (
      view.uncertain ||
      view.manualReview ||
      view.review ||
      view.lifted ||
      view.flipped !== previous.flipped ||
      view.board !== previous.board
    )
      return null
    return view.fitted
  } catch {
    return null
  }
}

// 棋规层的两票与原生层的视觉两票必须来自相同的连续有效样本。
// 任一条件被破坏时丢弃已累计的票；宿主还会再次校验时效、几何、共享会话和手次。
export function landingVote(previous, move) {
  let sequence = 0,
    votes = 0
  return (answer) => {
    const grid =
      answer?.selected &&
      Number.isSafeInteger(answer.sequence) &&
      answer.sequence > sequence &&
      selectedGrid(answer.frame, previous, move)
    if (!grid) {
      votes = 0
      return null
    }
    sequence = answer.sequence
    if (++votes < 2 || !answer.permit) return null
    return { permit: answer.permit, sequence, grid }
  }
}

import { side, stock } from './position.js'
import { changeCapture } from './notation.js'

// 与 JJReader 的字形编号一致。只读原窗口下方，软件内翻转棋盘不影响归属。
const glyphs = 'KABNRCPXkabnrcpx'

export class CaptureTray {
  reset() {
    this.previous = null
    this.pending = null
    this.candidate = null
  }

  observe(doc, before, kind, cells, flipped, counts) {
    const enemy = flipped ? 'red' : 'black'
    if (this.enemy !== enemy || !['move', 'same'].includes(kind)) {
      this.reset()
      this.enemy = enemy
    }
    if (kind === 'move') {
      for (
        let id = doc.cursor;
        id >= 0 && id !== before;
        id = doc.nodes[id].parent
      ) {
        const node = doc.nodes[id]
        if (node.pair) {
          this.reset()
          break
        }
        if (side(node.taken) !== enemy) continue
        this.pending =
          node.taken === (flipped ? 'X' : 'x') && !node.capture
            ? { id, previous: this.previous }
            : null
        this.candidate = null
        this.previous = null
        break
      }
    }
    if (!Array.isArray(counts) || counts.length !== glyphs.length) return
    // 动画、裁切、角标漏读时，栏内总数与盘面不符。保留原基准等待后续帧。
    const missing = 16 - cells.filter((c) => side(c) === enemy).length
    // 兵卒角标可能大于 2。只允许有角标的兵卒解释差额，
    // 同一差额下其他种类的新增仍可确认，不把差额本身当作吃兵证据。
    const total = counts.reduce((a, b) => a + b, 0)
    const pawns = counts[flipped ? 6 : 14]
    const gap = missing - total
    if (
      counts.some(
        (n, i) =>
          n &&
          (side(glyphs[i]) !== enemy ||
            !Number.isInteger(n) ||
            n < 0 ||
            n > (stock[glyphs[i]] || 0)),
      ) ||
      gap < 0 ||
      (gap > 0 && (pawns < 2 || pawns + gap > 5))
    )
      return
    this.previous = { counts, gap }
    if (!this.pending?.previous) return
    const { id, previous } = this.pending
    if (previous.gap !== gap) return
    const diff = counts.map((n, i) => n - previous.counts[i])
    if (diff.filter(Boolean).length !== 1 || !diff.includes(1)) return
    const piece = glyphs[diff.indexOf(1)]
    if (this.candidate !== piece) {
      this.candidate = piece
      return
    }
    this.pending = null
    if (doc.nodes[id]?.capture) return
    try {
      const updated = changeCapture(doc, id, piece)
      doc.nodes = updated.nodes
      doc.date = Date.now()
      return piece
    } catch {
      // 暗池冲突或后续分支无法安全重放时，保留未知。
    }
  }
}

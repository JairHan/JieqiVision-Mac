import { hidden, side, stock } from './position.js'
import { capturesAt, changeCapture } from './notation.js'

// 与 JJReader 的字形编号一致。只读原窗口下方，软件内翻转棋盘不影响归属。
const glyphs = 'KABNRCPXkabnrcpx'
const empty = () => Array(glyphs.length).fill(0)

export class CaptureTray {
  reset() {
    this.enemy = null
    this.previous = null
    this.pending = []
    this.sample = null
  }

  // 等待棋盘稳定时也保留吃子栏证据，但不能凭这一帧改动棋谱。
  preview(counts) {
    if (Array.isArray(counts)) this.sample = counts
  }

  observe(doc, before, kind, cells, flipped, counts) {
    const enemy = flipped ? 'red' : 'black'
    const missing = 16 - cells.filter((c) => side(c) === enemy).length
    if (
      this.enemy !== enemy ||
      !['move', 'same', 'finishSlide'].includes(kind)
    ) {
      this.reset()
      this.enemy = enemy
      if (!missing) this.previous = empty()
    }
    if (kind === 'move' || kind === 'finishSlide') {
      // 一个确认帧可能跨多手。按时间排队，既不能覆盖上一手，也不能遗漏回吃前的吃子。
      const ids = []
      for (
        let id = doc.cursor;
        id > 0 && (id !== before || kind === 'finishSlide');
        id = doc.nodes[id].parent
      ) {
        if (capturesAt(doc, id).some((step) => side(step.taken) === enemy))
          ids.push(id)
        if (kind === 'finishSlide') break
      }
      this.pending.push(...ids.reverse())
      if (!this.previous && missing === this.pending.length)
        this.previous = empty()
    }
    if (!Array.isArray(counts) || counts.length !== glyphs.length) return
    const stable = this.sample && counts.every((n, i) => n === this.sample[i])
    this.sample = counts
    if (
      counts.some(
        (n, i) =>
          !Number.isInteger(n) ||
          n < 0 ||
          (n && (side(glyphs[i]) !== enemy || n > (stock[glyphs[i]] || 0))),
      )
    )
      return
    const total = counts.reduce((a, b) => a + b, 0)
    if (total > missing) return
    if (!this.previous) {
      if (total === missing - this.pending.length) this.previous = counts
      else if (stable && total === missing) {
        this.previous = counts
        this.pending = []
      }
      return
    }
    if (!stable || !this.pending.length) return
    // 栏位动画可以比走子慢一手。只消费新出现的数量对应的队首记录。
    const diff = counts.map((n, i) => n - this.previous[i])
    if (diff.some((n) => n < 0)) return
    const added = diff.reduce((a, b) => a + b, 0)
    if (!added || added > this.pending.length) return
    // 数字角标只能判定至少两兵。多手未确认且可能漏读叠兵时，不把新子错配给前一手。
    if (added < this.pending.length && this.previous[flipped ? 6 : 14] >= 2)
      return
    const unknown = []
    for (const id of this.pending.slice(0, added)) {
      const step = capturesAt(doc, id).find(
        (step) => side(step.taken) === enemy,
      )
      if (!step) return
      const face = step.capture || step.taken
      if (hidden(face)) unknown.push(id)
      else if (--diff[glyphs.indexOf(face)] < 0) return
    }
    // 多种未知棋子同时出现时不能推断先后，保留各自记录，后续吃子仍可识别。
    this.previous = counts
    this.pending.splice(0, added)
    if (!unknown.length || diff.filter(Boolean).length !== 1) return
    const piece = glyphs[diff.findIndex((n) => n > 0)]
    try {
      let updated = doc
      for (const id of unknown) updated = changeCapture(updated, id, piece)
      doc.nodes = updated.nodes
      doc.date = Date.now()
      return piece
    } catch {
      // 暗池冲突或后续分支无法安全重放时，保留未知。
    }
  }
}

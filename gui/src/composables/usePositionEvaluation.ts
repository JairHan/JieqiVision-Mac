import { labelScore } from '../scoreView.js'
import { computed, shallowRef } from 'vue'
import { MATE_SCORE_BASE } from '@/utils/constants'

type Score = {
  redCp: number
  mate: boolean
  text: string
}

type Evaluation = Score & {
  key: string
  lines: string[]
  previous: boolean
}

// 行棋方、剩余暗子和已吃暗子都会影响估值。忽略池中字母的排列顺序与画面朝向。
function positionKey(fen: string) {
  if (!fen) return ''
  const fields = fen.trim().split(/\s+/)
  const classic = !['w', 'b'].includes(fields[1])
  const pool = (s?: string) => (s?.match(/[a-z]\d+/gi) ?? []).sort().join('')
  const turn = fields[classic ? 2 : 1]
  const hidden = pool(fields[classic ? 1 : 2])
  const taken = classic || fields.length < 6 ? '' : pool(fields[3])
  return [fields[0], turn, hidden, taken, ...fields.slice(-2)].join(' ')
}

export function readMainScore(
  line: string,
  blackToMove: boolean,
): Score | null {
  if (!/^info\s/.test(line)) return null
  const index = line.match(/\bmultipv\s+(\d+)/)
  if (index && Number(index[1]) !== 1) return null
  const value = line.match(/\bscore\s+(cp|mate)\s+([+-]?\d+)\b/)
  if (!value) return null
  const raw = Number(value[2])
  if (!Number.isFinite(raw)) return null
  const mate = value[1] === 'mate'
  // UCI 以搜索根节点的行棋方为正，标记为 mate 0 表示该方已被将死。
  const cp = mate ? (raw > 0 ? 1 : -1) * (MATE_SCORE_BASE - Math.abs(raw)) : raw
  const redCp = blackToMove ? -cp : cp
  const text = labelScore(redCp, mate)
  return { redCp, mate, text }
}

export function usePositionEvaluation(game: any) {
  // 最佳着法与评分分别存放。收到 bestmove、readyok 或暂停时保留已确认的主线分数。
  const latest = shallowRef<Evaluation | null>(null)
  let root = ''
  let black = false
  const begin = (fen: string) => {
    root = positionKey(fen)
    black = root.split(' ')[1] === 'b'
  }
  const record = (line: string, lines: string[]) => {
    if (!root) return
    const primary = readMainScore(line, black)
    if (primary) {
      latest.value = {
        ...primary,
        key: root,
        lines: lines.filter(Boolean),
        previous: false,
      }
    } else if (
      latest.value?.key === root &&
      lines[0] === latest.value.lines[0] &&
      /\bmultipv\s+\d+/.test(line)
    ) {
      latest.value = { ...latest.value, lines: lines.filter(Boolean) }
    }
  }
  const clear = () => {
    latest.value = null
    root = ''
  }
  const shown = computed<Evaluation | null>(() => {
    const saved = latest.value
    if (!saved || !game?.generateFen) return null
    const key = positionKey(game.generateFen())
    const text = labelScore(saved.redCp, saved.mate, game.isBoardFlipped?.value ? 'black' : 'red')
    if (saved.key === key) return { ...saved, text }

    // 本地人机落子后通常不搜玩家的回合，只能展示明确标为“上手”的实际评分。
    // 切换投屏、中局导入及修改暗子池时不沿用其他局面的分数或主线。
    const i = game.currentMoveIndex?.value ?? 0
    const moves = game.history?.value
    const entry = moves?.[i - 1]
    if (!entry || entry.type !== 'move' || positionKey(entry.fen) !== key)
      return null
    const before = i === 1 ? game.initialFen?.value : moves[i - 2]?.fen
    if (!before || saved.key !== positionKey(before)) return null
    return { ...saved, lines: [], previous: true, text: '上手 ' + text }
  })
  return { begin, record, clear, shown }
}

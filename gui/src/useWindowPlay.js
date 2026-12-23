import { ref, computed, watch, onUnmounted } from 'vue'
import { decode, sideName } from './vision.js'
import { native } from './native'

// 所有开关和凭据仅在这一次选择窗口时有效，不写入用户配置或自动存档。
export function useWindowPlay({
  game,
  engine,
  mode,
  turn,
  state,
  warn,
  paused,
  auto,
  preview,
  analyse,
  sameFrame,
}) {
  const side = ref('red'),
    armed = ref(false),
    arming = ref(false),
    message = ref(''),
    needsPermission = ref(false)
  let key = '',
    generation = 0,
    expected = '',
    confirmTimer = 0,
    busy = false
  const allowed = computed(
    () =>
      mode.value === 'live' &&
      !!turn.value &&
      !!state.value &&
      !paused.value &&
      !preview.value &&
      !warn.value &&
      !state.value.uncertain &&
      !state.value.manualReview &&
      engine.isEngineLoaded.value &&
      game.validationStatus.value === '正常',
  )
  const hint = computed(() => {
    if (message.value) return message.value
    if (mode.value !== 'live') return '选择可用鼠标操作的投屏窗口后开启'
    if (!allowed.value) return '请先确认棋盘和当前行棋方'
    if (!armed.value) return '开启后会在投屏中点击，请先核对我方颜色'
    if (expected) return '已发送着法，等待投屏确认'
    return turn.value === side.value ? '正在等待皮卡鱼推荐着法' : '等待对方走棋'
  })
  function off(reason = '') {
    const was = armed.value || arming.value
    ++generation
    armed.value = false
    arming.value = false
    key = ''
    busy = false
    clearTimeout(confirmTimer)
    expected = ''
    if (was) native('disarm').catch(() => {})
    message.value = reason
    needsPermission.value = reason.includes('辅助功能')
  }
  async function toggle() {
    if (armed.value || arming.value) {
      off('自动走棋已关闭')
      return
    }
    if (!allowed.value || !sameFrame()) {
      message.value = '等待棋盘稳定后再开启'
      return
    }
    const attempt = ++generation
    arming.value = true
    message.value = '正在确认窗口和点击权限…'
    needsPermission.value = false
    try {
      const result = await native('arm', { side: side.value })
      if (generation !== attempt) return
      if (!allowed.value || !sameFrame()) {
        off('画面正在变化，请重新开启')
        return
      }
      key = result
      auto.value = true
      message.value = ''
      arming.value = false
      armed.value = true
      // 开启时重新搜索，避免使用开启之前的最佳着法。
      analyse()
    } catch (e) {
      if (attempt === generation) off(e.message || String(e))
    }
  }
  // 回读真实投屏作为唯一落子回执。自己一手与对手应手可能同时出现在下一次采样中。
  function changed(moves, prev, next) {
    if (!armed.value) return
    if (next.flipped !== prev.flipped || next.start) {
      off('棋盘方向或对局发生变化，请重新开启')
      return
    }
    const first = moves?.[0]
    if (
      !first ||
      first.turn === turn.value ||
      !game.getAllLegalMovesForCurrentPosition().includes(first.uci)
    ) {
      off('走棋顺序或着法异常，已关闭自动走棋')
      return
    }
    if (expected) {
      if (first.uci !== expected || turn.value !== side.value) {
        off('投屏着法与预期不符，请核对棋盘')
        return
      }
      clearTimeout(confirmTimer)
      expected = ''
      message.value = ''
    } else if (turn.value === side.value || moves.length > 1) {
      off('检测到手动落子或跳步，已关闭自动走棋')
    }
  }
  async function tryMove(move) {
    if (!move || !armed.value || turn.value !== side.value || expected || busy)
      return
    const original = state.value,
      session = generation,
      fen = game.generateFen()
    const valid = () =>
      session === generation &&
      armed.value &&
      auto.value &&
      allowed.value &&
      sameFrame() &&
      state.value === original &&
      turn.value === side.value &&
      game.sideToMove.value === side.value &&
      engine.bestMove.value === move &&
      game.generateFen() === fen &&
      engine.analysisBaseFen.value === fen &&
      !engine.isThinking.value &&
      !engine.isStopping.value &&
      !engine.isPondering.value
    if (!/^[a-i][0-9][a-i][0-9]$/.test(move)) {
      off('本局已结束或没有合法着法')
      return
    }
    if (!valid()) {
      off('行棋状态发生变化，已停止')
      return
    }
    const from = (9 - Number(move[1])) * 9 + move.charCodeAt(0) - 97
    if (
      original.cells[from] === '.' ||
      sideName(original.cells[from]) !== side.value ||
      !game.getAllLegalMovesForCurrentPosition().includes(move)
    ) {
      off('着法与当前棋盘不匹配，未点击')
      return
    }
    busy = true
    try {
      message.value = '正在复核投屏中的棋盘…'
      const proof = await native('recheck', { key, move, fen })
      if (session !== generation) return
      const fresh = decode(proof.frame)
      if (
        !valid() ||
        fresh.uncertain ||
        fresh.board !== original.board ||
        fresh.flipped !== original.flipped
      ) {
        off('复核时局面发生变化，未点击')
        return
      }
      expected = move
      message.value = '正在投屏中走棋 · ' + move
      await native('play', {
        key,
        move,
        fen,
        ticket: proof.ticket,
        flipped: fresh.flipped,
        grid: fresh.fitted,
        gap: 210,
      })
      if (session !== generation || expected !== move) return
      message.value = '等待投屏确认 · ' + move
      confirmTimer = setTimeout(() => {
        if (session === generation && expected === move)
          off('投屏未确认落子，已停止。请检查投屏是否支持鼠标反控')
      }, 4500)
    } catch (e) {
      if (session === generation) off(e.message || String(e))
    } finally {
      if (session === generation) busy = false
    }
  }
  watch(() => engine.bestMove.value, tryMove)
  watch(
    () => engine.isEngineLoaded.value,
    (ok) => {
      if (!ok && armed.value) off('引擎已断开')
    },
  )
  watch(auto, (v) => {
    if (!v && (armed.value || arming.value)) off('自动分析已关闭')
  })
  watch(side, () => {
    if (armed.value || arming.value) off('我方颜色已切换，请重新开启')
  })
  window.onMoveDisabled = (reason) => off(reason)
  onUnmounted(() => {
    off()
    delete window.onMoveDisabled
  })
  return {
    side,
    armed,
    arming,
    allowed,
    hint,
    needsPermission,
    off,
    toggle,
    changed,
  }
}

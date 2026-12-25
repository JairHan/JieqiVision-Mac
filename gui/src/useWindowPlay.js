import { ref, computed, watch, onUnmounted } from 'vue'
import { decode, sideName } from './vision.js'

// 所有开关和凭据仅在这一次选择窗口时有效，不写入用户配置或自动存档。
export function useWindowPlay({
  native,
  record = () => {},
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
  stable,
  gap = () => 210,
  route = () => 'mouse',
  device = () => '',
}) {
  // 解码器会把棋局统一成红下黑上。flipped 保存的是游戏窗口中谁在下方，
  // 它是走棋身份的唯一来源，不能随分析棋盘的本地翻转或上局的我方颜色而改变。
  const side = computed(() =>
      state.value ? (state.value.flipped ? 'black' : 'red') : '',
    ),
    // armed 是这次窗口共享的开关，held 只冻结当前棋局的执行，二者不能相互替代。
    armed = ref(false),
    held = ref(false),
    arming = ref(false),
    message = ref(''),
    needsPermission = ref(false)
  let key = '',
    generation = 0,
    expected = '',
    confirmTimer = 0,
    resumeTimer = 0,
    waitNext = false,
    newGame = false,
    focusOnResume = false,
    binding = false,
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
    if (!armed.value && !allowed.value) return '请先确认棋盘和当前行棋方'
    if (!armed.value)
      return route() === 'adb'
        ? '先在下方选择安卓设备，再开启触控'
        : '自动操作原窗口下方一方，请确保游戏窗口可见'
    if (expected) return '已发送着法，等待投屏确认'
    return turn.value === side.value ? '正在等待引擎推荐着法' : '等待对方走棋'
  })
  function off(reason = '') {
    const was = armed.value || arming.value
    ++generation
    clearTimeout(resumeTimer)
    resumeTimer = 0
    binding = waitNext = newGame = focusOnResume = false
    held.value = false
    armed.value = false
    arming.value = false
    key = ''
    busy = false
    clearTimeout(confirmTimer)
    expected = ''
    if (was) {
      native('disarm').catch(() => {})
      if (reason) record(reason)
    }
    message.value = reason
    needsPermission.value = /辅助功能|授权|权限|模拟点击/.test(reason)
  }
  function retryResume(delay = 360) {
    if (!armed.value || !held.value || waitNext || binding || resumeTimer)
      return
    const at = generation
    resumeTimer = setTimeout(async () => {
      resumeTimer = 0
      if (
        at !== generation ||
        !armed.value ||
        !held.value ||
        waitNext ||
        binding
      )
        return
      if (!allowed.value || !sameFrame() || !auto.value || !side.value) return
      const bottom = side.value,
        fen = game.generateFen()
      binding = true
      try {
        const ack = await native('resumeMove', {
          key,
          side: bottom,
          newGame,
          focus: focusOnResume,
        })
        if (at !== generation || !armed.value) return
        binding = false
        focusOnResume = false
        if (ack?.waiting) {
          message.value = '自动走棋已开启，等待游戏窗口置前'
          retryResume(850)
          return
        }
        if (!ack?.ready) {
          off('窗口授权已失效，请检查后重新开启')
          return
        }
        if (
          !allowed.value ||
          !sameFrame() ||
          bottom !== side.value ||
          fen !== game.generateFen()
        ) {
          hold('正在重新确认棋局', false, true)
          return
        }
        const changed = newGame
        newGame = false
        held.value = false
        message.value = ''
        record(
          (changed ? '新局继续自动走棋' : '恢复自动走棋') +
            ' · ' +
            (bottom === 'red' ? '执红' : '执黑'),
        )
        // 不使用结算前的箭头或缓存着法。只有本局新搜索完成且新帧一致才会点击。
        analyse()
      } catch (e) {
        if (at === generation) off(e.message || String(e))
      }
    }, delay)
  }
  function hold(reason, untilNext = false, force = false) {
    if (!armed.value) return
    if (!force && held.value && (waitNext || !untilNext)) return
    // 已发送但未回读时不重发。只在明确的结算/新局边界注销未完成的旧手。
    if (expected && !force && !untilNext) return
    clearTimeout(resumeTimer)
    resumeTimer = 0
    clearTimeout(confirmTimer)
    expected = ''
    binding = busy = false
    waitNext = untilNext
    held.value = true
    const at = ++generation
    message.value = reason
    record(reason)
    native('holdMove', { key }).catch((e) => {
      if (at === generation) off(e.message || '窗口授权已结束')
    })
    if (!untilNext) retryResume()
  }
  function beginRound(estimated = false) {
    if (!armed.value) return
    newGame = true
    focusOnResume = false
    hold(
      estimated
        ? '自动走棋已开启，等待确认新局轮次'
        : '自动走棋已开启，正在核对新局',
      false,
      true,
    )
  }
  function confirmTurn() {
    if (!armed.value) return
    focusOnResume = true
    hold('正在核对行棋方', false, true)
  }
  async function toggle() {
    if (armed.value || arming.value) {
      off('自动走棋已关闭')
      return
    }
    if (route() === 'adb' && !device()) {
      message.value = '请先检测并选择已授权的安卓设备'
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
      const result = await native('arm', {
        side: side.value,
        method: route(),
        serial: route() === 'adb' ? device() : '',
      })
      if (generation !== attempt) return
      if (!allowed.value || !sameFrame()) {
        off('画面正在变化，请重新开启')
        return
      }
      if (typeof result !== 'string' || !result) {
        off('没有取得走棋授权，未开启')
        return
      }
      key = result
      auto.value = true
      message.value = ''
      arming.value = false
      armed.value = true
      record('自动走棋已开启 · ' + (side.value === 'red' ? '执红' : '执黑'))
      // 开启时重新搜索，避免使用开启之前的最佳着法。
      analyse()
    } catch (e) {
      if (attempt === generation) off(e.message || String(e))
    }
  }
  // 回读真实投屏作为唯一落子回执。自己一手与对手应手可能同时出现在下一次采样中。
  function changed(moves, prev, next) {
    if (!armed.value || held.value) return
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
      record('已回读落子 · ' + expected)
      expected = ''
      message.value = ''
    } else if (turn.value === side.value || moves.length > 1) {
      off('检测到手动落子或跳步，已关闭自动走棋')
    }
  }
  async function tryMove(move) {
    if (
      !move ||
      !armed.value ||
      held.value ||
      turn.value !== side.value ||
      expected ||
      busy
    )
      return
    const original = state.value,
      session = generation,
      fen = game.generateFen()
    const valid = () =>
      session === generation &&
      armed.value &&
      !held.value &&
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
    // 动画期间不把上一次搜索当成授权。局面完全复原后再由独立新帧复核。
    if (stable && !stable.value) return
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
      // 短暂字形分歧允许再取得一帧。两次复核都在首次点击前，实际落子从不重发。
      let proof, fresh
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) {
          message.value = '等待遮挡消失后重新核对…'
          await new Promise((resolve) => setTimeout(resolve, 220))
        }
        if (session !== generation) return
        if (!valid()) {
          off('行棋状态已经变化，未点击')
          return
        }
        // 只在第一下点击之前重取短时被动画占用的画面。权限、焦点或着法改变时必须立即停止。
        proof = await native('recheck', { key, move, fen })
        if (session !== generation) return
        if (proof?.retry) {
          if (attempt === 1)
            throw Error(proof.reason || '暂时没有清晰新帧，未点击')
          continue
        }
        try {
          fresh = decode(proof.frame)
        } catch {
          fresh = null
        }
        if (
          fresh &&
          (fresh.board !== original.board || fresh.flipped !== original.flipped)
        ) {
          off('复核时局面发生变化，未点击')
          return
        }
        if (
          fresh &&
          proof?.ticket &&
          !fresh.uncertain &&
          !fresh.lifted &&
          !fresh.manualReview
        )
          break
        fresh = null
      }
      if (!fresh || !valid()) {
        off('复核画面不够清晰，未点击')
        return
      }
      expected = move
      record('已核对起点和终点 · ' + move)
      message.value = '正在投屏中走棋 · ' + move
      await native('play', {
        key,
        move,
        fen,
        ticket: proof.ticket,
        flipped: fresh.flipped,
        grid: fresh.fitted,
        gap: gap(),
      })
      if (session !== generation || expected !== move) return
      message.value = '等待投屏确认 · ' + move
      confirmTimer = setTimeout(() => {
        if (session === generation && expected === move) {
          // 动画或结算可能比引擎应手慢很多。保留 expected 用于迟来的回读，绝不再次补点。
          message.value = '等待投屏回读 · ' + move + '，不会重复点击'
          record(message.value)
        }
      }, 4500)
    } catch (e) {
      if (session === generation) off(e.message || String(e))
    } finally {
      if (session === generation) {
        busy = false
        // 极快的对手可能在投递确认返回前已走完，且引擎也给出了下一着。
        // 只接续已回读且局面不同的新着，绝不补发同一局面的点击。
        if (
          armed.value &&
          !expected &&
          sameFrame() &&
          turn.value === side.value &&
          game.generateFen() !== fen &&
          engine.analysisBaseFen.value === game.generateFen() &&
          engine.bestMove.value
        )
          queueMicrotask(() => tryMove(engine.bestMove.value))
      }
    }
  }
  watch(allowed, (ok) => {
    if (ok && held.value) retryResume()
  })
  watch(() => engine.bestMove.value, tryMove)
  if (stable)
    watch(stable, (ok) => {
      if (ok) tryMove(engine.bestMove.value)
    })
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
    // 已确认的新局允许换边，局内无预警的翻转仍暂停控制，不能突然替另一方下棋。
    if ((armed.value && !(held.value && newGame)) || arming.value)
      off('原窗口上下方已换，走棋已停止')
  })
  window.onMoveDisabled = (reason) => off(reason)
  onUnmounted(() => {
    off()
    delete window.onMoveDisabled
  })
  return {
    side,
    armed,
    held,
    hold,
    beginRound,
    confirmTurn,
    arming,
    allowed,
    hint,
    needsPermission,
    off,
    toggle,
    changed,
    expectedMove: () => expected,
  }
}

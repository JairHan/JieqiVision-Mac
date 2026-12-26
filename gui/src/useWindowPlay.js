import { ref, computed, watch, onUnmounted } from 'vue'
import { decode, sideName } from './vision.js'

// 所有开关和凭据仅在这一次选择窗口时有效，不写入用户配置或自动存档。
export function useWindowPlay({
  native,
  record = () => {},
  trace = () => {},
  identity = null,
  revalidate = null,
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
  // 工作台的原生协议能明确区分“尚未点击”和“已发送、等待回读”。经典端仍使用旧协议。
  resilient = false,
  checkingButton = () => false,
}) {
  // 解码器会把棋局统一成红下黑上。flipped 保存的是游戏窗口中谁在下方，
  // 它是走棋身份的唯一来源，不能随分析棋盘的本地翻转或上局的我方颜色而改变。
  const side = computed(() =>
      state.value ? (state.value.flipped ? 'black' : 'red') : '',
    ),
    // armed 是这次窗口共享的开关，held 只冻结当前棋局的执行，二者不能相互替代。
    armed = ref(false),
    once = ref(false),
    status = ref('idle'),
    receipt = ref(''),
    sending = ref(false),
    receiptMs = ref(0),
    retries = ref(0),
    held = ref(false),
    arming = ref(false),
    message = ref(''),
    needsPermission = ref(false),
    waitingForReceipt = ref(false)
  let key = '',
    generation = 0,
    expected = '',
    confirmTimer = 0,
    retryTimer = 0,
    retryLevel = 0,
    posting = false,
    resumeTimer = 0,
    waitNext = false,
    newGame = false,
    focusOnResume = false,
    binding = false,
    busy = false,
    submittedAt = 0,
    waitTimer = 0
  function stage(value, extra = {}) {
    status.value = value
    trace(value, { ...extra })
  }
  // 一旦可能已发出第一点，短时间关开开关也不能抹掉这手。仅在真正换盘、换手或确认从未投递时释放。
  let submitted = null
  function samePly() {
    return (
      identity &&
      submitted?.id === identity() &&
      submitted?.fen === game.generateFen()
    )
  }
  function restoreReceipt() {
    if (!samePly()) return false
    expected = submitted.move
    submittedAt = submitted.at
    message.value = '同一手已投递，继续等候回读'
    awaitReceipt(generation, expected)
    return true
  }
  const boardReady = computed(
    () =>
      mode.value === 'live' &&
      !!turn.value &&
      !!state.value &&
      !paused.value &&
      !preview.value &&
      !warn.value &&
      !state.value.uncertain &&
      !state.value.manualReview &&
      game.validationStatus.value === '正常',
  )
  const allowed = computed(
    () => boardReady.value && engine.isEngineLoaded.value,
  )
  // 引擎初次加载可能比棋盘识别慢，允许先开启，但必须等引擎就绪并重新绑定后才能发送。
  const canArm = computed(() => (resilient ? boardReady.value : allowed.value))
  const hint = computed(() => {
    if (message.value) return message.value
    if (mode.value !== 'live') return '选择可用鼠标操作的投屏窗口后开启'
    if (!armed.value && !canArm.value) return '请先确认棋盘和当前行棋方'
    if (!armed.value)
      return route() === 'adb'
        ? '先在下方选择安卓设备，再开启触控'
        : '自动操作原窗口下方一方，请确保游戏窗口可见'
    if (receipt.value) return '已发送着法，等待投屏确认'
    return turn.value === side.value ? '正在等待引擎推荐着法' : '等待对方走棋'
  })
  function clearRetry() {
    clearTimeout(retryTimer)
    retryTimer = retryLevel = 0
  }
  function clearReceipt() {
    clearTimeout(confirmTimer)
    receipt.value = ''
    waitingForReceipt.value = false
    expected = ''
  }
  // 只有原生层能证明还没有选子时才重新复核。退避期间不重复计算，也不持有旧点击凭据。
  function retryProof(reason) {
    if (!resilient) return off(reason)
    if (!armed.value || held.value || expected || retryTimer) return
    const at = generation
    retries.value++
    stage('等候复核', { retry: retryLevel + 1 })
    message.value = reason + '，正在自动复核'
    const delay = [280, 480, 780, 1200][Math.min(retryLevel++, 3)]
    if (retryLevel === 1) record(message.value)
    retryTimer = setTimeout(() => {
      retryTimer = 0
      if (at !== generation || !armed.value || held.value || expected) return
      tryMove(engine.bestMove.value)
    }, delay)
  }
  function awaitReceipt(session, move) {
    receipt.value = move
    const since = submittedAt || performance.now()
    stage('等待回读')
    const poll = () => {
      if (session !== generation || expected !== move) return
      if (!waitingForReceipt.value && performance.now() - since >= 4200) {
        // 超时仅放宽跟随器的首着约束。只有另一条经验证的合法路径或新局能释放发送锁。
        waitingForReceipt.value = true
        stage('回读延迟')
        message.value = '投屏回读较慢 · 正在同步 ' + move + '，不会重复点击'
        record(message.value)
      }
      if (!resilient) return
      if (!checkingButton() && !posting) native('retry').catch(() => {})
      confirmTimer = setTimeout(poll, waitingForReceipt.value ? 2500 : 1100)
    }
    confirmTimer = setTimeout(poll, resilient ? 1100 : 4500)
  }
  function off(reason = '') {
    const was = armed.value || arming.value
    clearTimeout(waitTimer)
    if (was) stage('关闭')
    once.value = false
    ++generation
    clearTimeout(resumeTimer)
    resumeTimer = 0
    binding = waitNext = newGame = focusOnResume = false
    held.value = false
    armed.value = false
    arming.value = false
    key = ''
    busy = false
    clearRetry()
    clearReceipt()
    if (was) {
      native('disarm').catch(() => {})
      if (reason) record(reason)
      engine.invalidate?.()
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
      if (
        !allowed.value ||
        !sameFrame() ||
        (!auto.value && !once.value) ||
        !side.value ||
        checkingButton()
      )
        return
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
        stage('已恢复')
        analyse('resume')
      } catch (e) {
        if (at === generation) off(e.message || String(e))
      }
    }, delay)
  }
  function hold(reason, untilNext = false, force = false) {
    if (!armed.value) return
    if (once.value) return off('单步确认已失效，请核对后重试')
    if (!force && held.value && (waitNext || !untilNext)) return
    // 已发送但未回读时不重发。只在明确的结算/新局边界注销未完成的旧手。
    if (expected && !force && !untilNext) return
    clearTimeout(resumeTimer)
    resumeTimer = 0
    clearRetry()
    clearReceipt()
    binding = busy = false
    waitNext = untilNext
    held.value = true
    stage(untilNext ? '等待新局' : '校对中')
    const at = ++generation
    message.value = reason
    record(reason)
    native('holdMove', { key }).catch((e) => {
      if (at === generation) off(e.message || '窗口授权已结束')
    })
    if (!untilNext) retryResume()
  }
  function beginRound(estimated = false) {
    submitted = null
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
  async function toggle(single = null) {
    // 只有已显示给用户确认的正式着法能进入单步模式。模板监听器传入的 DOM 事件不算提交请求。
    if (!single?.task) single = null
    if (armed.value || arming.value) {
      off('自动走棋已关闭')
      return
    }
    if (route() === 'adb' && !device()) {
      message.value = '请先检测并选择已授权的安卓设备'
      return
    }
    if (!canArm.value || !sameFrame()) {
      message.value = '等待棋盘稳定后再开启'
      return
    }
    if (single && samePly()) return off('这一手已投递，请等待画面回读')
    const attempt = ++generation
    once.value = !!single
    stage('授权中')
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
      if ((!allowed.value || !sameFrame()) && !resilient) {
        off('画面正在变化，请重新开启')
        return
      }
      if (typeof result !== 'string' || !result) {
        off('没有取得走棋授权，未开启')
        return
      }
      key = result
      if (single) {
        if (
          !allowed.value ||
          !sameFrame() ||
          turn.value !== side.value ||
          single.fen !== game.generateFen()
        )
          return off('棋盘已变，单步取消')
        const ack = await native('claimSearch', { key, ...single })
        if (generation !== attempt) return
        if (
          !ack?.ready ||
          !allowed.value ||
          !sameFrame() ||
          !engine.claim?.(single)
        )
          return off('本手已过期，请重新分析')
        arming.value = false
        armed.value = true
        message.value = '仅执行本手'
        stage('已确认')
        tryMove(single.move)
        return
      }
      auto.value = true
      message.value = ''
      arming.value = false
      armed.value = true
      record('自动走棋已开启 · ' + (side.value === 'red' ? '执红' : '执黑'))
      if (restoreReceipt()) return
      if (!allowed.value || !sameFrame()) {
        hold(
          engine.isEngineLoaded.value
            ? '正在等候棋盘稳定，随后自动恢复'
            : '自动走棋已开启，正在等候引擎就绪',
        )
        return
      }
      // 开启时重新搜索，避免使用开启之前的最佳着法。
      stage('已开启')
      analyse('armed')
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
    clearRetry()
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
        if (resilient && waitingForReceipt.value)
          hold('已确认不同的合法着法，正在同步', false, true)
        else off('投屏着法与预期不符，请核对棋盘')
        return
      }
      submitted = null
      record('已回读落子 · ' + expected)
      receiptMs.value = Math.max(0, Math.round(performance.now() - submittedAt))
      stage('已回读', { ms: receiptMs.value, steps: moves.length })
      if (once.value) return off('单步已回读')
      clearReceipt()
      message.value = ''
    } else if (turn.value === side.value || moves.length > 1) {
      if (resilient) hold('已同步连续着法，正在复核轮次', false, true)
      else off('检测到手动落子或跳步，已关闭自动走棋')
    }
  }
  async function tryMove(move) {
    if (
      !move ||
      !armed.value ||
      held.value ||
      turn.value !== side.value ||
      expected ||
      retryTimer ||
      checkingButton() ||
      posting ||
      busy
    )
      return
    const original = state.value,
      session = generation,
      fen = game.generateFen(),
      ticket = engine.ticket?.value
    if (engine.ticket && !ticket) return
    if (ticket?.earliest > performance.now()) {
      clearTimeout(waitTimer)
      waitTimer = setTimeout(
        () => {
          if (session === generation) tryMove(move)
        },
        Math.ceil(ticket.earliest - performance.now()),
      )
      return
    }
    const valid = () =>
      session === generation &&
      armed.value &&
      !held.value &&
      (auto.value || once.value) &&
      (!ticket ||
        (engine.ticket?.value?.task === ticket.task &&
          ticket.move === move &&
          ticket.fen === fen &&
          performance.now() >= ticket.earliest)) &&
      allowed.value &&
      sameFrame() &&
      state.value?.board === original?.board &&
      state.value?.flipped === original?.flipped &&
      !checkingButton() &&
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
      if (resilient) return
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
      const recheckAt = performance.now()
      stage('复核中', { task: ticket?.task })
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
          retryProof('正在同步当前局面')
          return
        }
        // 只在选子前重取画面。窗口授权中止会返回错误，短时失焦则等待原窗口再次可见。
        proof = await native('recheck', { key, move, fen, task: ticket?.task })
        if (session !== generation) return
        if (proof?.sent) {
          expected = move
          message.value = '当前局面已发送，等待回读'
          awaitReceipt(session, move)
          return
        }
        if (proof?.retry) {
          if (proof.rebind && resilient) {
            engine.invalidate?.()
            hold('引擎着法已过期，正在重新分析')
            return
          }
          if (attempt === 1 || proof.waiting) {
            retryProof(proof.reason || '暂时没有清晰新帧')
            return
          }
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
          retryProof('复核时画面有变化')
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
      if (fresh && revalidate && !revalidate(proof.frame, fresh)) {
        retryProof('已吃区变化，正在重新核对暗子池')
        return
      }
      if (!fresh || !valid()) {
        retryProof('正在等待清晰棋盘')
        return
      }
      expected = move
      if (restoreReceipt()) return
      submittedAt = performance.now()
      const attempt = { id: identity?.(), move, fen, at: submittedAt }
      if (identity) submitted = attempt
      receipt.value = move
      posting = session
      sending.value = true
      stage('提交中', {
        ms: Math.round(submittedAt - recheckAt),
        task: ticket?.task,
      })
      record('已核对起点和终点 · ' + move)
      message.value = '正在投屏中走棋 · ' + move
      const delivery = await native('play', {
        key,
        move,
        fen,
        ticket: proof.ticket,
        task: ticket?.task,
        flipped: fresh.flipped,
        grid: fresh.fitted,
        gap: gap(),
      })
      if (delivery?.defer && submitted === attempt) submitted = null
      if (session !== generation || expected !== move) return
      if (delivery?.defer) {
        clearReceipt()
        retryProof(delivery.defer)
        return
      }
      clearRetry()
      stage(delivery?.partial ? '选子待核对' : '已投递', {
        ms: Math.round(performance.now() - submittedAt),
      })
      message.value = delivery?.partial || '等待投屏确认 · ' + move
      if (delivery?.partial) record(message.value)
      awaitReceipt(session, move)
    } catch (e) {
      if (session === generation) off(e.message || String(e))
    } finally {
      if (posting === session) {
        posting = false
        sending.value = false
      }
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
    if (!ok) return
    if (held.value) retryResume()
    else if (resilient) tryMove(engine.bestMove.value)
  })
  watch(() => engine.bestMove.value, tryMove)
  if (engine.ticket)
    watch(
      () => engine.ticket.value?.task,
      () => tryMove(engine.bestMove.value),
    )
  if (stable)
    watch(stable, (ok) => {
      if (ok) tryMove(engine.bestMove.value)
    })
  watch(
    () => engine.isEngineLoaded.value,
    (ok) => {
      if (!ok && armed.value) {
        if (resilient) hold('引擎重连中，恢复后自动复核')
        else off('引擎已断开')
      }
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
    once,
    status,
    receipt,
    receiptMs,
    retries,
    sending,
    held,
    hold,
    beginRound,
    confirmTurn,
    arming,
    allowed,
    hint,
    needsPermission,
    waitingForReceipt,
    off,
    toggle,
    changed,
    expectedMove: () => expected,
    expectedForFollow: () => (waitingForReceipt.value ? '' : expected),
    posting: () => !!posting,
    // 只由工作台在同一已授权连线内调用，补回被动画或异步回调错过的响应。
    recover() {
      if (
        !armed.value ||
        once.value ||
        expected ||
        posting ||
        busy ||
        !allowed.value ||
        !sameFrame()
      )
        return
      if (held.value) return retryResume()
      if (
        turn.value !== side.value ||
        engine.isThinking.value ||
        engine.isStopping.value
      )
        return
      if (
        engine.bestMove.value &&
        engine.analysisBaseFen.value === game.generateFen()
      )
        tryMove(engine.bestMove.value)
      else analyse('recover')
    },
  }
}

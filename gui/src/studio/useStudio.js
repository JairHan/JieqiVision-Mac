import { scoreFor, labelScore } from '../scoreView.js'
import { computed, reactive, watch, onMounted, onUnmounted } from 'vue'
import { native, windows } from '../native'
import {
  initial,
  toFen,
  readFen,
  validate,
  moves,
  legal,
  parseMove,
  hidden,
  side,
  opp,
  team,
  names,
  keys,
  homeBack,
  advance,
  drawPiece,
  estimatePool,
  modeTitle,
  notation,
  inCheck,
  hasMove,
  destinations,
  asMove,
  keyOf,
  darkCount,
} from './position.js'
import {
  documentFor,
  stateOf,
  pathTo,
  lineOf,
  append,
  recordMoves,
  changeCapture,
  promote,
  prune,
  readText,
  readDocument,
  pgn,
  grade,
} from './notation.js'
import {
  loadValue,
  saveValue,
  restored,
  bookRows,
  addBook,
  saveGame,
  getGame,
  listGames,
  starGame,
  deleteGame,
} from './library.js'
import { modelKey, selectedModel, models } from './models.js'
import { createEngine } from './engine.js'
import {
  depthLimitMs,
  isOpponentTurn,
  ownSideFor,
  shouldSkipOpponentSearch,
} from './analysisPolicy.js'
import {
  analysisKey,
  clearAnalysis,
  countAnalysis,
  makeAnalysisEntry,
  readAnalysis,
  storeAnalysis,
  usableAnalysis,
} from './analysisLibrary.js'
import { lessons } from './lessons.js'
import { useLink } from './useLink.js'
import {
  clampInteger,
  MAX_DEPTH_SECONDS,
  normalizeEngineSettings,
} from './hardware.js'
import { readXQF, convertXQFToJieqiNotation } from '../utils/xqf'

export function useStudio() {
  const prefs = reactive({
    ...{
      variant: 'jieqi',
      xiangqiModel: 'pika-next',
      jieqiModel: 'jieqi',
      theme: 'auto',
      surface: 'maple',
      style: 'ink',
      coords: true,
      guide: true,
      arrows: true,
      sound: false,
      threads: 2,
      hash: 64,
      mode: 'time',
      ms: 1100,
      depth: 16,
      depthSeconds: 10,
      autoDepthMs: 5000,
      pv: 3,
      auto: true,
      analyzeOpponent: false,
      analysisLibrary: false,
      reviewMs: 450,
      reveal: 'random',
      hz: 12,
      reader: 'auto',
      gap: 210,
      clock: 0,
      inc: 0,
      book: false,
      autoCollectGames: true,
      blind: false,
    },
    ...loadValue('prefs', {}),
  })
  if (!['jieqi', 'xiangqi'].includes(prefs.variant)) prefs.variant = 'jieqi'
  Object.assign(prefs, normalizeEngineSettings(prefs, prefs))
  prefs.depthSeconds = clampInteger(prefs.depthSeconds, 0, MAX_DEPTH_SECONDS, 10)
  const s = reactive({
    compact: false,
    solved: loadValue('solved', {}),
    doc: restored(prefs.variant),
    tab: 'analysis',

    selected: -1,
    flipped: false,
    modal: '',
    text: '',
    toast: '',
    toastError: false,

    ai: 'off',
    editing: null,
    brush: 'R',
    pending: null,
    captureReview: null,
    preview: null,
    review: null,
    book: loadValue('book', {}),
    shelf: [],
    query: '',
    form: {},
    training: null,
    autoReplay: false,

    showTools: false,
    playClock: { red: 0, black: 0, active: false, paused: false },
    analysisMode: '',
    analysisHit: false,
    analysisCount: 0,
  })
  const pos = computed(() => stateOf(s.doc))
  const current = computed(() => s.doc.nodes[s.doc.cursor])
  const line = computed(() => lineOf(s.doc))
  const activePos = computed(() => s.editing || s.preview?.p || pos.value)
  const book = computed(() => bookRows(pos.value, s.book))
  // 玩家在棋盘上点选一枚子后，可限定只比较这枚子的合法走法。
  function analysePiece() {
    if (s.selected < 0 || !playable()) return
    const options = destinations(pos.value, s.selected).map((j) =>
      asMove(s.selected, j),
    )
    if (!options.length) return notify('此子没有合法着法')
    s.selected = -1
    stopSearch()
    runSearch(true, { only: options }, true)
  }
  const targets = computed(() =>
    s.selected < 0 ? [] : destinations(pos.value, s.selected),
  )
  const check = computed(() => inCheck(pos.value))
  const variant = computed(() => s.doc.variant)
  const playerAI = () => s.ai === 'both' || s.ai === pos.value.turn
  let toastTimer = 0,
    replayTimer = 0,
    saveTimer = 0,
    aiTimer = 0,
    clockTimer = 0,
    clockBase = 0,
    job = 0,
    reviewId = 0,
    analysisWriteWarned = false,
    disposed = false
  // 这是当前工作台的状态，不随自动存档或用户偏好恢复。打谱区实际落子、跳步或明确分析才激活。
  let localReady = false
  const engine = createEngine(native, prefs, {
    keepAlive: () =>
      !!(
        link?.control.armed.value &&
        link.ui.mode === 'live' &&
        !link.ui.paused
      ),
    onDisconnect: () => {
      // 走棋授权针对窗口，引擎断开只撤销旧搜索；重新握手后由走棋模块重新绑定当前局面。
      link?.control.hold('引擎重连中，恢复后自动复核')
      if (s.ai !== 'off') s.ai = 'off'
    },
  })
  const e = engine.ui
  const model = computed(() => selectedModel(variant.value, prefs))
  function changeEngine(id) {
    const mode = variant.value
    if (id === model.value.id || !models[mode].some((m) => m.id === id)) return
    if (s.review || s.training || s.preview) return
    // 切换保持棋盘与棋谱，旧引擎的着法和控制票据一并失效。
    link.control.off('已切换引擎，请确认后再开启自动走棋')
    if (link.series.state.armed) link.series.stop('切换引擎后请重新开启续盘')
    stopSearch()
    prefs[modelKey(mode)] = id
    engine.standby(mode, true)
    refresh()
    notify('已切换至 ' + model.value.name)
  }
  const evalOf = computed(() => {
    if (skippedOpponent.value) return null
    if (e.fen === current.value.fen) {
      if (e.pv[0]) return { ...e.pv[0], move: e.best || e.pv[0].pv[0] }
      // 新一轮搜索只展示最终结果。不要回退到上一次保存的评分，否则评分
      // 与候选会短暂来自不同轮次。
      if (e.best || e.phase === 'thinking' || e.phase === 'stopping')
        return null
    }
    return current.value.score?.model === e.model ? current.value.score : null
  })
  const result = computed(() => {
    if (s.doc.result !== '*' && !current.value.children.length)
      return s.doc.result === '1-0'
        ? '红方胜'
        : s.doc.result === '0-1'
          ? '黑方胜'
          : '和棋'
    const p = pos.value
    if (!hasMove(p))
      return team(opp(p.turn)) + '胜 · ' + (check.value ? '将死' : '困毙')
    if (p.half >= 120) return '和棋 · 六十回合未吃子'
    const path = pathTo(s.doc),
      same = path.filter(
        (id) =>
          s.doc.nodes[id].fen.split(' ').slice(0, 4).join(' ') ===
          current.value.fen.split(' ').slice(0, 4).join(' '),
      )
    if (same.length >= 3) {
      // 日常练习用三次同局面和单方连续将军判定；复杂长捉交由用户按赛事棋例复核。
      const cycle = path
        .slice(path.indexOf(same.at(-3)) + 1)
        .map((i) => stateOf(s.doc, i))
      const checks = ['red', 'black'].filter((color) =>
        cycle.filter((p) => p.turn === color).every((p) => inCheck(p)),
      )
      return checks.length === 1
        ? team(checks[0]) + '胜 · 对方长将'
        : '和棋 · 三次重复'
    }
    return ''
  })
  function notify(text, error = false) {
    s.toast = String(text)
    s.toastError = error
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (s.toast = ''), error ? 5300 : 2600)
  }
  async function safe(action) {
    try {
      return await action()
    } catch (err) {
      notify(err?.message || String(err), true)
      return null
    }
  }
  function persist() {
    if (s.training || link.ui.mode) return
    if (!saveValue('last:' + variant.value, s.doc))
      notify('自动保存空间不足，请导出棋谱', true)
  }
  watch(prefs, () => saveValue('prefs', prefs), { deep: true })
  watch(
    () => [
      s.doc.cursor,
      s.doc.id,
      s.doc.date,
      current.value.comment,
      current.value.mark,
      current.value.score,
      s.doc.result,
      s.doc.title,
      s.doc.players.red,
      s.doc.players.black,
    ],
    () => {
      clearTimeout(saveTimer)
      saveTimer = setTimeout(persist, 320)
    },
  )
  watch(
    () => s.doc.cursor,
    () => {
      s.selected = -1
      s.preview = null
    },
  )
  function saveScore(node, entry, m) {
    if (!entry) return
    node.score = {
      model: e.model,
      cp: entry.cp,
      mate: entry.mate,
      depth: entry.depth,
      move: m || entry.pv[0],
      pv: entry.pv.slice(0, 20),
    }
  }
  function stopSearch(reset = true, keepResult = false) {
    clearTimeout(aiTimer)
    ++job
    engine.cancel(reset, keepResult)
    s.analysisMode = ''
    s.analysisHit = false
  }
  function stopReview() {
    if (!s.review) return
    ++reviewId
    s.review = null
    stopSearch()
  }
  function stopReplay() {
    s.autoReplay = false
    clearInterval(replayTimer)
  }
  function quiesce() {
    localReady = false
    stopReview()
    stopReplay()
    stopSearch()
    if (s.modal === 'capture') s.modal = ''
    s.captureReview = null
    s.ai = 'off'
    s.playClock.active = false
    s.preview = null
    s.pending = null
    s.selected = -1
    s.training = null
    s.editing = null
  }
  function shouldAuto() {
    return (
      (!s.playClock.active || !s.playClock.paused) &&
      !s.autoReplay &&
      !s.editing &&
      !s.training &&
      !s.review &&
      !s.pending &&
      !s.captureReview &&
      !s.preview &&
      !disposed &&
      !link.ui.paused &&
      (!link.ui.mode ||
        (link.ui.known &&
          link.ui.locked &&
          link.ui.phase === 'locked' &&
          !link.ui.manual &&
          !link.ui.pending &&
          !link.series.state.triggered &&
          !link.series.state.checkingButton)) &&
      !result.value
    )
  }
  function rememberAnalysis(key, modelId, variantName, answer) {
    const entry = makeAnalysisEntry({
      key,
      model: modelId,
      variant: variantName,
      answer,
    })
    if (!entry) return
    storeAnalysis(entry)
      .then(() => countAnalysis())
      .then((count) => {
        s.analysisCount = count
      })
      .catch(() => {
        if (analysisWriteWarned) return
        analysisWriteWarned = true
        notify('本地局面库写入失败，请检查浏览器存储空间', true)
      })
  }
  async function refreshAnalysisCount() {
    try {
      s.analysisCount = await countAnalysis()
    } catch {
      s.analysisCount = 0
    }
  }
  async function clearAnalysisCache() {
    try {
      await clearAnalysis()
      s.analysisCount = 0
      if (s.analysisHit) s.analysisMode = ''
      s.analysisHit = false
      notify('已清空本地局面库')
    } catch {
      notify('无法清空本地局面库', true)
    }
  }
  async function runSearch(
    force = false,
    extra = {},
    manual = false,
    recompute = false,
  ) {
    if (!shouldAuto()) return
    if (!link.ui.mode) {
      if (force || playerAI()) localReady = true
      if (!localReady) return
    }
    // 新局等待走棋模块重新绑定时，由绑定成功后的分析请求启动搜索，避免抢先对上一局发 go。
    if (link.control.held.value && !link.ui.estimated && !force) return
    // 对方回合可只维持引擎握手，让窗口走棋授权立即可用。手动分析不受这个开关限制。
    if (
      (!force && !prefs.auto && !playerAI()) ||
      shouldSkipOpponentSearch({
        ...perspective.value,
        turn: pos.value.turn,
        analyzeOpponent: prefs.analyzeOpponent,
        manual,
      })
    ) {
      if (link.ui.mode === 'live' && e.phase === 'off')
        engine.wake(variant.value)
      return
    }
    const p = pos.value,
      player = playerAI()
    const token = ++job,
      doc = s.doc,
      index = doc.cursor,
      node = current.value
    const ok = () =>
      token === job &&
      doc === s.doc &&
      index === doc.cursor &&
      node.fen === current.value.fen &&
      !disposed
    if (player && prefs.book) {
      const hit = book.value.find((b) => b.own && b.priority > 0)
      if (hit) {
        aiTimer = setTimeout(() => {
          if (ok() && playerAI()) move(hit.move, 'book')
        }, 280)
        return
      }
    }
    s.analysisMode = extra.only ? '指定棋子' : player ? '电脑思考' : '局面分析'
    s.analysisHit = false
    const settings = {
      mode: prefs.mode,
      depth: prefs.depth,
      ms: prefs.ms,
      pv: player ? 1 : prefs.pv,
      ...extra,
    }
    // 人机对局只把该方可知的暗池交给引擎。对手暗吃的己方子身份不可用于推荐。
    if (s.ai !== 'off' && p.variant === 'jieqi') {
      const view = { ...p, pool: { ...p.pool }, captured: { ...p.captured } }
      for (const c of keys(p.turn)) {
        if (darkCount(p.cells, p.turn))
          view.pool[c] = (p.pool[c] || 0) + (p.captured[c] || 0)
        delete view.captured[c]
      }
      settings.engineFen = toFen(view)
    }
    if ((player || link.control.armed.value) && settings.mode === 'infinite')
      settings.mode = 'time'
    if (player && s.playClock.active) {
      settings.mode = 'time'
      settings.ms = Math.min(
        settings.ms,
        Math.max(100, (s.playClock[p.turn] * 1000) / 14),
      )
    }
    if (player && settings.mode === 'time')
      settings.ms = Math.max(220, settings.ms)
    const autoMove =
      link.control.armed.value &&
      p.turn === link.control.side.value &&
      !link.ui.estimated
    if (settings.mode === 'depth')
      settings.finishMs = depthLimitMs(prefs, autoMove)
    else if (autoMove && settings.mode === 'time')
      settings.finishMs = Number(settings.ms) + 1000
    const modelId = e.model || model.value.id
    const pvCount = Math.min(5, Math.max(1, Math.floor(+settings.pv || 1)))
    const cacheKey = extra.only ? '' : analysisKey(p, modelId, settings)
    if (cacheKey && prefs.analysisLibrary && !recompute) {
      let cached = null
      try {
        cached = usableAnalysis(await readAnalysis(cacheKey), {
          key: cacheKey,
          model: modelId,
          p,
          pv: pvCount,
        })
      } catch {}
      if (!ok()) return
      if (cached) {
        const answer = {
          move: cached.move,
          pv: cached.pv,
          main: cached.pv[0],
          fen: toFen(p),
        }
        engine.present(p, answer)
        s.analysisMode = '本地局面库'
        s.analysisHit = true
        saveScore(node, answer.main, answer.move)
        if (player && playerAI() && shouldAuto()) {
          aiTimer = setTimeout(() => {
            if (ok() && playerAI() && shouldAuto()) move(answer.move, 'engine')
          }, 135)
        }
        return
      }
    }
    engine.search(p, settings).then((answer) => {
      if (!ok()) return
      s.analysisMode = extra.only ? '指定棋子' : ''
      s.analysisHit = false
      if (!answer) {
        if (player) {
          s.ai = 'off'
          notify(e.detail || '电脑停止思考，已切换回手动走棋', true)
        }
        return
      }
      if (!extra.only) saveScore(node, answer.main, answer.move)
      if (cacheKey && prefs.analysisLibrary && answer.main)
        rememberAnalysis(cacheKey, modelId, p.variant, answer)
      if (player && playerAI() && shouldAuto()) {
        aiTimer = setTimeout(() => {
          if (ok() && playerAI() && shouldAuto()) move(answer.move, 'engine')
        }, 135)
      }
    })
  }
  function refresh(force = false) {
    stopSearch()
    engine.standby(variant.value)
    runSearch(force)
  }
  function toggleSearch() {
    if (s.review) return stopReview()
    if (s.editing || s.training || s.pending) return
    if (link.control.armed.value) link.control.off('已停止分析')
    if (e.phase === 'thinking' || e.phase === 'stopping') {
      // 手动停止时保留停止瞬间已算出的最好结果；取消或换局面不会走这里。
      const saveCurrent =
        s.analysisMode === '局面分析' &&
        e.fen === current.value.fen &&
        e.phase === 'thinking'
      stopSearch(false, true)
      if (saveCurrent && e.pv[0]) saveScore(current.value, e.pv[0])
      s.ai = 'off'
      return
    }
    if (result.value) {
      notify(result.value)
      return
    }
    if (link.ui.mode && !link.ui.known) {
      notify('请选择轮到哪方走棋')
      return
    }
    runSearch(true, {}, true, s.analysisHit)
  }
  function startAi(color) {
    if (link.ui.mode || s.editing || s.pending || s.training) return
    if (result.value && color !== 'off')
      return notify('当前棋局已结束，请新建棋局')
    s.ai = color
    s.modal = ''
    stopReview()
    stopReplay()
    if (color !== 'off' && prefs.clock && !s.playClock.active) resetClock()
    if (color === 'red') s.flipped = true
    if (color === 'black') s.flipped = false
    refresh()
  }
  function newDocument(doc, flipped = false, analyse = true) {
    quiesce()
    if (prefs.variant !== doc.variant) {
      saveValue('reader:' + prefs.variant, prefs.reader)
      prefs.reader = loadValue('reader:' + doc.variant, 'auto')
    }
    s.doc = doc
    prefs.variant = doc.variant
    s.flipped = flipped
    s.modal = ''
    s.showTools = false
    engine.standby(doc.variant)
    if (analyse) {
      localReady = !link.ui.mode
      refresh()
    }
    persist()
  }
  async function archive(doc = s.doc, explicit = false) {
    if (
      !explicit &&
      (!prefs.autoCollectGames || doc.nodes.length < 2 || s.training)
    )
      return
    try {
      await saveGame(doc)
      if (explicit) notify('已保存到本机棋谱库')
    } catch {
      notify('棋谱库存储不可用，请导出 JSON 文件保留对局', true)
    }
  }
  function leave() {
    persist()
    if (link.ui.mode) link.stop()
    else if (!s.training) archive()
  }
  function changeMode(type) {
    if (type === variant.value) return
    if (link.ui.mode) {
      link.switchVariant(type)
      return
    }
    leave()
    newDocument(restored(type), false, false)
    s.tab = 'analysis'
    link.syncReader()
  }
  function create(type, ai = 'off', sideDown = 'red') {
    leave()
    newDocument(documentFor(initial(type)), sideDown === 'black', false)
    s.tab = 'analysis'
    s.ai = ai
    resetClock()
    link.syncReader()
    refresh()
  }
  function resetClock() {
    const seconds = prefs.clock * 60
    Object.assign(s.playClock, {
      red: seconds,
      black: seconds,
      active: seconds > 0,
      paused: false,
    })
    clockBase = performance.now()
  }
  function tick() {
    const now = performance.now(),
      dt = Math.max(0, (now - clockBase) / 1000)
    clockBase = now
    if (
      !s.playClock.active ||
      s.playClock.paused ||
      s.editing ||
      s.training ||
      s.review ||
      link.ui.mode ||
      result.value
    )
      return
    const who = pos.value.turn
    if ((s.playClock[who] = Math.max(0, s.playClock[who] - dt)) === 0) {
      s.doc.result = who === 'red' ? '0-1' : '1-0'
      s.ai = 'off'
      s.playClock.active = false
      stopSearch()
      notify(team(who) + '超时')
    }
  }
  function pauseClock() {
    tick()
    s.playClock.paused = !s.playClock.paused
    if (s.playClock.paused) stopSearch()
    else refresh()
  }
  function playable() {
    return (
      !link.ui.mode &&
      !s.editing &&
      !s.preview &&
      !s.pending &&
      !playerAI() &&
      !s.review &&
      !s.autoReplay &&
      (!s.playClock.active || !s.playClock.paused) &&
      !result.value
    )
  }
  function handleSquare(i) {
    if (s.editing) {
      editCell(i)
      return
    }
    if (s.compact) return
    if (!playable()) {
      if (s.preview) s.preview = null
      else if (link.ui.mode) notify('跟随中，请先停止连线再编辑本局')
      else if (result.value) notify(result.value)
      return
    }
    const p = pos.value
    if (s.selected === i) {
      s.selected = -1
      return
    }
    if (side(p.cells[i]) === p.turn) {
      s.selected = i
      return
    }
    if (s.selected >= 0) {
      if (legal(p, s.selected, i)) move(asMove(s.selected, i))
      else notify('这一步不符合当前棋规')
    }
  }
  function move(uci, source = 'manual', revealed = '', captured = '') {
    if (link.ui.mode || s.editing || s.review || s.autoReplay || result.value)
      return
    if (source === 'manual' && !playable()) return
    const [from, to] = parseMove(uci),
      p = pos.value
    if (!legal(p, from, to)) return notify('当前局面已变化，未执行这步棋', true)
    if (s.training) return testMove(uci)
    let reveal = revealed,
      capture = captured
    const dark = hidden(p.cells[from]),
      eatDark = hidden(p.cells[to])
    // 同一树节点悔棋重走时保留已经揭晓的事实，不靠反复撤销抽新子。
    const children = current.value.children.map((id) => s.doc.nodes[id])
    const rememberedCapture =
      eatDark && !capture && source === 'manual'
        ? children.find(
            (n) => n.move?.slice(2) === uci.slice(2) && p.pool[n.capture],
          )?.capture || ''
        : ''
    const askReveal = dark && prefs.reveal === 'free'
    if (!s.pending && source === 'manual' && askReveal) {
      s.pending = {
        uci,
        source,
        reveal: '',
        capture: rememberedCapture,
      }
      s.selected = -1
      return
    }
    if (dark && !reveal)
      reveal =
        children.find(
          (n) => n.move?.slice(0, 2) === uci.slice(0, 2) && p.pool[n.reveal],
        )?.reveal || drawPiece(p.pool, p.turn)
    // 被吃暗子的身份不能靠随机猜测。未识别时保留未知。
    if (eatDark && !capture) capture = rememberedCapture
    tick()
    if (result.value) return
    const after = advance(p, uci, reveal, capture)
    s.pending = null
    if (s.playClock.active) s.playClock[p.turn] += Number(prefs.inc || 0)
    recordMoves(
      s.doc,
      [{ uci, reveal, capture, taken: p.cells[to], after }],
      source,
    )
    s.selected = -1
    s.preview = null
    localReady = true
    if (prefs.sound) tickSound(p.cells[to] !== '.')
    if (result.value) {
      stopSearch()
      s.ai = 'off'
      s.playClock.active = false
      notify(result.value)
    } else refresh()
  }
  function acceptFlip() {
    const t = s.pending
    if (!t?.reveal) return
    s.pending = null
    move(t.uci, 'chosen', t.reveal, t.capture)
  }
  function reviewCapture(nodeId = s.doc.cursor) {
    if (
      s.editing ||
      s.review ||
      s.training ||
      s.pending ||
      s.modal ||
      s.ai !== 'off' ||
      variant.value !== 'jieqi'
    )
      return false
    const node = s.doc.nodes[nodeId]
    if (!node || node.parent < 0 || node.pair || !node.move) return false
    const before = stateOf(s.doc, node.parent)
    const [, to] = parseMove(node.move)
    if (!hidden(before.cells[to]) || !hidden(node.taken)) return false
    const victim = opp(before.turn)
    const options = keys(victim)
      .filter((c) => before.pool[c] > 0)
      .map((c) => ({ c, n: before.pool[c] }))
    if (!options.length) return false
    s.captureReview = {
      nodeId,
      piece: node.capture || null,
      options,
      side: victim,
      label: node.label,
    }
    s.modal = 'capture'
    s.showTools = false
    stopSearch()
    return true
  }
  function confirmCaptureReview() {
    const review = s.captureReview
    if (!review || review.piece === null) return
    if (
      review.piece &&
      !review.options.some((option) => option.c === review.piece)
    ) {
      notify('这个棋子已不在可选暗子池中', true)
      return
    }
    try {
      const updated = changeCapture(s.doc, review.nodeId, review.piece || '')
      s.doc.nodes = updated.nodes
      s.doc.date = Date.now()
      s.captureReview = null
      s.modal = ''
      if (link.ui.mode && link.state.value) link.reanchor(stateOf(s.doc))
      persist()
      if (!link.ui.mode) localReady = true
      refresh()
      notify(
        review.piece
          ? '已确认被吃暗子：' + names[review.piece]
          : '已将该吃子记录改为未知',
      )
    } catch (error) {
      notify(error.message || String(error), true)
    }
  }
  let audio
  function tickSound(capture) {
    // 很短的非音乐落子声，不请求麦克风。
    try {
      audio ||= new AudioContext()
      const count = Math.floor(audio.sampleRate * 0.05)
      const buf = audio.createBuffer(1, count, audio.sampleRate),
        pcm = buf.getChannelData(0)
      for (let i = 0; i < count; i++)
        pcm[i] =
          (Math.random() - 0.5) * Math.exp(-i / (capture ? 330 : 170)) * 0.38
      const src = audio.createBufferSource(),
        filter = audio.createBiquadFilter()
      filter.frequency.value = capture ? 960 : 1470
      src.buffer = buf
      src.connect(filter)
      filter.connect(audio.destination)
      src.start()
    } catch {}
  }
  function jump(i, auto = false) {
    if (link.ui.mode || s.editing || s.training || !s.doc.nodes[i] || s.review)
      return
    if (!auto) stopReplay()
    s.pending = null
    s.ai = 'off'
    s.playClock.active = false
    s.preview = null
    s.selected = -1
    if (s.doc.cursor !== i) localReady = true
    s.doc.cursor = i
    refresh()
  }
  function step(direction) {
    if (link.ui.mode || s.editing) return
    const list = line.value
    if (direction === -Infinity) return jump(0)
    if (direction === Infinity) return jump(list.at(-1))
    if (direction < 0) return jump(current.value.parent)
    jump(current.value.children[0])
  }
  function undo() {
    if (link.ui.mode || !s.doc.cursor) return
    let id = current.value.parent
    if (
      s.ai !== 'off' &&
      s.ai !== 'both' &&
      stateOf(s.doc, id).turn === s.ai &&
      id > 0
    )
      id = s.doc.nodes[id].parent
    jump(id)
  }
  function replay() {
    if (s.autoReplay) {
      stopReplay()
      refresh()
      return
    }
    if (
      link.ui.mode ||
      s.review ||
      s.editing ||
      s.training ||
      s.doc.nodes.length < 2
    )
      return
    s.autoReplay = true
    if (!current.value.children.length) jump(0, true)
    else jump(s.doc.cursor, true)
    replayTimer = setInterval(() => {
      if (!current.value.children.length) {
        stopReplay()
        refresh()
        return
      }
      jump(current.value.children[0], true)
    }, 1300)
  }
  function pushArrow(from, to) {
    if (s.editing || s.preview) return
    const arrows = current.value.arrows || []
    const same = arrows.findIndex((a) => a[0] === from && a[1] === to)
    if (same >= 0) arrows.splice(same, 1)
    else arrows.push([from, to])
    current.value.arrows = arrows.slice(-18)
    s.doc.date = Date.now()
  }
  function edit() {
    if (s.training || s.review || s.pending) return
    if (link.ui.mode) return notify('先停止窗口跟随，再编辑局面')
    quiesce()
    s.modal = ''
    s.tab = 'analysis'
    s.editing = readFen(toFen(pos.value), variant.value)
    s.brush = 'R'
  }
  function editCell(i) {
    const p = s.editing
    let c = s.brush
    if (c === 'dark') {
      if (!hidden(homeBack(i))) return notify('暗子必须放在开局时的暗子交点')
      c = homeBack(i)
    }
    if (c === 'K' || c === 'k') {
      const a = p.cells.indexOf(c)
      if (a >= 0 && a !== i) p.cells[a] = '.'
    }
    p.cells[i] = p.cells[i] === c ? '.' : c
    if (p.variant === 'jieqi') p.pool = estimatePool(p.cells, p.captured)
  }
  function resetEditor(blank = false) {
    const p = initial(variant.value)
    if (blank) {
      p.cells = Array(90).fill('.')
      p.pool = {}
    }
    s.editing = p
  }
  function finishEdit(save) {
    if (!save) {
      s.editing = null
      refresh()
      return
    }
    const err = validate(s.editing)
    if (err) return notify(err, true)
    const p = readFen(toFen(s.editing), variant.value)
    archive()
    newDocument(documentFor(p, '自设局面'), s.flipped)
  }
  function poolChange(c, delta, known = false) {
    const edit = s.editing || s.form.pool
    if (!edit || edit.variant !== 'jieqi') return
    const count = edit.pool[c] || 0,
      taken = edit.captured[c] || 0
    if (known) {
      if (taken + delta < 0 || count - delta < 0) return
      edit.captured[c] = taken + delta
      edit.pool[c] = count - delta
    } else edit.pool[c] = Math.min(5, Math.max(0, count + delta))
  }
  function openPool() {
    if (s.training || s.review) return
    s.form = { pool: readFen(toFen(pos.value), 'jieqi') }
    s.modal = 'pool'
    if (link.ui.mode) link.pauseForDialog()
    else {
      stopSearch()
      s.ai = 'off'
    }
  }
  function confirmPool() {
    const p = s.form.pool
    const err = validate(p, { strict: !link.ui.mode || link.ui.known })
    if (err) return notify(err, true)
    if (toFen(p) !== current.value.fen) {
      append(s.doc, { label: '调整暗子池', fen: toFen(p), source: 'edit' })
      if (link.ui.mode) link.replacePosition(p)
    }
    closeDialog()
  }
  function showVariation(pv, index = 1) {
    if (link.ui.mode || s.editing || s.review || s.training) return
    let p = pos.value,
      seq = []
    for (const m of pv) {
      const [a, b] = parseMove(m)
      if (hidden(p.cells[a]) || !legal(p, a, b)) break
      seq.push(m)
      p = advance(p, m)
    }
    if (!seq.length) return notify('候选首步会翻开暗子，无法预知棋种')
    const step = Math.max(0, Math.min(index, seq.length))
    p = pos.value
    for (const m of seq.slice(0, step)) p = advance(p, m)
    s.preview = { p, seq, index: step }
  }
  function keepVariation() {
    if (!s.preview || link.ui.mode) return
    let p = pos.value
    const steps = s.preview.seq.slice(0, s.preview.index).map((uci) => {
      const taken = p.cells[parseMove(uci)[1]]
      p = advance(p, uci)
      return { uci, taken, after: p }
    })
    recordMoves(s.doc, steps, 'pv')
    s.preview = null
    s.tab = 'score'
    refresh()
  }
  async function review() {
    if (s.review) {
      stopReview()
      return
    }
    if (link.ui.mode || s.training || s.editing || s.doc.nodes.length < 2)
      return
    quiesce()
    s.tab = 'review'
    const id = ++reviewId,
      doc = s.doc,
      ids = line.value.slice()
    s.review = { done: 0, count: ids.length, fail: 0 }
    for (const n of ids) {
      const p = stateOf(doc, n),
        node = doc.nodes[n]
      if (!hasMove(p)) {
        node.score = {
          cp: p.turn === 'red' ? -30000 : 30000,
          mate: true,
          depth: 0,
          pv: [],
          move: '',
        }
      } else {
        const a = await engine.search(p, {
          mode: 'time',
          ms: prefs.reviewMs,
          pv: 1,
        })
        if (id !== reviewId || doc !== s.doc) return
        if (a?.main) saveScore(node, a.main, a.move)
        else s.review.fail++
      }
      s.review.done++
    }
    if (id !== reviewId) return
    notify(
      s.review.fail
        ? '复盘完成，有 ' + s.review.fail + ' 个局面没有评分'
        : '复盘完成，共分析 ' + ids.length + ' 个局面',
    )
    s.review = null
    engine.clearResult()
    persist()
  }
  const report = computed(() => {
    const list = []
    for (const i of line.value) {
      const n = s.doc.nodes[i]
      const g = grade(s.doc.nodes[n.parent], n)
      if (g)
        list.push({
          ...g,
          idx: i,
          label: n.label,
          number: line.value.indexOf(i),
          best: s.doc.nodes[n.parent]?.score?.move,
        })
    }
    return list
  })
  function exercise(index) {
    if (link.ui.mode || s.review || s.editing) return
    const [board, target] = lessons[variant.value][index]
    const p = readFen(board + ' w - - 0 1', variant.value)
    const backup = s.training?.backup || { doc: s.doc, flipped: s.flipped }
    quiesce()
    s.training = {
      backup,
      index,
      target,
      answer: notation(p, target),
      won: false,
      tries: 0,
      hint: false,
    }
    s.doc = documentFor(p, modeTitle(p.variant) + ' · 一步杀 ' + (index + 1))
    s.flipped = false
    s.modal = ''
    s.tab = 'review'
  }
  function practice(entry) {
    if (link.ui.mode || s.review || !entry?.best) return
    const parent = s.doc.nodes[entry.idx].parent
    const p = stateOf(s.doc, parent)
    if (!legal(p, ...parseMove(entry.best)))
      return notify('该步没有有效参考着法')
    const old = s.doc.cursor
    stopReplay()
    stopSearch()
    s.ai = 'off'
    s.preview = null
    s.playClock.active = false
    s.doc.cursor = parent
    s.training = {
      old,
      target: entry.best,
      answer: notation(p, entry.best),
      tries: 0,
      won: false,
      hint: false,
    }
    s.tab = 'review'
  }
  function testMove(m) {
    const tr = s.training
    s.selected = -1
    if (!tr || tr.won) return
    tr.tries++
    if (m === tr.target) {
      tr.won = true
      tr.hint = true
      if (tr.backup) {
        s.solved[variant.value + tr.index] = true
        saveValue('solved', s.solved)
      }
    } else notify('这步可走，再试试引擎的首选')
  }
  function leavePractice() {
    const n = s.training?.old,
      backup = s.training?.backup
    s.training = null
    if (backup) {
      s.doc = backup.doc
      s.flipped = backup.flipped
      refresh()
    } else if (n != null) jump(n)
  }
  function hidePreview() {
    s.preview = null
    s.selected = -1
  }
  function closeDialog() {
    if (s.modal === 'series') return link.series.close(false)
    const was = s.modal
    s.modal = ''
    s.showTools = false
    if (was === 'crop' || was === 'pool') link.resumeDialog()
    if (was === 'capture') {
      s.captureReview = null
      if (!s.editing && !s.training) {
        if (!link.ui.mode) localReady = true
        refresh()
      }
    }
    if (was === 'pool' && !link.ui.mode && !s.editing) refresh()
  }
  function openDialog(name) {
    s.showTools = false
    if (s.training && name !== 'help') return notify('请先返回复盘')
    if (s.review) stopReview()
    if (name === 'fen') s.text = toFen(pos.value)
    if (name === 'new' || name === 'ai')
      s.form = {
        type: variant.value,
        ai: name === 'ai' ? 'black' : 'off',
        bottom: 'red',
        clock: prefs.clock,
        inc: prefs.inc,
        reveal: prefs.reveal,
      }
    if (name === 'library') {
      s.query = ''
      libraryRefresh()
    }
    if (name === 'book')
      s.form = {
        move: e.fen === toFen(pos.value) ? e.best : '',
        title: '',
        priority: 1,
      }
    if (name === 'save')
      s.form = {
        format: 'ICCS',
        title: s.doc.title,
        red: s.doc.players.red,
        black: s.doc.players.black,
        result: s.doc.result,
      }
    if (name === 'settings') s.form = { ...prefs }
    if (name === 'import') s.text = ''
    s.modal = name
  }
  function applySettings() {
    const limits = normalizeEngineSettings(s.form, prefs)
    s.form.depth = limits.depth
    s.form.depthSeconds = clampInteger(
      s.form.depthSeconds,
      0,
      MAX_DEPTH_SECONDS,
      prefs.depthSeconds,
    )
    s.form.threads = limits.threads
    const restart =
      prefs.threads !== s.form.threads ||
      prefs.hash !== s.form.hash ||
      selectedModel(variant.value, s.form).id !== model.value.id
    const reader = prefs.reader !== s.form.reader || prefs.hz !== s.form.hz
    for (const k of Object.keys(prefs))
      if (s.form[k] !== undefined) prefs[k] = s.form[k]
    closeDialog()
    if (reader) link.syncReader()
    if (!prefs.auto || restart || reader) link.control.off('设置已变化')
    if (restart) {
      stopSearch()
      engine.standby(variant.value, true)
    }
    if (!s.editing && !s.training) refresh()
  }
  async function libraryRefresh() {
    try {
      s.shelf = await listGames()
    } catch {
      notify('本机棋谱库暂不可用，仍可导出棋谱文件', true)
    }
  }
  async function loadGame(id) {
    await safe(async () => {
      const item = await getGame(id)
      leave()
      newDocument(item)
      s.tab = 'score'
      link.syncReader()
    })
  }
  async function libraryAction(action, id) {
    await safe(async () => {
      if (action === 'delete') await deleteGame(id)
      else await starGame(id)
      await libraryRefresh()
    })
  }
  function saveMeta() {
    const f = s.form
    s.doc.title = (f.title || '未命名对局').slice(0, 80)
    s.doc.players = { red: f.red || '红方', black: f.black || '黑方' }
    s.doc.result = f.result
    archive(s.doc, true)
    closeDialog()
  }
  function exportGame(type) {
    return safe(async () => {
      const text =
        type === 'pgn'
          ? pgn(
              s.doc,
              variant.value === 'xiangqi' ? s.form.format || 'ICCS' : 'ICCS',
            )
          : JSON.stringify(s.doc, null, 2)
      const name = s.doc.title.replace(/[\/:\\]/g, '') + '.' + type
      if (await native('save', { name, text })) notify('棋谱已导出')
    })
  }
  function importText(content = s.text) {
    safe(async () => {
      const doc =
        typeof content === 'string'
          ? readText(content, variant.value)
          : readDocument(content)
      leave()
      newDocument(doc)
      s.tab = 'score'
      link.syncReader()
      notify('已导入 ' + (doc.nodes.length - 1) + ' 个棋谱节点')
    })
  }
  async function loadFile(file) {
    if (!file) return
    await safe(async () => {
      if (file.size > 6e6) throw Error('文件超过 6 MB')
      if (/\.xqf$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer())
        importText(
          variant.value === 'jieqi'
            ? convertXQFToJieqiNotation(bytes)
            : readXQF(bytes),
        )
      } else {
        const bytes = await file.arrayBuffer()
        let text
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch {
          text = new TextDecoder('gb18030').decode(bytes)
        }
        importText(text)
      }
    })
  }
  function legacyAutosave() {
    const saved = localStorage.getItem('autosave')
    if (saved) importText(saved)
    else notify('没有找到经典版自动存档')
  }
  function copyFen() {
    return safe(async () => {
      await native('copy', { text: toFen(activePos.value) })
      notify('已复制 FEN')
    })
  }
  async function bookAction(type, data) {
    await safe(async () => {
      if (type === 'export') {
        await native('save', {
          text: JSON.stringify(s.book, null, 2),
          name: '象棋与揭棋开局库.json',
        })
        return
      }
      const updated = JSON.parse(JSON.stringify(s.book))
      if (type === 'save')
        addBook(
          updated,
          pos.value,
          s.form.move.trim(),
          s.form.title,
          s.form.priority,
        )
      if (type === 'delete') {
        const k = keyOf(pos.value)
        updated[k] = updated[k].filter((r) => r.move !== data)
        if (!updated[k].length) delete updated[k]
      }
      if (type === 'line') {
        let count = 0
        for (const index of line.value.slice(1, 31)) {
          const node = s.doc.nodes[index]
          if (!node.move || node.pair) break
          const at = stateOf(s.doc, node.parent)
          addBook(updated, at, node.move, node.comment || s.doc.title, 1)
          count++
        }
        if (!count) throw Error('没有可导入的连续着法')
        notify('已从当前棋谱导入 ' + count + ' 步')
      }
      if (type === 'import' || type === 'legacy') {
        const input =
          type === 'legacy'
            ? Object.fromEntries(
                JSON.parse(localStorage.getItem('book') || '[]'),
              )
            : JSON.parse(await data.text())
        if (!input || typeof input !== 'object') throw Error('开局库格式不正确')
        const entries = Array.isArray(input)
          ? input.map((r) => [r.fen || r.key, r.moves])
          : Object.entries(input)
        let count = 0
        for (const [k, rows] of entries) {
          const match = k.match(/^(jieqi|xiangqi) (.*)$/)
          const p = readFen(match ? match[2] : k, match ? match[1] : 'jieqi')
          if (validate(p) || !Array.isArray(rows))
            throw Error('开局库中有无法识别的局面')
          for (const r of rows) {
            if (r.allowed === false) continue
            addBook(
              updated,
              p,
              r.move || r.uci_move,
              r.title || r.comment,
              r.priority,
            )
            count++
          }
        }
        notify('已合并 ' + count + ' 条开局着法')
      }
      if (!saveValue('book', updated))
        throw Error('开局库空间不足，请先导出备份')
      s.book = updated
      if (type === 'save') {
        s.form.move = ''
        s.form.title = ''
        notify('着法已加入开局库')
      }
    })
  }
  function changeBranch(id, action) {
    if (link.ui.mode || s.review || s.training) return
    if (action === 'promote') promote(s.doc, id)
    else {
      prune(s.doc, id)
      refresh()
    }
    s.doc.date = Date.now()
    persist()
  }
  const link = useLink({
    result,
    s,
    prefs,
    pos,
    variant,
    engine,
    notify,
    safe,
    quiesce,
    archive,
    newDocument,
    refresh,
    stopSearch,
    persist,
    runSearch,
  })
  // 评分、自动分析和走棋使用同一阵营。本地翻转不会改变原窗口中的我方。
  const perspective = computed(() => ({
    ai: s.ai,
    linkedSide: link.control.side.value,
    flipped: s.flipped,
  }))
  const mySide = computed(() => ownSideFor(perspective.value))
  const myScore = (score) => scoreFor(score?.cp, mySide.value)
  const scoreText = (score) => labelScore(score?.cp, score?.mate, mySide.value)
  const scoreTone = (score) =>
    myScore(score) > 0 ? 'good' : myScore(score) < 0 ? 'danger' : ''
  const opponentTurn = computed(() =>
    isOpponentTurn({ ...perspective.value, turn: pos.value.turn }),
  )
  const skippedOpponent = computed(
    () =>
      opponentTurn.value &&
      !prefs.analyzeOpponent &&
      prefs.auto &&
      !e.pv.length &&
      !e.best,
  )
  function hotkey(e) {
    if (
      windows &&
      e.ctrlKey &&
      !e.altKey &&
      !e.repeat &&
      !s.modal &&
      !s.pending &&
      !e.target.closest?.('input,textarea,select,[contenteditable]')
    ) {
      const key = e.key.toLowerCase()
      const actions = {
        n: menu[0],
        u: menu[1],
        s: menu[2],
        e: edit,
        f: menu[4],
        k: toggleSearch,
        ',': menu[6],
        l: () => link.action('pick'),
        o: () => link.action('photo'),
        i: () => link.action('clip'),
        '.': link.stop,
      }
      const fn = e.shiftKey ? key === 'm' && compact : actions[key]
      if (
        fn &&
        (!s.compact || [compact, link.stop, menu[4], toggleSearch].includes(fn))
      ) {
        e.preventDefault()
        fn()
        return
      }
    }
    if (e.key === 'Escape') {
      if (s.pending) s.pending = null
      else if (s.preview) hidePreview()
      else if (s.modal) closeDialog()
      else if (s.editing) finishEdit(false)
      else if (s.training) leavePractice()
      else {
        s.selected = -1
        s.showTools = false
      }
      return
    }
    if (s.compact) return
    if (
      e.target.closest?.('input,textarea,select,[contenteditable]') ||
      s.modal ||
      s.pending ||
      s.editing ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return
    const keys = {
      ArrowLeft: () => step(-1),
      ArrowRight: () => step(1),
      Home: () => step(-Infinity),
      End: () => step(Infinity),
      ' ': toggleSearch,
      f: () => (s.flipped = !s.flipped),
      u: undo,
    }
    if (
      keys[e.key] &&
      !e.repeat &&
      !(e.key === ' ' && e.target.tagName === 'BUTTON')
    ) {
      e.preventDefault()
      keys[e.key]()
    }
  }
  async function compact() {
    if (
      s.modal ||
      s.pending ||
      s.training ||
      s.review ||
      s.editing ||
      s.ai !== 'off' ||
      s.preview ||
      s.autoReplay
    )
      return
    link.control.hold('布局切换中，正在核对原窗口')
    await safe(async () => {
      await native('compact', { value: !s.compact })
      s.compact = !s.compact
      if (!s.compact && link.ui.mode) s.tab = 'link'
    })
  }
  const menu = [
    () => openDialog('new'),
    () => openDialog('import'),
    () => openDialog('save'),
    edit,
    () => (s.flipped = !s.flipped),
    toggleSearch,
    () => openDialog('settings'),
    compact,
  ]
  function legacy() {
    if (windows) return
    persist()
    engine.close()
    link.stop()
    sessionStorage.setItem('jq-classic', '1')
    location.reload()
  }
  function flush() {
    if (!s.training) persist()
  }
  onMounted(() => {
    window.onStudioEngine = engine.receive
    window.onStudyAction = (index) => {
      if (!s.modal && !s.pending && (!s.compact || [4, 5, 7].includes(index)))
        menu[index]?.()
    }
    window.addEventListener('keydown', hotkey)
    window.addEventListener('pagehide', flush)
    clockBase = performance.now()
    clockTimer = setInterval(tick, 250)
    link.syncReader()
    refreshAnalysisCount()
    // 启动时只恢复棋盘，不对初始阵型或上次保留的局面发起搜索。
    engine.standby(variant.value)
  })
  onUnmounted(() => {
    disposed = true
    clearTimeout(toastTimer)
    clearTimeout(saveTimer)
    clearInterval(clockTimer)
    clearTimeout(aiTimer)
    stopReplay()
    engine.close()
    flush()
    window.removeEventListener('keydown', hotkey)
    window.removeEventListener('pagehide', flush)
    delete window.onStudioEngine
    delete window.onStudyAction
  })
  return {
    s,
    prefs,
    pos,
    activePos,
    current,
    line,
    book,
    targets,
    check,
    result,
    variant,
    link,
    e,
    engine,
    evalOf,
    mySide,
    myScore,
    scoreText,
    scoreTone,
    opponentTurn,
    skippedOpponent,
    report,
    notify,
    safe,
    analysePiece,
    changeMode,
    create,
    handleSquare,
    move,
    acceptFlip,
    reviewCapture,
    confirmCaptureReview,
    step,
    jump,
    replay,
    undo,
    edit,
    editCell,
    resetEditor,
    finishEdit,
    poolChange,
    openPool,
    confirmPool,
    toggleSearch,
    refresh,
    runSearch,
    startAi,
    pauseClock,
    pushArrow,
    review,
    practice,
    leavePractice,
    showVariation,
    hidePreview,
    keepVariation,
    openDialog,
    closeDialog,
    saveMeta,
    exportGame,
    importText,
    loadFile,
    legacyAutosave,
    archive,
    loadGame,
    libraryAction,
    copyFen,
    model,
    changeEngine,
    applySettings,
    changeBranch,
    bookAction,
    clearAnalysisCache,
    legacy,
    compact,
    exercise,
  }
}

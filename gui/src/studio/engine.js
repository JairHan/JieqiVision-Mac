import { reactive } from 'vue'
import { selectedModel } from './models.js'
import { toFen, legal, moves, parseMove, validate } from './position.js'
import { MAX_DEPTH, normalizeEngineSettings } from './hardware.js'

export { labelScore } from '../scoreView.js'
export function parseProgress(text) {
  const progress = {}
  for (const key of ['depth', 'nodes', 'time', 'nps']) {
    const found = text.match(new RegExp('\\b' + key + ' (\\d+)'))
    if (found) progress[key] = Number(found[1])
  }
  return progress
}
export function parseInfo(text, turn) {
  const score = text.match(/\bscore (cp|mate) (-?\d+)/)
  if (!score) return null
  const pv =
    text
      .split(' pv ')[1]
      ?.trim()
      .split(/\s+/)
      .filter((m) => /^[a-i]\d[a-i]\d/.test(m))
      .map((m) => m.slice(0, 4)) || []
  const number = (key) =>
    Number(text.match(new RegExp('\\b' + key + ' (\\d+)'))?.[1] || 0)
  const value = +score[2],
    mate = score[1] === 'mate'
  const cp =
    (turn === 'red' ? 1 : -1) *
    (mate ? (value > 0 ? 1 : -1) * (30000 - Math.abs(value)) : value)
  return {
    cp,
    mate,
    pv,
    rank: number('multipv') || 1,
    depth: number('depth'),
    nodes: number('nodes'),
    time: number('time'),
    nps: number('nps'),
    bound: /\b(upper|lower)bound\b/.test(text),
  }
}

// 每个进程有独立代号。等上次搜索返回 bestmove 再发下一组 position / go，防止把旧着法算到新棋盘。
export function createEngine(native, prefs, events = {}) {
  const ui = reactive({
    phase: 'off',
    variant: '',
    model: '',
    best: '',
    id: '',
    fen: '',
    pv: [],
    lines: [],
    detail: '',
    restarts: 0,
    elapsedMs: 0,
    goal: 0,
    progress: { depth: 0, nodes: 0, time: 0, nps: 0 },
  })
  let session = '',
    gen = 0,
    active = null,
    queued = null,
    timer = 0,
    ready = false,
    stopping = false,
    closed = false,
    bootFailures = 0
  const clear = () => clearTimeout(timer)
  // 引擎可能长时间不发 info，独立测量从 go 到 bestmove 或手动停止的时间。
  let startedAt = 0,
    clock = null,
    finishTimer = 0
  function updateTime() {
    ui.elapsedMs = performance.now() - startedAt
  }
  function freezeTime() {
    clearTimeout(finishTimer)
    finishTimer = 0
    if (clock === null) return
    clearInterval(clock)
    clock = null
    updateTime()
  }
  const log = (t) => {
    ui.lines.push(t)
    if (ui.lines.length > 230) ui.lines.splice(0, 60)
  }
  function alarm(ms, reason) {
    clear()
    const stamp = session
    timer = setTimeout(() => {
      if (session === stamp) fault(reason)
    }, ms)
  }
  function send(text, finish = false) {
    const id = session
    log('› ' + text)
    return native('send', {
      session: id,
      text,
      ...(finish ? { finish: true } : {}),
    }).catch((e) => {
      if (id === session) fault(e.message || '引擎指令未送达')
    })
  }
  function complete(job, value = null) {
    if (!job || job.done) return
    job.done = true
    job.resolve(value)
  }
  function retire() {
    freezeTime()
    clear()
    if (!session) return
    const old = session
    session = ''
    ready = false
    stopping = false
    native('stop', { session: old }).catch(() => {})
  }
  function fault(error) {
    if (closed || !session) return
    const variant = ui.variant
    retire()
    ui.detail = error
    events.onDisconnect?.(error)
    if (active && !active.done && !queued) queued = active
    active = null
    // 自动走棋仍获本次窗口授权时，短时连续故障采用退避重连。手动分析保留有限次重试。
    const exhausted = ++bootFailures > 2 || (queued && ++queued.failures > 1)
    if (exhausted && !events.keepAlive?.()) {
      complete(queued)
      queued = null
      ui.phase = 'error'
      return
    }
    ui.phase = 'recovering'
    const g = gen
    timer = setTimeout(
      () => {
        if (g === gen && !closed) {
          if (exhausted && !events.keepAlive?.()) {
            complete(queued)
            queued = null
            ui.phase = 'error'
            return
          }
          ui.restarts++
          start(queued?.p.variant || variant)
        }
      },
      Math.min(6000, 350 * bootFailures),
    )
  }
  function start(variant) {
    if (closed) return
    // 旧进程已经退出，不会再送来 stop 对应的 bestmove。切换引擎时必须主动释放该任务。
    complete(active)
    active = null
    retire()
    const id = 'p' + Date.now() + '-' + ++gen
    session = id
    ui.variant = variant
    ui.model = selectedModel(variant, prefs).id
    ui.phase = 'booting'
    ui.id = ''
    ready = false
    alarm(events.keepAlive?.() ? 6500 : 30000, '引擎启动超时')
    native('start', { variant, model: ui.model, session: id })
      .then(() => {
        if (session === id) send('uci')
      })
      .catch((e) => {
        if (session === id) fault(e.message || String(e))
      })
  }
  function configure() {
    const { threads } = normalizeEngineSettings(prefs, prefs)
    send('setoption name Threads value ' + threads)
    send(
      'setoption name Hash value ' +
        Math.max(16, Math.min(512, Math.round(Number(prefs.hash) || 64))),
    )
  }
  // 展示用户选择的引擎与启动进程分开。恢复棋谱、改棋种或设置时不创建空闲子进程。
  function standby(variant, force = false) {
    const model = selectedModel(variant, prefs).id
    if (closed || (!force && ui.variant === variant && ui.model === model))
      return
    cancel(true)
    retire()
    ++gen
    active = null
    bootFailures = 0
    Object.assign(ui, {
      phase: 'off',
      variant,
      model,
      id: '',
      detail: '',
      elapsedMs: 0,
    })
  }
  function wake(variant, force = false) {
    if (closed) return
    if (
      force ||
      variant !== ui.variant ||
      ui.model !== selectedModel(variant, prefs).id ||
      !session
    ) {
      cancel()
      bootFailures = 0
      start(variant)
    }
  }
  function clearResult() {
    freezeTime()
    ui.elapsedMs = 0
    ui.pv = []
    ui.best = ''
    ui.fen = ''
    ui.goal = 0
    Object.assign(ui.progress, { depth: 0, nodes: 0, time: 0, nps: 0 })
  }
  function interrupt(keepResult = false) {
    if (!active || stopping) return
    freezeTime()
    // 只有用户主动停止分析时才把搜索中的最后一次完整评估提升为结果；
    // 换局面、换设置等取消必须丢弃临时结果，避免旧箭头短暂回闪。
    if (keepResult) ui.pv = active.results.filter(Boolean)
    complete(active)
    stopping = true
    ui.phase = 'stopping'
    send('stop')
    alarm(3400, '停止计算超时')
  }
  function cancel(reset = false, keepResult = false) {
    complete(queued)
    queued = null
    interrupt(keepResult)
    if (reset) clearResult()
  }
  function finishNow() {
    if (active && !stopping && clock !== null) {
      freezeTime()
      // 要求结束思考并取回本手，与切换局面后抛弃旧搜索结果分开处理。
      send('stop', true)
      alarm(3500, '引擎结束搜索超时')
    }
  }
  // 本地局面库命中时直接发布一个完整结果，不发送 position / go。
  // 自动走棋、箭头和候选仍读取同一组 ui 字段，因此无需改动它们的联动。
  function present(p, result) {
    if (
      closed ||
      !result?.move ||
      !Array.isArray(result.pv) ||
      !result.pv.length
    )
      return
    cancel(true)
    ui.phase = 'ready'
    ui.fen = toFen(p)
    ui.best = result.move
    ui.pv = result.pv
    ui.detail = ''
    ui.elapsedMs = 0
    ui.goal = 0
    Object.assign(ui.progress, { depth: 0, nodes: 0, time: 0, nps: 0 })
    log('★ 本地局面库命中 ' + result.move)
  }
  function pump() {
    if (!queued || active || closed) return
    if (!session || ui.variant !== queued.p.variant) {
      start(queued.p.variant)
      return
    }
    if (!ready || stopping) return
    const job = queued
    queued = null
    active = job
    const { p, settings } = job
    const fen = toFen(p)
    job.results = []
    job.lastNodes = 0
    const multi = selectedModel(p.variant, prefs).multi
    const n = Math.min(5, Math.max(1, Math.floor(+settings.pv || 1)))
    const ms = Math.max(100, Math.min(120000, Math.floor(+settings.ms || 900)))
    const depth = Math.max(
      1,
      Math.min(MAX_DEPTH, Math.floor(+settings.depth || 16)),
    )
    const limit =
      settings.mode === 'infinite'
        ? 'infinite'
        : settings.mode === 'depth'
          ? 'depth ' + depth
          : 'movetime ' + ms
    ui.phase = 'thinking'
    ui.fen = fen
    ui.best = ''
    ui.pv = []
    ui.detail = ''
    ui.goal = limit.startsWith('movetime') ? ms : 0
    Object.assign(ui.progress, { depth: 0, nodes: 0, time: 0, nps: 0 })
    if (job.newGame) send('ucinewgame')
    if (multi) send('setoption name MultiPV value ' + n)
    send('position fen ' + (settings.engineFen || fen))
    const target = settings.only
    const allowed = (Array.isArray(target) ? target : [target]).filter(
      (m) => m && /^[a-i]\d[a-i]\d$/.test(m) && legal(p, ...parseMove(m)),
    )
    const filter = allowed.length ? ' searchmoves ' + allowed.join(' ') : ''
    // UCCI 用禁着列表描述可搜索范围，与 UCI 的 searchmoves 方向相反。
    if (ui.model === 'eleeye' && allowed.length) {
      const banned = moves(p).filter((m) => !allowed.includes(m))
      if (banned.length) send('banmoves ' + banned.join(' '))
    }
    ui.elapsedMs = 0
    startedAt = performance.now()
    clock = setInterval(updateTime, 100)
    send('go ' + limit + (ui.model === 'eleeye' ? '' : filter))
    if (Number.isFinite(settings.finishMs) && settings.finishMs > 0) {
      const at = session
      finishTimer = setTimeout(
        () => {
          if (
            at === session &&
            active === job &&
            !job.done &&
            (settings.mode === 'depth' || events.keepAlive?.())
          )
            finishNow()
        },
        Math.max(200, Math.min(settings.finishMs, 121000)),
      )
    }
    if (ui.goal) alarm(ms + 5000, '引擎未按时应答')
    else alarm(60000, '长时间没有分析输出')
  }
  function search(p, settings = {}) {
    const reason = validate(p)
    if (closed || reason) {
      cancel(true)
      ui.detail = reason || '已结束'
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      complete(queued)
      queued = {
        p,
        settings: { ...settings },
        resolve,
        results: [],
        done: false,
        failures: 0,
        newGame: !!settings.newGame,
      }
      if (active) interrupt()
      pump()
    })
  }
  function receive(packet) {
    if (closed || packet.id !== session) return
    if (packet.exited) {
      fault('引擎异常退出')
      return
    }
    const line = packet.text.trim()
    if (!line) return
    log(line)
    if (
      /^info string (?:ERROR |EvalFile load failed|bad fen|.*network.*not (?:loaded|available))/i.test(
        line,
      )
    ) {
      fault('引擎或评估网络异常，请检查引擎记录')
      return
    }
    if (line.startsWith('id name ')) ui.id = line.slice(8)
    if (line === 'uciok') {
      configure()
      send('isready')
    } else if (line === 'readyok') {
      clear()
      ready = true
      ui.phase = 'ready'
      ui.detail = ''
      pump()
    } else if (active && line.startsWith('info ') && !stopping) {
      // 深度、节点和用时只是搜索进度，可以实时显示；它们不等于推荐结果，
      // 不应该改变棋盘箭头、候选列表或最终评分。
      const progress = parseProgress(line)
      Object.assign(ui.progress, progress)
      // 深层搜索可能很久没有新主线。只用递增的节点数确认仍在工作，
      // 不覆盖最后一次完整评估，也不延长定时搜索或停止指令的期限。
      if (!ui.goal && clock !== null && line.startsWith('info nodes ')) {
        const nodes = progress.nodes
        if (Number.isFinite(nodes) && nodes > active.lastNodes) {
          active.lastNodes = nodes
          alarm(60000, '长时间没有分析输出')
        }
        return
      }
      const entry = parseInfo(line, active.p.turn)
      if (!entry || entry.rank > 5 || !entry.pv.length) return
      if (!legal(active.p, ...parseMove(entry.pv[0]))) return
      if (!ui.goal && clock !== null) alarm(60000, '长时间没有分析输出')
      // info 只是搜索中的临时判断。界面只读取搜索结束后的 ui.pv，避免候选、
      // 评分和箭头随每次迭代跳动；最终 bestmove 到达时再一次性发布。
      active.results[entry.rank - 1] = entry
    } else if (active && line.startsWith('bestmove ')) {
      freezeTime()
      clear()
      const job = active
      active = null
      const wasStopped = stopping
      stopping = false
      if (wasStopped) bootFailures = 0
      ui.phase = 'ready'
      if (!wasStopped && !job.done) {
        const m = line.split(/\s+/)[1]?.slice(0, 4)
        if (m && /^[a-i]\d[a-i]\d$/.test(m) && legal(job.p, ...parseMove(m))) {
          bootFailures = 0
          // 收束搜索时最佳着法可能来自另一条候选线。仅用与最终着法一致的评估，
          // 防止给最佳着法贴上其他候选的分数，未报告对应评分时仅展示着法。
          const ranked = job.results.filter(Boolean)
          const principal = ranked.find((line) => line.pv[0] === m)
          const results = principal
            ? [principal, ...ranked.filter((line) => line.pv[0] !== m)].map(
                (line, index) => ({ ...line, rank: index + 1 }),
              )
            : []
          ui.best = m
          ui.pv = results
          complete(job, {
            move: m,
            pv: results,
            main: results[0] || null,
            fen: toFen(job.p),
          })
        } else {
          complete(job)
          ui.detail = '无可用着法'
        }
      }
      pump()
    }
  }
  function close() {
    closed = true
    cancel()
    retire()
    clear()
    ui.phase = 'off'
  }
  return {
    ui,
    receive,
    standby,
    wake,
    search,
    cancel,
    finishNow,
    present,
    close,
    clearResult,
  }
}

import { bound, parseOption, rankLines } from './thinking.js'
import { reactive } from 'vue'
import { selectedModel } from './models.js'
import { toFen, legal, moves, parseMove, validate } from './position.js'
import { MAX_DEPTH, MAX_PV, engineResources } from './hardware.js'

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

let instanceNumber = 0
const emptyProgress = () => ({ depth: 0, nodes: 0, time: 0, nps: 0 })
const emptyResult = () => ({
  best: '',
  fen: '',
  pv: [],
  elapsedMs: 0,
  goal: 0,
  progress: emptyProgress(),
  role: '',
  stage: '',
  task: '',
  delivery: null,
  live: [],
  projection: [],
  ponder: '',
  minMs: 0,
  plan: '',
  remainingMs: 0,
  searchingMs: 0,
  limit: '',
  early: 0,
})
// 一次任务可跨进程续算，每次 go 是一次独立尝试。任务的截止时间与进程、UI 标签和新帧刷新无关。
export function createEngine(native, prefs, events = {}) {
  const instance = ++instanceNumber
  const ui = reactive({
    phase: 'off',
    variant: '',
    model: '',
    id: '',
    lines: [],
    detail: '',
    restarts: 0,
    options: [],
    threads: 0,
    hash: 0,
    ...emptyResult(),
  })
  let session = '',
    gen = 0,
    sequence = 0,
    active = null,
    queued = null,
    ready = false,
    stopping = false,
    closed = false,
    bootFailures = 0,
    timer = 0,
    clock = null,
    finishTimer = 0,
    releaseTimer = 0,
    currentThreads = 0
  let previousHand = null
  const now = () => performance.now()
  const trace = (type, job, details = {}) =>
    events.trace?.(type, { id: job?.id, role: job?.settings.role, ...details })
  const clear = () => clearTimeout(timer)
  function log(text) {
    ui.lines.push(text)
    if (ui.lines.length > 300) ui.lines.splice(0, 60)
  }
  function alarm(ms, reason) {
    clear()
    const stamp = session,
      attempt = active?.attempt
    timer = setTimeout(() => {
      if (session === stamp && attempt === active?.attempt) fault(reason)
    }, ms)
  }
  function updateTime(job) {
    if (!job || active !== job || job.started == null || job.done) return
    const time = now()
    ui.elapsedMs = Math.max(0, time - job.started)
    ui.searchingMs =
      job.workMs + (job.working != null ? Math.max(0, time - job.working) : 0)
    ui.remainingMs = Math.max(
      0,
      Math.max(job.deadline || 0, job.release || 0) - time,
    )
  }
  function freezeTime() {
    clearTimeout(finishTimer)
    clearTimeout(releaseTimer)
    finishTimer = releaseTimer = 0
    if (clock !== null) {
      clearInterval(clock)
      clock = null
      updateTime(active)
    }
    if (active?.working != null) {
      active.workMs += Math.max(0, now() - active.working)
      active.working = null
    }
  }
  function clearResult() {
    Object.assign(ui, emptyResult())
  }
  function send(text, finish = false, data = {}) {
    const id = session
    log('› ' + text)
    return native('send', {
      session: id,
      text,
      ...(finish ? { finish: true } : {}),
      ...data,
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
    ready = stopping = false
    currentThreads = 0
    native('stop', { session: old }).catch(() => {})
  }
  function fault(error) {
    if (closed || !session) return
    const variant = ui.variant
    trace('断开', active, { reason: error })
    retire()
    ui.detail = error
    ui.best = ''
    ui.delivery = null
    ui.stage = 'retry'
    if (active && !active.done && !queued) {
      // 预测分支丢失后不可在重连时兑现。前台任务仍按第一次 go 的时限恢复。
      if (
        ['forecast', 'scout'].includes(active.settings.role) ||
        active.promoting
      )
        complete(active)
      else {
        active.recovering = true
        queued = active
      }
    }
    active = null
    events.onDisconnect?.(error)
    const exhausted = ++bootFailures > 2 || (queued && ++queued.failures > 1)
    function fail() {
      complete(queued)
      queued = null
      ui.phase = 'error'
      events.failed?.(ui.model, error)
    }
    if (exhausted && !events.keepAlive?.()) return fail()
    ui.phase = 'recovering'
    const g = gen
    timer = setTimeout(
      () => {
        if (g !== gen || closed) return
        if (exhausted && !events.keepAlive?.()) return fail()
        ui.restarts++
        start(queued?.p.variant || variant)
      },
      Math.min(5000, 250 * bootFailures),
    )
  }
  function start(variant) {
    if (closed) return
    complete(active)
    active = null
    retire()
    const id = 'p' + instance + '-' + Date.now() + '-' + ++gen
    session = id
    Object.assign(ui, {
      variant,
      model: selectedModel(variant, prefs).id,
      phase: 'booting',
      id: '',
      options: [],
      delivery: null,
    })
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
  function resources(background = false) {
    return engineResources(prefs, ui.model, ui.options, {
      background,
      thermal: events.threadLimit?.(),
      secondary: !!events.secondary,
    })
  }
  function threads(background = false) {
    const target = resources(background).threads
    if (currentThreads !== target) {
      if (ui.model !== 'eleeye') send('setoption name Threads value ' + target)
      currentThreads = target
      ui.threads = target
    }
  }
  function configure() {
    threads()
    ui.hash = resources().hash
    send('setoption name Hash value ' + ui.hash)
    // 只允许已由当前引擎声明的数值与布尔参数，禁止从偏好中拼接协议命令或文件路径。
    for (const opt of ui.options) {
      if (!editableOption(opt)) continue
      const value = prefs.tuning?.[ui.model]?.[opt.name]
      if (value === undefined) continue
      if (
        opt.type === 'spin' &&
        (!Number.isInteger(value) || value < opt.min || value > opt.max)
      )
        continue
      if (opt.type === 'check' && typeof value !== 'boolean') continue
      send('setoption name ' + opt.name + ' value ' + value)
    }
  }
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
      options: [],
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
      cancel(true)
      bootFailures = 0
      start(variant)
    }
  }
  function interrupt(keep = false) {
    if (!active || stopping) return
    const job = active
    freezeTime()
    clear()
    ui.delivery = null
    ui.best = ''
    if (keep && job.settings.role !== 'forecast') ui.pv = rankLines(job.results)
    complete(job)
    if (!job.inFlight || job.deferred) {
      active = null
      ui.phase = 'ready'
      ui.stage = ''
      pump()
      return
    }
    stopping = true
    ui.phase = 'stopping'
    ui.stage = 'discard'
    if (!job.finishing) send('stop', false, { task: job.id })
    alarm(3400, '停止计算超时')
  }
  function cancel(reset = false, keepResult = false) {
    complete(queued)
    queued = null
    interrupt(keepResult)
    ui.delivery = null
    if (reset) clearResult()
  }
  function requestFinish(job, forced = false, notified = false) {
    if (
      !job ||
      job !== active ||
      job.done ||
      stopping ||
      job.finishing ||
      job.settings.role === 'forecast'
    )
      return
    if (forced) {
      job.forced = true
      job.deadline = 0
      job.release = Math.min(
        job.release || 0,
        (job.started || 0) + (job.settings.minMs || 0),
      )
    }
    if (!job.inFlight) {
      if (forced) send('stop', true, { task: job.id, now: true })
      if (job.answer) publish(job)
      return
    }
    clearTimeout(finishTimer)
    job.finishing = true
    ui.stage = 'finish'
    trace('收束', job, {
      elapsed: Math.round(now() - job.started),
      reason: forced ? '本手立即出招' : job.hit ? '命中' : '到时',
    })
    if (!notified) send('stop', true, { task: job.id, now: forced })
    else log('› stop · 原生时钟')
    alarm(3400, '引擎结束搜索超时')
  }
  function finishNow() {
    requestFinish(active, true)
  }
  function schedule(job) {
    clearTimeout(finishTimer)
    if (!job.deadline || job.finishing || !job.inFlight) return
    const attempt = job.attempt
    // macOS 由写入管道后的原生单调时钟先触发。WebView 定时器仅兜底，其它宿主使用同一套任务校验。
    const end =
      Math.max(job.deadline, job.recoveryFloor || 0) +
      (job.nativeClock ? 350 : 0)
    const fire = () => {
      if (
        active !== job ||
        job.done ||
        stopping ||
        job.attempt !== attempt ||
        job.finishing ||
        !job.inFlight
      )
        return
      const left = end - now()
      if (job.settings.role && left > 0) {
        finishTimer = setTimeout(fire, Math.ceil(left))
        return
      }
      requestFinish(job)
    }
    finishTimer = setTimeout(fire, Math.max(0, Math.ceil(end - now())))
  }
  // 本地局面库命中时直接发布一个完整结果，不发送 position / go。
  // 缓存只用于展示，既不创建走棋凭据也不改变引擎正在握手的状态。
  function present(p, result) {
    if (
      closed ||
      !result?.move ||
      !Array.isArray(result.pv) ||
      !result.pv.length
    )
      return
    cancel(true)
    if (active || stopping) {
      retire()
      active = null
      ++gen
    }
    ui.phase = 'ready'
    ui.stage = 'cached'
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
    if (
      !session ||
      ui.variant !== queued.p.variant ||
      ui.model !== selectedModel(queued.p.variant, prefs).id
    ) {
      start(queued.p.variant)
      return
    }
    if (!ready || stopping) return
    const job = queued
    queued = null
    active = job
    launch(job)
  }

  function launch(job) {
    const { p, settings: q } = job,
      fen = toFen(p)
    const multi = selectedModel(p.variant, prefs).multi
    const ms = bound(q.ms, 100, 120000, 900),
      depth = bound(q.depth, 1, MAX_DEPTH, 16)
    const limit =
      q.mode === 'infinite'
        ? 'infinite'
        : q.mode === 'depth'
          ? 'depth ' + (ui.model === 'eleeye' ? Math.min(32, depth) : depth)
          : 'movetime ' + ms
    const first = job.started == null
    const goal = q.finishMs ? bound(q.finishMs, 100, 120000, ms) : 0
    const min = bound(q.minMs, 0, 30000, 0)
    const role = q.role || 'analysis'
    const attempt = ++job.attempt
    const id = session
    job.results = []
    job.layers = new Map()
    job.lastNodes = 0
    job.inFlight = true
    job.finishing = false
    job.answer = null
    job.nativeClock = false
    job.waitAck = !!(events.nativeClock && goal && role === 'move')
    Object.assign(ui, {
      phase: 'thinking',
      stage: 'search',
      fen,
      best: '',
      pv: [],
      projection: [],
      live: [],
      detail: '',
      limit: '',
      delivery: null,
      task: job.id,
      role,
      ponder: '',
      plan: q.detail || '',
      goal: goal || (limit.startsWith('movetime') ? ms : 0),
      minMs: min,
      progress: emptyProgress(),
      early: job.early,
    })
    if (job.newGame && first) send('ucinewgame')
    threads(role === 'forecast' || role === 'scout')
    const declared = ui.options.find((o) => o.name === 'MultiPV')?.max
    const n = multi
      ? bound(q.pv, 1, Math.min(MAX_PV, declared || MAX_PV), 1)
      : 1
    job.pvCount = n
    if (multi) send('setoption name MultiPV value ' + n)
    send('position fen ' + (q.engineFen || fen))
    const target = q.only
    const allowed = (Array.isArray(target) ? target : [target]).filter(
      (m) => m && /^[a-i]\d[a-i]\d$/.test(m) && legal(p, ...parseMove(m)),
    )
    job.allowed = allowed
    const filter = allowed.length ? ' searchmoves ' + allowed.join(' ') : ''
    if (ui.model === 'eleeye' && allowed.length) {
      const banned = moves(p).filter((m) => !allowed.includes(m))
      if (banned.length) send('banmoves ' + banned.join(' '))
    }
    const t = now()
    if (first) {
      job.started = t
      job.deadline = goal ? t + goal : 0
      job.release = t + Math.max(min, q.exact ? goal : 0)
    }
    job.working = t
    updateTime(job)
    clearInterval(clock)
    clock = setInterval(() => updateTime(job), 80)
    // 冷重启可能已晚于原始截止。只留一次短恢复搜索，避免引擎刚收到 go 就停算并返回任意合法着。
    const recover = !!(
      job.recovering &&
      goal &&
      role === 'move' &&
      job.deadline - t < 100
    )
    job.recovering = false
    job.recoveryFloor = recover ? t + 100 : 0
    const timing = {
      task: job.id,
      budget: job.budget || job.id,
      role,
      attempt,
      limitMs: goal,
      exact: !!q.exact,
      minMs: min,
      recover,
    }
    if (recover) {
      ui.limit = '重连后短搜 0.1 秒，重新取招'
      trace('短时恢复', job, { ms: 100 })
    }
    const command = 'go ' + limit + (ui.model === 'eleeye' ? '' : filter)
    trace('搜索', job, {
      attempt,
      goal,
      mode: q.mode,
      elapsed: Math.round(t - job.started),
      threads: ui.threads,
    })
    send(command, false, { timing }).then((ack) => {
      if (
        active !== job ||
        job.done ||
        attempt !== job.attempt ||
        session !== id
      )
        return
      const waited = job.waitAck
      job.waitAck = false
      if (waited && !ack?.timed) schedule(job)
      if (ack?.timed) {
        job.nativeClock = true
        // 用原生返回的已用时校正界面，绝不由回包的墙钟重新起算完整步时。
        const origin = now() - Math.max(0, ack.elapsedMs || 0)
        job.started = origin
        job.deadline = goal && !job.forced ? origin + goal : 0
        job.release = origin + Math.max(min, q.exact && !job.forced ? goal : 0)
        if (job.inFlight) schedule(job)
      }
      if (job.deferred) {
        const ready = job.deferred
        job.deferred = null
        receive(ready)
      }
    })
    if (job.forced) queueMicrotask(() => requestFinish(job, true))
    if (!job.waitAck) schedule(job)
    else
      finishTimer = setTimeout(() => {
        if (active === job && job.attempt === attempt && job.waitAck)
          fault('搜索指令未确认')
      }, 3000)
    if (ui.goal)
      alarm(
        Math.max(1, Math.ceil(job.deadline ? job.deadline - t : ms)) + 5000,
        '引擎未按时应答',
      )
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
      ui.delivery = null
      // 进程有可能在已经交招、尚未取得窗口复核凭据时退出。恢复这一手沿用原起点与截止，
      // 只借用计时信息，绝不借用已经失效的最终着法、PV 或输入票据。
      const prior =
        settings.role === 'move' &&
        settings.hand &&
        previousHand?.name === settings.hand &&
        previousHand.fen === toFen(p)
          ? previousHand
          : null
      queued = {
        id: 's' + Date.now() + '-' + ++sequence,
        p,
        settings: { ...(prior?.settings || settings) },
        resolve,
        done: false,
        results: [],
        attempt: prior?.attempt || 0,
        failures: 0,
        workMs: prior?.workMs || 0,
        early: prior?.early || 0,
        newGame: !!settings.newGame,
        budget: prior?.budget,
        recovering: !!prior,
        started: prior?.started,
        deadline: prior?.deadline,
        release: prior?.release,
      }
      if (prior)
        trace('重取终值', queued, {
          elapsed: Math.round(now() - prior.started),
        })
      if (active) interrupt()
      pump()
    })
  }
  function publish(job) {
    if (active !== job || job.done || !job.answer || stopping || job.promoting)
      return
    if (job.settings.role === 'forecast') {
      ui.stage = 'prepared'
      ui.projection = job.answer.pv
      return
    }
    clearTimeout(releaseTimer)
    const left = job.release - now()
    if (left > 0) {
      ui.stage = 'gate'
      ui.remainingMs = left
      if (clock === null) clock = setInterval(() => updateTime(job), 80)
      releaseTimer = setTimeout(() => publish(job), Math.ceil(left))
      return
    }
    freezeTime()
    clear()
    const answer = job.answer
    active = null
    ui.phase = 'ready'
    ui.stage = 'done'
    ui.remainingMs = 0
    const background = job.settings.role === 'scout'
    ui.best = background ? '' : answer.move
    ui.ponder = background ? '' : answer.ponder
    ui.pv = background ? [] : answer.pv
    ui.live = []
    ui.projection = []
    bootFailures = 0
    if (job.settings.role === 'move' && job.settings.hand) {
      previousHand = {
        name: job.settings.hand,
        budget: job.budget || job.id,
        settings: { ...job.settings },
        fen: answer.fen,
        started: job.started,
        deadline: job.forced ? now() : job.deadline,
        release: job.release,
        workMs: job.workMs,
        early: job.early,
        attempt: job.attempt,
      }
    }
    if (job.settings.role === 'move')
      ui.delivery = {
        task: job.id,
        move: answer.move,
        fen: answer.fen,
        earliest: job.release,
        session,
        hit: !!job.hit,
      }
    trace('终值', job, {
      elapsed: Math.round(ui.elapsedMs),
      working: Math.round(job.workMs),
      hit: !!job.hit,
      attempt: job.attempt,
      early: job.early,
    })
    complete(job, answer)
    pump()
  }
  // 预测只允许在调用方证明真实应手后收束。已经提前算完时也要让原生核实原任务与本次窗口授权。
  async function promote(task, fen, minMs = 0) {
    const job = active
    if (
      !job ||
      job.id !== task ||
      job.started == null ||
      job.settings.role !== 'forecast' ||
      job.promoting ||
      job.done ||
      stopping ||
      toFen(job.p) !== fen
    )
      return false
    const started = now()
    job.promoting = true
    const id = session
    const ack = await native('promoteSearch', {
      session: id,
      task,
      fen,
      minMs,
    }).catch(() => null)
    if (job !== active || job.done || id !== session) return false
    job.promoting = false
    if (!ack?.ready) return false
    job.settings = {
      ...job.settings,
      role: 'move',
      minMs,
      exact: false,
      finishMs: 0,
    }
    job.hit = true
    job.release = started + minMs
    ui.role = 'move'
    ui.plan = '预测命中'
    ui.projection = []
    trace('命中', job, { elapsed: Math.round(started - job.started) })
    if (job.inFlight) requestFinish(job)
    else publish(job)
    return true
  }
  function sendInfo(job, line) {
    if (!job.inFlight) return
    const progress = parseProgress(line)
    Object.assign(ui.progress, progress)
    if (!ui.goal && !job.finishing && progress.nodes > job.lastNodes) {
      job.lastNodes = progress.nodes
      alarm(60000, '长时间没有分析输出')
    }
    const entry = parseInfo(line, job.p.turn)
    if (
      !entry ||
      entry.rank < 1 ||
      entry.rank > MAX_PV ||
      entry.bound ||
      !entry.pv.length ||
      !legal(job.p, ...parseMove(entry.pv[0]))
    )
      return
    if (!ui.goal && !job.finishing && !progress.nodes)
      alarm(60000, '长时间没有分析输出')
    job.results[entry.rank - 1] = entry
    if (!job.layers.has(entry.depth)) job.layers.set(entry.depth, [])
    const layer = job.layers.get(entry.depth)
    layer[entry.rank - 1] = entry
    if (job.layers.size > 5) job.layers.delete(job.layers.keys().next().value)
    const n = job.pvCount || 1
    const full =
      layer.length >= n &&
      Array.from({ length: n }, (_, i) => !!layer[i]).every(Boolean)
    const previous = job.layers.get(entry.depth - 1)
    const publishable = full
      ? layer
      : previous?.[0]
        ? previous
        : entry.rank === 1 && n === 1
          ? layer
          : null
    if (!publishable) return
    const rows = rankLines(publishable)
    if (!rows.length || rows[0].depth < (ui.live[0]?.depth || 0)) return
    // 只读层永不签发落子凭据。后台的分数属于尚未发生的局面，不能混入实战评分或复盘记录。
    if (job.settings.role === 'forecast') ui.projection = rows
    else if (job.settings.live) ui.pv = rows
    else if (job.settings.role === 'move' || job.settings.role === 'ai')
      ui.live = rows
  }
  function receive(packet) {
    if (closed || !session || packet.id !== session) return
    if (packet.exited) return fault('引擎异常退出')
    if (
      packet.task &&
      (packet.task !== active?.id ||
        (packet.attempt && packet.attempt !== active?.attempt))
    )
      return
    if (packet.timedStop) {
      requestFinish(active, false, true)
      return
    }
    const line = packet.text?.trim()
    if (!line) return
    if (
      /^info string (?:ERROR |EvalFile load failed|bad fen|.*network.*not (?:loaded|available))/i.test(
        line,
      )
    ) {
      log(line)
      return fault('引擎或评估网络异常，请核对记录')
    }
    if (active?.waitAck && !stopping && line.startsWith('bestmove ')) {
      active.deferred = packet
      return
    }
    log(line)
    if (line.startsWith('id name ')) ui.id = line.slice(8)
    if (line.startsWith('option name ')) {
      const option = parseOption(line)
      if (option && ui.options.length < 120) ui.options.push(option)
    }
    if (line === 'uciok' && !ready) {
      configure()
      send('isready')
    } else if (line === 'readyok' && !ready) {
      clear()
      ready = true
      ui.phase = 'ready'
      ui.detail = ''
      events.ready?.(ui.model)
      pump()
    } else if (active && line.startsWith('info ') && !stopping)
      sendInfo(active, line)
    else if (active && active.inFlight && line.startsWith('bestmove ')) {
      const job = active
      freezeTime()
      clear()
      job.inFlight = false
      if (stopping || job.done) {
        bootFailures = 0
        stopping = false
        active = null
        ui.phase = 'ready'
        ui.stage = ''
        pump()
        return
      }
      const m = line.split(/\s+/)[1]?.slice(0, 4)
      if (
        !m ||
        !/^[a-i]\d[a-i]\d$/.test(m) ||
        !legal(job.p, ...parseMove(m)) ||
        (job.allowed.length && !job.allowed.includes(m))
      ) {
        if (job.settings.role === 'move' && moves(job.p).length)
          return fault('引擎返回无效终值，正在重算')
        active = null
        complete(job)
        ui.phase = 'ready'
        ui.stage = ''
        ui.detail = '无可用着法'
        pump()
        return
      }
      const results = rankLines(job.results, m)
      const ponder =
        line.match(/\bponder\s+([a-i]\d[a-i]\d)/)?.[1] ||
        results[0]?.pv?.[1] ||
        ''
      job.answer = {
        move: m,
        pv: results,
        main: results[0] || null,
        fen: toFen(job.p),
        ponder,
        task: job.id,
      }
      const left = job.deadline - now()
      if (job.settings.exact && left > 0 && !job.forced && !job.finishing) {
        // 对提前交卷的内核再给剩余预算，限制次数以免唯一着或深度上限形成空转。
        ++job.early
        ui.early = job.early
        const solved = results[0]?.mate && Math.abs(results[0].cp) >= 29999
        if (
          left >= 65 &&
          !solved &&
          job.early <= 2 &&
          !(ui.model === 'eleeye' && ui.progress.depth >= 32)
        ) {
          trace('早返续算', job, { remaining: Math.ceil(left) })
          launch(job)
          return
        }
        ui.limit = solved ? '已算出绝杀，等到点' : '内核提前结束，等到点'
      } else if (
        job.settings.mode === 'infinite' &&
        !job.finishing &&
        job.settings.role === 'read'
      ) {
        ui.limit =
          ui.model === 'eleeye' ? '已达引擎深度上限' : '内核已结束本轮分析'
      }
      publish(job)
    }
  }
  function close() {
    closed = true
    cancel(true)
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
    promote,
    running: (role, fen) =>
      [active, queued].some(
        (j) => j && !j.done && j.settings.role === role && toFen(j.p) === fen,
      ),
    clearHand: () => {
      previousHand = null
    },
    renew: () => {
      if (ui.delivery) ui.delivery = null
    },
  }
}

export function editableOption(option) {
  return (
    ['spin', 'check'].includes(option?.type) &&
    /^(Move Overhead|nodestime|Slow Mover|UCI_ShowWDL|Skill Level|Contempt|Ponder|Use NNUE|Draw Value|DrawScore|MultiPVMargin)$/.test(
      option.name,
    ) &&
    !['nodestime', 'Ponder', 'Use NNUE'].includes(option.name)
  )
}

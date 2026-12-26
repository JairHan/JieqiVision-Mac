import { reactive } from 'vue'
import { loadValue, saveValue } from './library.js'
import { timePlan } from './thinking.js'

export const defaults = {
  autoPool: true,
  cloudService: 'https',
  cloudURL: '',
  cloudAuto: false,
  cloudMetric: 'dtm',
  cloudMs: 2300,
  layout: 'analysis',
  scale: 100,
  mode: 'exact',
  minMs: 0,
  aiMs: 1000,
  earlyMs: 1000,
  endMs: 2000,
  plans: [],
  background: true,
  fastHit: true,
  backgroundThreads: 1,
  myOnly: false,
  tuning: {},
  replyArrow: true,
  candidateArrows: 2,
  arrowTone: 'jade',
  lastHint: true,
  viewNotation: 'cn',
  pieceType: 'classic',
  replayMs: 1300,
  announce: 'off',
  workspaces: {},
  coordinates: 'chinese',
  contrast: false,
  toolLabels: false,
  keyboard: true,
  energy: true,
  bookSort: 'priority',
  bookPolicy: 'priority',
  bookSide: 'both',
  minGames: 0,
  mirrorBook: false,
  diagnostic: true,
}
// 仅迁移用户设置。不从旧版本持久化值恢复走棋、续盘或悬浮控制，失败时仍可直接运行旧版。
export function loadPrefs(win = false) {
  const prior = loadValue('prefs', {})
  if (win)
    return {
      ...defaults,
      ...prior,
      mode: prior.mode || 'time',
      background: false,
    }
  const config = loadValue('workspace-v3', null)
  if (config?.version === 3 && config.prefs?.variant)
    return { ...defaults, ...config.prefs }
  const next = {
    ...defaults,
    ...prior,
    ...timePlan({ ...prior, mode: prior.mode === 'depth' ? 'depth' : 'exact' }),
  }
  if (Object.keys(prior).length && !loadValue('backup:2.1.3', null))
    saveValue('backup:2.1.3', {
      prefs: prior,
      profiles: loadValue('profiles', []),
      date: Date.now(),
    })
  return next
}
export function savePrefs(prefs, win = false) {
  if (win) return saveValue('prefs', prefs)
  const { armed, arming, series, key, device, session, once, ...clean } = prefs
  return saveValue('workspace-v3', { version: 3, prefs: clean })
}

// 诊断只记录任务相对时刻和枚举值，不收集原图、窗口名、FEN、剪贴板、用户备注或授权密钥。
export function createJournal() {
  const start = performance.now(),
    rows = reactive([]),
    ids = new Map(),
    games = new Map()
  function number(map, k) {
    if (!k) return undefined
    if (!map.has(k)) map.set(k, map.size + 1)
    return map.get(k)
  }
  function record(scene, topic, data = {}) {
    const payload = {
      ms: Math.round(performance.now() - start),
      game: number(games, scene.doc),
      task: number(ids, data.id || data.task),
      event: topic,
      variant: scene.variant,
      engine: scene.engine,
      turn: scene.turn,
      side: scene.side,
      frame: scene.frame,
      ply: scene.ply,
      signal: scene.signal,
      mode: scene.mode,
    }
    // 只记几何代号及枚举方式，不导出窗口编号、进程、坐标或操作凭据。
    if (scene.mode === 'live') {
      if (Number.isSafeInteger(scene.geometry))
        payload.geometry = scene.geometry
      if (['window', 'mouse', 'ax', 'adb'].includes(scene.route))
        payload.route = scene.route
    }
    for (const name of [
      'role',
      'attempt',
      'goal',
      'elapsed',
      'working',
      'early',
      'remaining',
      'threads',
      'hit',
      'retry',
      'steps',
      'ack',
      'stage',
      'result',
      'count',
    ])
      if (
        typeof data[name] === 'number' ||
        typeof data[name] === 'boolean' ||
        (name === 'role' && /^[a-z]+$/i.test(data[name]))
      )
        payload[name] = data[name]
    if (data.ms != null) payload.duration = data.ms
    rows.unshift(payload)
    if (rows.length > 720) rows.splice(600)
  }
  return {
    rows,
    record,
    clear: () => rows.splice(0),
    json: () =>
      JSON.stringify(
        {
          app: 'QiMou',
          schema: 1,
          unit: 'ms',
          events: [...rows].reverse(),
        },
        null,
        2,
      ),
  }
}
export function summarize(values) {
  const samples = values.filter(Number.isFinite).sort((a, b) => a - b)
  const q = (f) =>
    samples[Math.max(0, Math.ceil(samples.length * f) - 1)] ?? null
  return { n: samples.length, p50: q(0.5), p95: q(0.95), max: q(1) }
}

export const MAX_DEPTH = 128
export const MAX_DEPTH_SECONDS = 120
export const MAX_THREADS = 64

export const MAX_HASH_MB = 16384
export const MAX_PV = 16

// 原生宿主报告实际逻辑核，浏览器和 Windows 可回退到硬件并发数。
export function logicalThreads(
  available = globalThis.qiMouHardware?.processors ??
    globalThis.navigator?.hardwareConcurrency,
) {
  const count = Number(available)
  if (!Number.isFinite(count) || count < 1) return 8
  return Math.max(1, Math.min(MAX_THREADS, Math.floor(count)))
}

export function clampInteger(value, min, max, fallback) {
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    String(value).trim() === ''
  )
    return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

// 沿用旧设置时，空输入保留先前有效值；更换机器后仍须重新核对上限。
export function normalizeEngineSettings(
  settings,
  fallback = { depth: 16, threads: 2 },
  maxThreads = logicalThreads(),
) {
  return {
    depth: clampInteger(
      settings?.depth,
      1,
      MAX_DEPTH,
      clampInteger(fallback?.depth, 1, MAX_DEPTH, 16),
    ),
    threads: clampInteger(
      settings?.threads,
      1,
      maxThreads,
      clampInteger(fallback?.threads, 1, maxThreads, 2),
    ),
  }
}

export function hashLimit(
  secondary = false,
  memory = globalThis.qiMouHardware?.memoryMB,
) {
  // 两个并行引擎分别占用内存。为模型、棋盘识别和系统留出空间，未知配置采用保守值。
  const physical = Number.isFinite(memory) && memory > 0 ? memory : 4096
  return Math.max(
    16,
    Math.min(MAX_HASH_MB, Math.floor(physical / (secondary ? 4 : 2))),
  )
}

// 先保存用户对通用引擎的首选配置，再针对当前引擎和搜索角色求实际下发值。
// 切到单线程引擎或暂时过热，不会覆盖用户在其他引擎设置的线程数。
export function numericSettings(values, prior = {}) {
  const cpu = logicalThreads()
  const take = (key, min, max, initial) =>
    clampInteger(
      values[key],
      min,
      max,
      clampInteger(prior[key], min, max, initial),
    )
  return {
    ...normalizeEngineSettings(values, prior, cpu),
    hash: take('hash', 1, hashLimit(), 64),
    backgroundThreads: take('backgroundThreads', 1, cpu, 1),
    compareThreads: take('compareThreads', 1, cpu, 1),
    compareHash: take('compareHash', 1, hashLimit(true), 32),
    depthSeconds: take('depthSeconds', 0, MAX_DEPTH_SECONDS, 10),
    pv: take('pv', 1, MAX_PV, 3),
    ms: take('ms', 100, 120000, 1100),
    minMs: take('minMs', 0, 30000, 0),
    autoDepthMs: take('autoDepthMs', 0, 120000, 5000),
    earlyMs: take('earlyMs', 100, 120000, 1000),
    endMs: take('endMs', 100, 120000, 2000),
    aiMs: take('aiMs', 100, 120000, 1000),
    reviewMs: take('reviewMs', 100, 60000, 450),
    gap: take('gap', 140, 550, 210),
    hz: take('hz', 6, 12, 12),
    clock: take('clock', 0, 600, 0),
    inc: take('inc', 0, 300, 0),
  }
}

export function engineResources(
  input,
  model,
  options = [],
  { background = false, secondary = false, thermal } = {},
) {
  const cpu = logicalThreads()
  function limit(name, value, min, max, fallback) {
    const o = options.find(
      (v) => v.name?.toLowerCase() === name.toLowerCase() && v.type === 'spin',
    )
    if (Number.isInteger(o?.max) && o.max >= min) max = Math.min(o.max, max)
    if (Number.isInteger(o?.min) && o.min <= max) min = Math.max(o.min, min)
    const n = clampInteger(value, min, max, fallback)
    return Math.min(max, Math.max(min, n))
  }
  let threads = limit('Threads', input.threads, 1, cpu, 2)
  if (background)
    threads = Math.min(
      threads,
      clampInteger(input.backgroundThreads, 1, cpu, 1),
    )
  threads = Math.min(threads, clampInteger(thermal, 1, cpu, cpu))
  let hash = limit('Hash', input.hash, 1, hashLimit(secondary), 64)
  if (model === 'eleeye') {
    // 象眼按二次幂分配置换表，明示向下取整后的实际容量。
    threads = 1
    hash = 2 ** Math.floor(Math.log2(Math.max(16, Math.min(1024, hash))))
  }
  return { threads, hash }
}

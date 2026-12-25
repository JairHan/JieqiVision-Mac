export const MAX_DEPTH = 128
export const MAX_DEPTH_SECONDS = 120
export const MAX_THREADS = 64

// navigator.hardwareConcurrency reports logical processors, not physical cores.
export function logicalThreads(
  available = globalThis.navigator?.hardwareConcurrency,
) {
  const count = Number(available)
  if (!Number.isFinite(count) || count < 1) return 8
  return Math.max(1, Math.min(MAX_THREADS, Math.floor(count)))
}

export function clampInteger(value, min, max, fallback) {
  if (value === '' || value === null || value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

// Normalize both manual inputs before persisting them or sending UCI options.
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

import { MAX_DEPTH, MAX_PV } from './hardware.js'
import { legal, parseMove, toFen } from './position.js'

const CACHE_VERSION = 'v1'
const DB_NAME = 'jieqi-analysis'
const STORE = 'analysis'

// 同一局面只有在棋种、引擎和本次搜索限制都一致时才复用，避免把浅层或
// 其他引擎的评分当成当前设置下的新结果。暗子局面直接使用实际传给引擎的
// FEN，确保人机对弈隐藏暗池的搜索不会命中全信息搜索的缓存。
export function analysisKey(p, model, options = {}) {
  const fen = (options.engineFen || toFen(p))
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ')
  const ms = Math.max(100, Math.min(120000, Math.floor(+options.ms || 900)))
  const depth = Math.max(
    1,
    Math.min(MAX_DEPTH, Math.floor(+options.depth || 16)),
  )
  const limit =
    options.mode === 'depth'
      ? 'depth' + depth + '@' + (options.finishMs || 0)
      : options.mode === 'infinite'
        ? 'infinite'
        : 't' + ms
  // 资源和引擎调参属于同一次分析的条件。用户调整后不能直接返回上次设置的结果。
  const resources = options.resources ? JSON.stringify(options.resources) : ''
  return [CACHE_VERSION, model, p.variant, limit, resources, fen].join('|')
}

export function makeAnalysisEntry({ key, model, variant, answer }) {
  if (!key || !model || !variant || !answer?.move || !answer?.pv?.length)
    return null
  const pv = answer.pv
    .filter((entry) => entry && Array.isArray(entry.pv) && entry.pv.length)
    .slice(0, MAX_PV)
    .map((entry, i) => ({
      ...entry,
      rank: entry.rank || i + 1,
      pv: [...entry.pv],
    }))
  if (!pv.length || pv[0].pv[0] !== answer.move) return null
  return { key, model, variant, move: answer.move, pv, savedAt: Date.now() }
}

export function usableAnalysis(entry, { key, model, p, pv = 1 }) {
  if (!entry || entry.key !== key || entry.model !== model) return null
  if (entry.variant !== p.variant || !Array.isArray(entry.pv)) return null
  if (
    !entry.move ||
    entry.pv.length < pv ||
    entry.pv[0]?.pv?.[0] !== entry.move
  )
    return null
  try {
    // 离线数据可能来自旧版本或上次中断写入。任一路候选不完整都回到正常搜索。
    const seen = new Set()
    for (const line of entry.pv.slice(0, pv)) {
      if (
        !Array.isArray(line?.pv) ||
        !line.pv.length ||
        line.pv.some(
          (move) => typeof move !== 'string' || !/^[a-i]\d[a-i]\d$/.test(move),
        ) ||
        !Number.isFinite(line.cp) ||
        !legal(p, ...parseMove(line.pv[0])) ||
        seen.has(line.pv[0])
      )
        return null
      seen.add(line.pv[0])
    }
  } catch {
    return null
  }
  return {
    ...entry,
    pv: entry.pv.slice(0, pv).map((line) => ({ ...line, pv: [...line.pv] })),
  }
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE))
        database.createObjectStore(STORE, { keyPath: 'key' })
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

async function transact(mode, operate) {
  const database = await openDb()
  return new Promise((resolve, reject) => {
    let request
    try {
      const tx = database.transaction(STORE, mode)
      request = operate(tx.objectStore(STORE))
      tx.oncomplete = () => {
        const result = request.result
        database.close()
        resolve(result)
      }
      tx.onabort = tx.onerror = () => {
        database.close()
        reject(tx.error || request.error)
      }
    } catch (error) {
      database.close()
      reject(error)
    }
  })
}

export const readAnalysis = (key) =>
  transact('readonly', (store) => store.get(key))
export const storeAnalysis = (entry) =>
  transact('readwrite', (store) => store.put(entry))
export const countAnalysis = () =>
  transact('readonly', (store) => store.count())
export const clearAnalysis = () =>
  transact('readwrite', (store) => store.clear())

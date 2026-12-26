import { readDocument, documentFor } from './notation.js'
import { initial, keyOf, legal, parseMove, notation } from './position.js'

// 经典版的 autosave 和 book 原样保留。新版每种棋有自己的工作副本，切换时无需清空主线。
export function loadValue(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('jq2:' + key)) ?? fallback
  } catch {
    return fallback
  }
}
export function saveValue(key, value) {
  try {
    localStorage.setItem('jq2:' + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function restored(variant) {
  const saved = loadValue('last:' + variant, null)
  if (saved)
    try {
      const d = readDocument(saved)
      if (d.variant === variant) {
        d.id = saved.id
        return d
      }
    } catch {}
  return documentFor(initial(variant))
}
export const starterBooks = {
  xiangqi: [
    ['h2e2', '中炮'],
    ['h0g2', '起马'],
    ['g0e2', '飞相'],
    ['g3g4', '仙人指路'],
    ['b2d2', '过宫炮'],
    ['h2g2', '兵底炮'],
  ],
  jieqi: [
    ['h2h9', '暗炮打马'],
    ['b2b9', '暗炮打马'],
    ['e3e4', '中兵开路'],
    ['g0e2', '暗相飞中'],
    ['h0g2', '暗马出动'],
    ['b2e2', '暗炮平中'],
  ],
}
export function bookRows(p, myBook) {
  const k = keyOf(p)
  const rows = (myBook[k] || []).map((r) => ({ ...r, own: true }))
  if (k === keyOf(initial(p.variant)))
    for (const [move, title] of starterBooks[p.variant]) {
      if (!rows.some((m) => m.move === move))
        rows.push({ move, title, priority: 0 })
    }
  return rows
    .filter((x) => legal(p, ...parseMove(x.move)))
    .map((r) => ({ ...r, label: notation(p, r.move) }))
    .sort((a, b) => b.priority - a.priority)
}
export function addBook(book, p, move, title, priority = 1) {
  if (!move || !/^[a-i]\d[a-i]\d$/.test(move) || !legal(p, ...parseMove(move)))
    throw Error('请输入当前局面的合法坐标着法')
  const k = keyOf(p)
  book[k] = [
    ...(book[k] || []).filter((item) => item.move !== move),
    {
      move,
      title: String(title || '自选着法').slice(0, 100),
      priority: Math.max(0, Math.min(99, Math.round(Number(priority) || 0))),
    },
  ]
}

// 完整棋谱放在 IndexedDB，保存成功后才更新书架。不可用时仍能导出文件，不删旧谱。
function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('jieqi-studio', 1)
    req.onupgradeneeded = () =>
      req.result.createObjectStore('games', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function transact(operate) {
  const data = await db()
  return new Promise((resolve, reject) => {
    const tx = data.transaction('games', 'readwrite')
    const request = operate(tx.objectStore('games'))
    tx.oncomplete = () => {
      data.close()
      resolve(request.result)
    }
    tx.onabort = tx.onerror = () => {
      data.close()
      reject(tx.error)
    }
  })
}
export async function listGames() {
  const rows = await transact((store) => store.getAll())
  return rows
    .map((g) => ({
      id: g.id,
      title: g.title,
      variant: g.variant,
      date: g.date,
      count: g.nodes.length - 1,
      result: g.result,
      meta: g.meta || {},
      positions: [
        ...new Set(g.nodes.map((n) => n.fen.split(' ').slice(0, 4).join(' '))),
      ],
      bookmarks: g.nodes.filter((n) => n.bookmark).length,
      red: g.players.red,
      black: g.players.black,
      star: !!g.star,
    }))
    .sort((a, b) => Number(b.star) - Number(a.star) || b.date - a.date)
}
export async function getGame(id) {
  const saved = await transact((store) => store.get(id))
  if (!saved) throw Error('未找到这份棋谱')
  const d = readDocument(saved)
  d.id = saved.id
  return d
}
export async function saveGame(doc) {
  const copy = JSON.parse(JSON.stringify(doc))
  const prior = await transact((store) => store.get(copy.id))
  copy.star = !!prior?.star
  copy.date = Date.now()
  await transact((store) => store.put(copy))
}
export async function starGame(id) {
  const item = await transact((store) => store.get(id))
  if (item) {
    item.star = !item.star
    await transact((store) => store.put(item))
  }
}
export const deleteGame = (id) => transact((store) => store.delete(id))

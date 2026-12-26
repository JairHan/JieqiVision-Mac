import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initial,
  advance,
  keyOf,
  moves,
  validate,
} from '../src/studio/position.js'
import {
  generateAnalysis,
  cacheOptions,
  continuations,
} from '../src/studio/precompute.js'
import { analysisKey, usableAnalysis } from '../src/studio/analysisLibrary.js'

function batch(root, target, db = new Map()) {
  const model = root.variant === 'jieqi' ? 'jieqi' : 'pika-next'
  const task = { target, done: 0, failed: 0, skipped: 0 }
  const options = cacheOptions({ threads: 2, hash: 64 }, model, {
    mode: 'depth',
    depth: 8,
    finishMs: 5000,
    pv: 1,
  })
  const requests = []
  const config = {
    task,
    root,
    model,
    options,
    read: (key) => db.get(key),
    store: (entry) => db.set(entry.key, entry),
    cancelled: () => false,
    search: (p, plan) => {
      assert.equal(validate(p), '')
      assert.equal(plan.depth, 8)
      assert.equal(plan.finishMs, 5000)
      requests.push(keyOf(p))
      const move = moves(p)[0]
      return { move, pv: [{ cp: 12, pv: [move] }] }
    },
  }
  return { config, task, db, requests }
}

test('揭棋预生成分别记录每种翻子及已知和未知的暗吃，不改实盘', () => {
  const p = initial()
  const saved = structuredClone(p)
  const results = [...continuations(p, ['h2h9'])]
  assert.equal(results.length, 42)
  assert.equal(new Set(results.map(keyOf)).size, 42)
  assert.ok(results.every((child) => !validate(child)))
  assert.deepEqual(p, saved)
})

test('按当前局面逐层预生成，缓存可直接命中，再次运行只新增指定数量', async () => {
  const root = advance(initial('xiangqi'), 'h2e2')
  const { config, task, db, requests } = batch(root, 1000)
  await generateAnalysis(config)
  assert.equal(task.done, 1000)
  assert.equal(new Set(requests).size, 1000)
  assert.equal(db.size, 1000)
  const key = analysisKey(root, config.model, config.options)
  assert.ok(usableAnalysis(db.get(key), { key, p: root, model: config.model }))
  assert.ok(
    !db.has(analysisKey(root, config.model, { ...config.options, depth: 9 })),
  )
  const next = batch(root, 2, db)
  await generateAnalysis(next.config)
  assert.equal(next.task.skipped, 1000)
  assert.equal(next.requests.length, 2)
  assert.equal(db.size, 1002)
})

test('中途取消不写入未完成的搜索，数据库写入失败不计入完成数', async () => {
  const { config, task, db } = batch(initial(), 5)
  let cancel = false
  const search = config.search
  config.search = (p, q) => {
    cancel = task.done === 2
    return search(p, q)
  }
  config.cancelled = () => cancel
  await generateAnalysis(config)
  assert.equal(db.size, 2)
  assert.equal(task.done, 2)
  const next = batch(initial(), 2)
  next.config.store = () => {
    throw Error('quota')
  }
  await assert.rejects(generateAnalysis(next.config), /quota/)
  assert.equal(next.task.done, 0)
})

test('不完整的多路候选不能入库，连续失败时停止', async () => {
  const { config, task, db } = batch(initial(), 2)
  config.options.pv = 3
  await assert.rejects(generateAnalysis(config), /连续 5 次/)
  assert.equal(task.failed, 5)
  assert.equal(db.size, 0)
})

test('起点缺少评分时仅重试一次，失败结果不落库', async () => {
  const { config, db, task } = batch(initial(), 1)
  const search = config.search
  let attempts = 0
  config.search = (p, q) => (++attempts === 1 ? null : search(p, q))
  await generateAnalysis(config)
  assert.equal(attempts, 2)
  assert.equal(task.done, 1)
  assert.equal(task.failed, 0)
  assert.ok(db.has(analysisKey(config.root, config.model, config.options)))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/studio/engine.js'
import {
  engineResources,
  hashLimit,
  numericSettings,
} from '../src/studio/hardware.js'
import { pairMatch } from '../src/studio/match.js'
import {
  decisionPlan,
  readPlan,
  playingPlan,
  prediction,
  hit,
  rankLines,
  parseOption,
} from '../src/studio/thinking.js'
import { initial, advance, toFen, keyOf } from '../src/studio/position.js'
import { loadPrefs, savePrefs, createJournal } from '../src/studio/workbench.js'
const p = initial('xiangqi')
const after = advance(p, 'h2e2')
const projected = advance(after, 'h9g7')
const prefs = { mode: 'exact', ms: 3000, pv: 1, threads: 2 }
const expected = { fen: toFen(p), move: 'h2e2', ponder: 'h9g7' }
const plan = decisionPlan(p, prefs)
function fixture(t) {
  let time = 10,
    id = null
  const tasks = [],
    commands = []
  t.mock.method(performance, 'now', () => time)
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    const task = { fn, due: time + ms }
    tasks.push(task)
    return task
  })
  t.mock.method(globalThis, 'clearTimeout', (x) => {
    if (x) x.skip = true
  })
  t.mock.method(globalThis, 'setInterval', () => ({}))
  t.mock.method(globalThis, 'clearInterval', () => {})
  function tick(ms) {
    const end = time + ms
    for (let count = 0; count < 100; count++) {
      const due = tasks
        .filter((x) => !x.skip && x.due <= end)
        .sort((a, b) => a.due - b.due)[0]
      if (!due) {
        time = end
        return
      }
      due.skip = true
      time = due.due
      due.fn()
    }
    assert.fail('出现未退出的计时循环')
  }
  const api = createEngine(
    async (op, a) => {
      if (op === 'start') id = a.session
      commands.push({ op, ...a, t: time })
      if (op === 'promoteSearch') return { ready: true }
    },
    prefs,
    { keepAlive: () => true },
  )
  const frame = (text, x = {}) => api.receive({ id, text, ...x })
  t.after(() => api.close())
  return {
    api,
    tick,
    frame,
    boot() {
      frame('uciok')
      frame('readyok')
    },
    id: () => id,
    go: () => commands.filter((c) => c.text?.startsWith('go ')),
    stop: () => commands.filter((c) => c.text === 'stop'),
  }
}
test('T01–02 拆棋持续更新完整层，读秒不参与分析或复盘，不签发走棋凭据', async (t) => {
  const f = fixture(t),
    { api } = f
  api.standby('xiangqi')
  assert.equal(f.go().length, 0)
  assert.equal(f.id(), null)
  const promise = api.search(p, readPlan(prefs))
  f.boot()
  assert.equal(f.go()[0].text, 'go infinite')
  f.frame('info depth 13 score cp 36 pv h2e2 h9g7')
  f.frame('info depth 14 score cp 150 lowerbound pv g3g4')
  f.tick(6000)
  assert.equal(api.ui.pv[0].cp, 36)
  assert.equal(api.ui.delivery, null)
  assert.equal(f.stop().length, 0)
  api.cancel(false, true)
  assert.equal(await promise, null)
  assert.equal(api.ui.pv[0].depth, 13)
  assert.equal(api.ui.best, '')
  assert.equal(playingPlan({ ...prefs, aiMs: 1400 }).ms, 1400)
})
test('T03 早返重新长搜并等满原时限，未接到终值不得动子', async (t) => {
  const f = fixture(t),
    { api } = f
  const done = api.search(p, plan)
  f.tick(500)
  f.boot()
  f.tick(180)
  f.frame('bestmove h2e2 ponder h9g7')
  assert.equal(f.go().length, 2)
  assert(f.go().every((c) => c.text === 'go infinite'))
  f.tick(2819)
  assert.equal(api.ui.delivery, null)
  assert.equal(f.stop().length, 0)
  f.tick(1)
  assert.equal(f.stop().length, 1)
  assert.equal(f.stop()[0].t - f.go()[0].t, 3000)
  assert.equal(api.ui.delivery, null)
  f.frame('bestmove b2e2 ponder b9c7')
  assert.equal((await done).move, 'b2e2')
  assert.equal(api.ui.delivery.move, 'b2e2')
  assert.equal(api.ui.ponder, 'b9c7')
})
test('T04–05、T33 绝杀早定也只在达到门槛后提交，不伪报剩余时间在搜索', async (t) => {
  const f = fixture(t),
    { api } = f
  const done = api.search(p, { ...plan, minMs: 3500 })
  f.boot()
  f.tick(155)
  f.frame('info depth 7 score mate 1 pv h2e2')
  f.frame('bestmove h2e2')
  assert.equal(f.go().length, 1)
  assert.equal(api.ui.stage, 'gate')
  f.tick(3344)
  assert.equal(api.ui.delivery, null)
  f.tick(1)
  assert.equal((await done).move, 'h2e2')
  assert.equal(api.ui.searchingMs, 155)
  assert.equal(api.ui.elapsedMs, 3500)
})
test('T06 命中已算分支，实盘批准前不能使用结果，命中后无第二轮等待', async (t) => {
  const f = fixture(t),
    { api } = f
  const done = api.search(projected, { mode: 'infinite', role: 'forecast' })
  f.boot()
  const task = api.ui.task
  f.tick(810)
  f.frame('info depth 12 score cp 16 pv h0g2')
  assert.equal(api.ui.projection[0].cp, 16)
  assert.deepEqual(api.ui.pv, [])
  assert.equal(api.ui.delivery, null)
  assert.equal(await api.promote(task, toFen(p)), false)
  assert(await api.promote(task, toFen(projected)))
  assert.equal(f.go().length, 1)
  assert.equal(f.stop().length, 1)
  assert.equal(f.stop()[0].finish, true)
  f.frame('bestmove h0g2')
  assert.equal((await done).move, 'h0g2')
  assert.equal(api.ui.delivery.hit, true)
  assert.equal(await api.promote(task, toFen(projected)), false)
})
test('T06 预测早返只显示准备完成，仍要对手真实应手，遵守独立最短间隔', async (t) => {
  const f = fixture(t),
    { api } = f
  const done = api.search(projected, { mode: 'infinite', role: 'forecast' })
  f.boot()
  f.tick(300)
  f.frame('bestmove h0g2')
  assert.equal(api.ui.stage, 'prepared')
  assert.equal(api.ui.best, '')
  assert.equal(api.ui.delivery, null)
  f.tick(5000)
  await api.promote(api.ui.task, toFen(projected), 250)
  f.tick(249)
  assert.equal(api.ui.delivery, null)
  f.tick(1)
  assert.equal((await done).move, 'h0g2')
})
test('T07 猜错后真正局面算满 T，过期输出不写回', async (t) => {
  const f = fixture(t),
    { api } = f
  const first = api.search(projected, { mode: 'infinite', role: 'forecast' })
  f.boot()
  f.tick(1000)
  const task = api.ui.task
  const real = advance(after, 'b9c7')
  const done = api.search(real, plan)
  assert.equal(await first, null)
  assert.equal(f.go().length, 1)
  f.frame('bestmove h0g2', { task })
  f.frame('bestmove h0g2', { task })
  assert.equal(api.ui.best, '')
  f.tick(2999)
  assert.equal(f.stop().length, 1)
  f.tick(1)
  assert.equal(f.stop().length, 2)
  f.frame('bestmove b0c2')
  assert.equal((await done).move, 'b0c2')
  assert.equal(api.ui.delivery.fen, toFen(real))
})
test('T08–10、T44 预测需相同全盘、轮次、历史、棋种与授权上下文，连跳或新翻子不能命中', () => {
  const branch = { ...prediction(p, expected, after), context: 'A' }
  const ok = {
    context: 'A',
    steps: [{ uci: 'h9g7' }],
    position: projected,
    before: toFen(after),
  }
  assert(hit(branch, ok))
  for (const change of [
    { context: 'B' },
    { steps: [{}, ...ok.steps] },
    { position: { ...projected, full: 100 } },
    { uncertain: true },
    { position: { ...projected, variant: 'jieqi' } },
    { position: { ...projected, captured: { N: 1 } } },
    { steps: [{ uci: 'h9g7', reveal: 'n' }] },
  ])
    assert(!hit(branch, { ...ok, ...change }))
  assert(prediction(p, expected, after, [keyOf(projected)]).reason)
  const dark = initial('jieqi')
  assert(
    prediction(
      dark,
      { fen: toFen(dark), move: 'h0g2' },
      advance(dark, 'h0g2', 'R'),
    ).reason,
  )
  assert(
    prediction(
      p,
      { ...expected, ponder: '', main: { pv: ['a3a4', 'h9g7'] } },
      after,
    ).reason,
  )
})
test('T10、T15 进程更换仍保留同一手的截止时间，旧会话及取消后的结果无效', async (t) => {
  const f = fixture(t),
    { api } = f
  const done = api.search(p, plan)
  f.boot()
  const old = f.id()
  f.tick(850)
  api.receive({ id: old, exited: true })
  f.tick(250)
  f.boot()
  f.frame('bestmove b2e2', { id: old })
  f.tick(1899)
  assert.equal(f.stop().length, 0)
  f.tick(1)
  assert.equal(f.stop().length, 1)
  api.cancel(true)
  f.frame('bestmove h2e2')
  assert.equal(await done, null)
  assert.equal(api.ui.delivery, null)
})
test('最长用时、定深、分阶段和立即出招互不影响', async (t) => {
  const f = fixture(t)
  assert.equal(decisionPlan(p, { ...prefs, mode: 'time' }).mode, 'time')
  assert.equal(
    decisionPlan(p, { ...prefs, mode: 'depth', autoDepthMs: 5000 }).finishMs,
    5000,
  )
  assert.equal(
    decisionPlan(p, { ...prefs, mode: 'smart', earlyMs: 620 }).finishMs,
    620,
  )
  const done = f.api.search(p, plan)
  f.boot()
  f.tick(170)
  f.api.finishNow()
  f.frame('bestmove h2e2')
  assert.equal((await done).move, 'h2e2')
  assert.equal(f.api.ui.elapsedMs, 170)
  assert(!f.api.ui.delivery.hit)
  assert.equal(plan.finishMs, 3000)
})
test('T27–28 选项有范围、文件路径不外露、最终主线不借分', () => {
  const opt = parseOption(
    'option name Move Overhead type spin default 10 min 0 max 5000',
  )
  assert.equal(opt.max, 5000)
  assert.equal(
    parseOption('option name EvalFile type string default private.nnue'),
    null,
  )
  const lines = [
    { pv: ['h2e2'], cp: 8 },
    { pv: ['h2e2'], cp: 7 },
    { pv: ['b2e2'], cp: 11 },
  ]
  assert.deepEqual(
    rankLines(lines, 'b2e2').map((x) => x.cp),
    [11, 8],
  )
  assert.equal(rankLines(lines, 'h0g2').length, 0)
})
test('T48、T50 迁移保留偏好与旧版存档，诊断不含屏幕或凭据', (t) => {
  const saved = globalThis.localStorage
  t.after(() => {
    globalThis.localStorage = saved
  })
  const store = new Map([
    [
      'jq2:prefs',
      JSON.stringify({ variant: 'jieqi', mode: 'time', ms: 1700, auto: false }),
    ],
  ])
  globalThis.localStorage = {
    getItem: (k) => store.get(k),
    setItem: (k, v) => store.set(k, v),
  }
  const settings = loadPrefs()
  assert.equal(settings.mode, 'exact')
  assert.equal(settings.ms, 1700)
  savePrefs({ ...settings, ms: 1200, armed: true })
  assert.equal(loadPrefs().ms, 1200)
  assert.equal(loadPrefs().armed, undefined)
  assert.equal(JSON.parse(store.get('jq2:prefs')).ms, 1700)
  const journal = createJournal()
  journal.record({ doc: '本人姓名', engine: 'pika', fen: toFen(p) }, '落子', {
    task: 'secret',
    key: 'secret',
    frame: 'screenshot',
  })
  assert(!/本人姓名|secret|screenshot|rnbak/.test(journal.json()))
})

test('T15 已交招但尚未投递时引擎退出，原时限不复位，新进程仍须返回新终值', async (t) => {
  const f = fixture(t)
  const opts = { ...plan, hand: 'round1-ply0' }
  const answer = f.api.search(p, opts)
  f.boot()
  f.tick(3000)
  f.frame('bestmove h2e2')
  assert.equal((await answer).move, 'h2e2')
  f.api.receive({ id: f.id(), exited: true })
  f.tick(250)
  f.boot()
  const retry = f.api.search(p, opts)
  assert.equal(f.api.ui.delivery, null)
  f.tick(99)
  assert.equal(f.stop().length, 1)
  f.tick(1)
  assert.equal(f.stop().length, 2)
  assert.equal(f.go()[0].timing.budget, f.go()[1].timing.budget)
  assert.notEqual(f.go()[0].timing.task, f.go()[1].timing.task)
  f.frame('bestmove b2e2')
  assert.equal((await retry).move, 'b2e2')
  f.api.clearHand()
  const next = f.api.search(p, opts)
  f.tick(2999)
  assert.equal(f.stop().length, 2)
  f.tick(1)
  assert.equal(f.stop().length, 3)
  f.frame('bestmove g3g4')
  assert.equal((await next).move, 'g3g4')
})

// 固定硬件信息以覆盖网页并发数偏小、机器更换、不同内核和后台恢复，测试不申请真实内存。
function hardware(t, processors = 10, memoryMB = 16384) {
  const old = globalThis.qiMouHardware
  globalThis.qiMouHardware = { processors, memoryMB }
  t.after(() => {
    if (old === undefined) delete globalThis.qiMouHardware
    else globalThis.qiMouHardware = old
  })
}

test('手填线程、非预置内存和选子间隔按原值保存，留空保留上一有效值', (t) => {
  hardware(t)
  const input = {
    threads: 9,
    hash: 768,
    backgroundThreads: 7,
    depth: 69,
    gap: 237,
    pv: 7,
    compareThreads: 4,
    compareHash: 333,
    reviewMs: 371,
    aiMs: 1611,
    ms: 2345,
    clock: 17,
    inc: 13,
  }
  const p = numericSettings(input)
  for (const [k, v] of Object.entries(input)) assert.equal(p[k], v, k)
  const kept = numericSettings(
    { threads: '', hash: NaN, pv: null, depth: ' ', gap: Infinity },
    p,
  )
  for (const [k, v] of Object.entries(input)) assert.equal(kept[k], v, k)
  assert.equal(
    decisionPlan(initial('xiangqi'), { ...p, mode: 'depth' }).depth,
    69,
  )
  const fit = numericSettings({
    threads: 999,
    hash: 1e12,
    backgroundThreads: -9,
    compareHash: 99999999,
    pv: 777,
    depth: -1,
  })
  assert.equal(fit.threads, 10)
  assert.equal(fit.hash, 8192)
  assert.equal(fit.compareHash, 4096)
  assert.equal(fit.pv, 16)
  assert.equal(fit.backgroundThreads, 1)
  assert.equal(fit.depth, 1)
  assert.equal(hashLimit(false, 8192), 4096)
  assert.equal(numericSettings({ threads: '3.7', hash: -2 }).threads, 4)
  assert.equal(numericSettings({ threads: '3.7', hash: -2 }).hash, 1)
})

test('抑制临时过热与后台线程，只对当前引擎施加更小上限', (t) => {
  hardware(t)
  const preset = { threads: 10, backgroundThreads: 4, hash: 999 }
  const opts = [
    parseOption('option name Threads type spin default 1 min 1 max 6'),
    parseOption('option name Hash type spin default 8 min 8 max 256'),
  ]
  assert.deepEqual(engineResources(preset, 'pika', opts), {
    threads: 6,
    hash: 256,
  })
  assert.deepEqual(engineResources(preset, 'pika', [], { background: true }), {
    threads: 4,
    hash: 999,
  })
  assert.equal(
    engineResources(preset, 'pika', [], { background: true, thermal: 2 })
      .threads,
    2,
  )
  assert.deepEqual(engineResources(preset, 'eleeye'), { threads: 1, hash: 512 })
  assert.deepEqual(engineResources({ ...preset, hash: 2 }, 'eleeye'), {
    threads: 1,
    hash: 16,
  })
  assert.deepEqual(engineResources(preset, 'pika'), { threads: 10, hash: 999 })
  assert.equal(
    engineResources({ threads: 3, backgroundThreads: 8 }, 'pika', [], {
      background: true,
    }).threads,
    3,
  )
  const match = pairMatch(initial('xiangqi'), {
    a: 'pika',
    b: 'fairy',
    threads: 7,
    hash: 999,
  })
  assert.equal(match.threads, 7)
  assert.equal(match.hash, 999)
})

test('手填资源实际写入引擎，后台与前台转换恢复原值，多路搜索不截断到五路', async (t) => {
  hardware(t)
  const output = []
  const engine = createEngine(
    async (op, a) => {
      output.push({ op, ...a })
      return true
    },
    { threads: 9, hash: 768, backgroundThreads: 3, xiangqiModel: 'pika' },
  )
  try {
    const first = engine.search(p, {
      mode: 'depth',
      depth: 73,
      pv: 7,
      role: 'read',
    })
    await Promise.resolve()
    const id = output[0].session,
      send = (text) => engine.receive({ id, text })
    send('option name Threads type spin default 1 min 1 max 1024')
    send('option name Hash type spin default 16 min 1 max 33554432')
    send('option name MultiPV type spin default 1 min 1 max 128')
    send('uciok')
    send('readyok')
    const commands = () =>
      output.filter((x) => x.op === 'send').map((x) => x.text)
    for (const cmd of [
      'setoption name Threads value 9',
      'setoption name Hash value 768',
      'setoption name MultiPV value 7',
      'go depth 73',
    ])
      assert(commands().includes(cmd), cmd)
    const line = ['h2e2', 'b2e2', 'h0g2', 'b0c2', 'a3a4', 'c3c4', 'g3g4']
    line.forEach((m, i) =>
      send(
        'info depth 73 multipv ' +
          (i + 1) +
          ' score cp ' +
          (20 - i) +
          ' pv ' +
          m,
      ),
    )
    send('bestmove h2e2')
    assert.equal((await first).pv.length, 7)
    const back = engine.search(p, {
      mode: 'time',
      ms: 150,
      pv: 1,
      role: 'scout',
    })
    assert.equal(engine.ui.threads, 3)
    send('bestmove b2e2')
    await back
    const main = engine.search(p, {
      mode: 'depth',
      depth: 2,
      pv: 1,
      role: 'read',
    })
    assert.equal(engine.ui.threads, 9)
    send('bestmove h2e2')
    await main
    assert.equal(engine.ui.hash, 768)
    assert.deepEqual(
      commands().filter((c) => c.startsWith('setoption name Threads')),
      [
        'setoption name Threads value 9',
        'setoption name Threads value 3',
        'setoption name Threads value 9',
      ],
    )
  } finally {
    engine.close()
  }
})

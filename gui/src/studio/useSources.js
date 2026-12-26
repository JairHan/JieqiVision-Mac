import { reactive, computed, watch, onUnmounted, nextTick } from 'vue'
import { native, windows } from '../native'
import { toFen, keyOf, validate } from './position.js'
import { perspectiveOf, mirror } from './records.js'
import { dbQuery, dbRows, parseCloud } from './bookFormats.js'
import { lookup } from './opening.js'
import { bound } from './thinking.js'

// 外部棋库与引擎并行查询。分支、重复局面、换盘、关闭开关都会使在途请求过期。
export function useSources({
  s,
  prefs,
  pos,
  mySide,
  link,
  result,
  notify,
  trace,
}) {
  const cloud = reactive({
    status: '未开启',
    rows: [],
    loading: false,
    error: '',
    age: 0,
    fen: '',
    time: 0,
    cached: false,
  })
  const db = reactive({ rows: {}, status: {}, loading: false })
  const fen = computed(() => toFen(pos.value))
  const identity = computed(() =>
    [s.doc.id, s.doc.cursor, s.doc.variant, fen.value, link.ui.session].join(
      '|',
    ),
  )
  const banks = computed(() => s.banks.banks.filter((b) => b.enabled && b.ref))
  const usable = computed(
    () =>
      !windows &&
      !s.review &&
      !s.training &&
      !s.editing &&
      !s.preview &&
      !s.pending &&
      (!link.ui.mode ||
        (link.ui.known &&
          link.ui.locked &&
          !link.ui.estimated &&
          !link.ui.paused &&
          !link.ui.manual)) &&
      !validate(pos.value),
  )
  const supported = computed(
    () => pos.value.variant === 'xiangqi' || prefs.cloudService === 'custom',
  )
  const key = computed(() =>
    [
      identity.value,
      prefs.cloudService,
      prefs.cloudURL,
      prefs.cloudMetric,
    ].join('|'),
  )
  const cache = new Map()
  let round = 0,
    reading = 0,
    delay = 0,
    localDelay = 0,
    until = 0
  function cancel() {
    ++round
    clearTimeout(delay)
    if (cloud.loading && !windows) native('cloudCancel').catch(() => {})
    cloud.loading = false
  }
  function forget() {
    cancel()
    Object.assign(cloud, {
      rows: [],
      error: '',
      time: 0,
      age: 0,
      fen: '',
      cached: false,
      status: !supported.value
        ? '仅支持普通象棋'
        : prefs.cloudAuto
          ? '等待稳定局面'
          : '仅手动查询',
    })
  }
  async function query(manual = true) {
    if (!supported.value)
      return notify('中国象棋云库不支持暗子，揭棋可使用兼容的自建服务')
    if (!usable.value) return notify('请先回到已确认的实盘或本地局面')
    if (prefs.cloudService === 'http') {
      if (!manual) return
      if (
        !window.confirm(
          '本次通过公开 HTTP 接口向 www.chessdb.cn 发送盘面和行棋方，传输为明文。仅展示参考着法。确定查询？',
        )
      )
        return
    }
    if (
      prefs.cloudService === 'custom' &&
      !/^https:\/\/[^\s?#@]+$/i.test(prefs.cloudURL || '')
    )
      return notify('请先输入无账号和查询参数的 HTTPS 地址', true)
    if (!manual && (!prefs.cloudAuto || result.value)) return
    const p = pos.value
    const board =
      p.variant === 'xiangqi'
        ? fen.value.split(' ').slice(0, 2).join(' ')
        : toFen(perspectiveOf(p))
    const signature = [
      prefs.cloudService,
      prefs.cloudURL,
      prefs.cloudMetric,
      p.variant,
      board,
    ].join('|')
    const prior = cache.get(signature)
    cancel()
    if (!manual && prior && Date.now() - prior.time < 120000) {
      Object.assign(cloud, prior, { cached: true, fen: fen.value })
      return
    }
    const token = round,
      stamp = key.value,
      at = performance.now()
    const stale = () => token !== round || stamp !== key.value || !usable.value
    Object.assign(cloud, {
      loading: true,
      rows: [],
      status: '查询中',
      error: '',
      cached: false,
      time: 0,
    })
    until = at + 650
    let timeout = 0
    const ms = bound(prefs.cloudMs, 500, 12000, 2300)
    try {
      const request = native('cloudLookup', {
        board,
        manual,
        metric: prefs.cloudMetric,
        variant: p.variant,
        ms,
        service: prefs.cloudService,
        url: prefs.cloudService === 'custom' ? prefs.cloudURL : '',
      })
      const clock = new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(Error('云库超时，本地分析继续')),
          ms + 140,
        )
      })
      const raw = await Promise.race([request, clock])
      if (stale()) return
      const rows = parseCloud(p, raw)
      const value = {
        rows,
        status: rows.length ? rows.length + ' 个可用着法' : '未命中',
        time: Date.now(),
        age: Math.round(performance.now() - at),
        error: '',
      }
      Object.assign(cloud, value, { fen: fen.value })
      cache.set(signature, value)
      if (cache.size > 80) cache.delete(cache.keys().next().value)
      trace('云库返回', { ms: value.age, count: rows.length })
    } catch (error) {
      if (stale()) return
      cloud.status = '未返回'
      cloud.error = error.message || String(error)
      trace('云库未返回', { ms: Math.round(performance.now() - at) })
    } finally {
      clearTimeout(timeout)
      if (token === round) cloud.loading = false
    }
  }
  function schedule() {
    forget()
    if (
      !prefs.cloudAuto ||
      !usable.value ||
      !supported.value ||
      prefs.cloudService === 'http'
    )
      return
    delay = setTimeout(
      () => query(false),
      Math.max(320, until - performance.now()),
    )
  }
  async function local() {
    const token = ++reading
    const p = perspectiveOf(
        pos.value,
        s.ai === 'off' ? 'full' : pos.value.turn,
      ),
      id = identity.value
    db.rows = {}
    db.status = {}
    if (!banks.value.length || s.editing || s.training || s.review || windows) {
      db.loading = false
      return
    }
    db.loading = true
    await Promise.all(
      banks.value.map(async (bank) => {
        if (bank.format === 'XQB 1' && p.variant !== 'xiangqi') {
          db.status[bank.ref] = '仅限象棋'
          return
        }
        try {
          const q = dbQuery(p)
          const r = await native('bookLookup', { ref: bank.ref, ...q })
          if (token !== reading || identity.value !== id) return
          const rows = dbRows(p, r, q)
          if (
            prefs.mirrorBook &&
            bank.format !== 'XQB 1' &&
            keyOf(mirror(p)) !== keyOf(p)
          ) {
            const extra = dbQuery(mirror(p))
            const second = await native('bookLookup', {
              ref: bank.ref,
              ...extra,
            })
            if (token !== reading || identity.value !== id) return
            rows.push(
              ...dbRows(p, second, extra, true).filter(
                (r) => !rows.some((o) => o.move === r.move),
              ),
            )
          }
          db.rows[bank.ref] = { [keyOf(p)]: rows }
          db.status[bank.ref] = rows.length + ' 条'
        } catch (e) {
          if (token === reading) db.status[bank.ref] = e.message || '查询失败'
        }
      }),
    )
    if (token === reading) db.loading = false
  }
  const disk = computed(() => banks.value.length > 0)
  async function readForPlayer() {
    await nextTick()
    clearTimeout(localDelay)
    let guard
    try {
      await Promise.race([
        local(),
        new Promise((ok) => {
          guard = setTimeout(ok, 225)
        }),
      ])
    } finally {
      clearTimeout(guard)
    }
  }
  const store = computed(() => ({
    ...s.banks,
    banks: s.banks.banks.map((b) =>
      b.ref ? { ...b, items: db.rows[b.ref] || {} } : b,
    ),
  }))
  const rows = computed(() =>
    lookup(
      store.value,
      perspectiveOf(pos.value, s.ai === 'off' ? 'full' : pos.value.turn),
      prefs,
    ),
  )
  watch([key, usable, () => prefs.cloudAuto], schedule, { immediate: true })
  watch(
    [
      identity,
      () => s.banks,
      () => prefs.mirrorBook,
      () => !!s.training,
      () => !!s.editing,
      () => !!s.review,
      () => s.ai,
    ],
    () => {
      ++reading
      db.rows = {}
      clearTimeout(localDelay)
      if (banks.value.length) localDelay = setTimeout(local, 60)
    },
    { immediate: true },
  )
  onUnmounted(() => {
    cancel()
    clearTimeout(localDelay)
    ++reading
  })
  return {
    cloud,
    db,
    query,
    local,
    rows,
    disk,
    readForPlayer,
    supported,
    usable,
    forget,
  }
}

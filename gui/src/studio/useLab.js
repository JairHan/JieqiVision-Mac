import { reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { native, windows } from '../native'
import { createEngine } from './engine.js'
import { models, modelKey } from './models.js'
import { initial, toFen, notation } from './position.js'
import { readDocument, stateOf } from './notation.js'
import { perspectiveOf } from './records.js'
import { pairMatch, playMatch, finishMatch, points } from './match.js'
import { lookup, chooseOpening } from './opening.js'
import { loadValue, saveValue, saveGame } from './library.js'

export function useLab({
  s,
  prefs,
  e,
  engine,
  variant,
  pos,
  link,
  model,
  result,
  notify,
  safe,
  quiesce,
  runSearch,
}) {
  const seats = [null, null]
  let stamp = 0
  const lab = reactive({
    other: '',
    parallel: false,
    secondary: null,
    running: false,
    reason: '',
    index: 0,
    status: '',
    series: null,
    form: null,
  })
  function spawn(lane, id, settings) {
    const enginePrefs = { ...settings, [modelKey(variant.value)]: id }
    const send = (op, payload) => native(op, { ...payload, lane: lane + 1 })
    const worker = createEngine(send, enginePrefs, {
      nativeClock: true,
      secondary: true,
    })
    seats[lane]?.close()
    seats[lane] = worker
    return worker
  }
  function release() {
    stamp++
    for (let i = 0; i < seats.length; i++) {
      seats[i]?.close()
      seats[i] = null
    }
    lab.parallel = false
    lab.running = false
  }
  const busy = computed(
    () =>
      !!(
        s.review ||
        s.editing ||
        s.training ||
        s.preview ||
        s.pending ||
        s.autoReplay ||
        s.ai !== 'off' ||
        s.lowPowerHold ||
        link.control.armed.value ||
        link.control.arming.value ||
        link.series.state.armed
      ),
  )
  const canCompare = computed(
    () =>
      !windows &&
      !busy.value &&
      !lab.running &&
      !result.value &&
      (!link.ui.mode || link.actionable.value),
  )
  const choices = computed(() =>
    models[variant.value].filter((m) => m.id !== model.value.id),
  )
  const selection = computed(
    () => choices.value.find((m) => m.id === lab.other) || choices.value[0],
  )
  function stopCompare() {
    if (!lab.parallel) return
    release()
    lab.secondary = null
  }
  function compare() {
    if (lab.parallel) {
      stopCompare()
      return
    }
    if (!canCompare.value) return
    const actor = selection.value
    const computer = spawn(0, actor.id, {
      threads: prefs.compareThreads,
      hash: prefs.compareHash,
    })
    lab.parallel = true
    lab.secondary = computer.ui
    const p = pos.value
    if (e.phase !== 'thinking' || e.fen !== toFen(p)) runSearch(true, {}, true)
    computer.search(p, {
      role: 'compare',
      mode: 'infinite',
      live: true,
      pv: 1,
      newGame: true,
    })
  }
  function open() {
    if (windows || busy.value || link.ui.mode)
      return notify('请先结束当前对局、编辑或窗口跟随，再开始本地引擎赛')
    stopCompare()
    lab.form = {
      a: model.value.id,
      b: choices.value[0].id,
      ms: 500,
      threads: 1,
      hash: 32,
      maxPly: 120,
      seed: 1,
      current: false,
      book: false,
    }
    lab.reason = ''
    lab.status = ''
    const old = loadValue('league:' + variant.value, null)
    lab.series = null
    if (
      old?.schema === 1 &&
      old.variant === variant.value &&
      old.games?.length === 2
    )
      try {
        for (const game of old.games) {
          const id = game.doc.id
          game.doc = readDocument(game.doc)
          game.doc.id = id
        }
        lab.series = old
      } catch {
        lab.reason = '上次比赛记录不完整，可重新建赛'
      }
    s.showTools = false
    s.modal = 'league'
  }
  function persist() {
    if (!lab.series) return true
    if (saveValue('league:' + lab.series.variant, lab.series)) return true
    release()
    lab.reason = '本机存储不足，比赛暂停，请导出赛程'
    return false
  }
  function pause() {
    if (!lab.running) return
    release()
    lab.status = '比赛暂停，已保留当前局面'
    persist()
  }
  const score = computed(() => (lab.series ? points(lab.series) : [0, 0]))
  async function start(fresh) {
    if (lab.running || link.ui.mode || busy.value || s.modal !== 'league')
      return
    await safe(async () => {
      if (fresh) {
        if (
          lab.series &&
          !lab.series.games.every((g) => g.done) &&
          !window.confirm('重新建赛会替换这份未完成的赛程。确定继续？')
        )
          return
        lab.series = pairMatch(
          lab.form.current ? pos.value : initial(variant.value),
          lab.form,
        )
        if (lab.series.book)
          lab.series.frozenBook = JSON.parse(
            JSON.stringify({
              manual: s.banks.manual,
              banks: [],
              bans: s.banks.bans,
              manualFirst: true,
            }),
          )
      }
      const spec = lab.series
      if (!spec || spec.games.every((g) => g.done)) return
      if (
        spec.actors.some(
          (m) =>
            !models[spec.variant].some(
              (a) => a.id === m.id && a.detail === m.detail,
            ),
        )
      )
        throw Error('内置模型版本已变，请建立新赛程')
      quiesce()
      engine.standby(variant.value, true)
      release()
      const token = stamp
      lab.running = true
      lab.reason = ''
      for (const [i, a] of spec.actors.entries())
        spawn(i, a.id, { threads: spec.threads, hash: spec.hash })
      const valid = () =>
        stamp === token &&
        lab.running &&
        s.modal === 'league' &&
        !link.ui.mode &&
        !busy.value
      try {
        if (!persist()) return
        for (let g = 0; g < 2 && valid(); g++) {
          const game = spec.games[g]
          lab.index = g
          let first = [true, true]
          while (!game.done && valid()) {
            const p = stateOf(game.doc)
            const player = game[p.turn],
              worker = seats[player]
            const visible = perspectiveOf(p, p.turn)
            const book =
              spec.frozenBook &&
              chooseOpening(lookup(spec.frozenBook, visible, {}))
            lab.status =
              '第 ' +
              (g + 1) +
              ' 局 · ' +
              spec.actors[player].short +
              ' · 第 ' +
              (game.doc.cursor + 1) +
              ' 手'
            const answer =
              book ||
              (await worker.search(p, {
                newGame: first[player],
                role: 'league',
                engineFen: toFen(visible),
                pv: 1,
                ms: spec.ms,
                finishMs: spec.ms,
                mode: 'time',
              }))
            if (!valid()) return
            if (!answer) throw Error('引擎未返回有效着法，已暂停，可继续比赛')
            if (!book) first[player] = false
            playMatch(spec, game, answer.move, book ? 'book' : 'engine')
            if (!persist()) return
            if (book) await new Promise((resolve) => setTimeout(resolve, 100))
          }
          if (game.done) await saveGame(game.doc)
        }
        if (valid()) lab.status = '两局已结束，未裁定的棋局暂不计分'
      } catch (err) {
        lab.reason = err.message || '比赛中断，已保留进度'
      } finally {
        if (stamp === token) {
          release()
          persist()
        }
      }
    })
  }
  function decide(game, value) {
    if (lab.running || !game.done) return
    finishMatch(game, value, '手工裁定', true)
    persist()
    safe(() => saveGame(game.doc))
  }
  function exportSeries() {
    if (!lab.series) return
    const { frozenBook, ...data } = lab.series
    safe(() =>
      native('save', {
        name: '棋眸-双局赛-' + data.id + '.json',
        text: JSON.stringify({ ...data, score: score.value }, null, 2),
      }),
    )
  }
  watch(
    () => [
      s.doc.id,
      s.doc.cursor,
      toFen(pos.value),
      model.value.id,
      link.ui.session,
      lab.other,
      busy.value,
    ],
    () => stopCompare(),
  )
  watch(
    () => [s.modal, link.ui.mode, busy.value],
    () => {
      if (lab.running && (s.modal !== 'league' || link.ui.mode || busy.value))
        pause()
    },
  )
  onMounted(() => {
    if (!windows)
      window.onLabPacket = ({ lane, packet }) =>
        seats[lane - 1]?.receive(packet)
  })
  onUnmounted(() => {
    release()
    delete window.onLabPacket
  })
  return {
    lab,
    compare,
    canCompare,
    selection,
    choices,
    score,
    open,
    start,
    pause,
    decide,
    exportSeries,
    stopCompare,
  }
}

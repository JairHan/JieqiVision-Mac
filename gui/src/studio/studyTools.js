import {
  readFen,
  toFen,
  advance,
  parseMove,
  hidden,
  legal,
  notation,
  team,
  keyOf,
  validate,
} from './position.js'
import { documentFor, stateOf, lineOf } from './notation.js'
import { loadValue, saveValue } from './library.js'
import { native } from '../native'
import { computed } from 'vue'

export function useStudyTools({
  s,
  pos,
  variant,
  current,
  evalOf,
  e,
  notify,
  safe,
  getLink,
  quiesce,
  jump,
}) {
  const link = getLink
  s.exercises = loadValue('my-practice', [])
  const cards = computed(() =>
    s.exercises.filter((item) => item.variant === variant.value),
  )
  function saveExercise() {
    const top = evalOf.value?.move
    if (
      !top ||
      !legal(pos.value, ...parseMove(top)) ||
      s.training ||
      s.review ||
      s.editing ||
      s.preview ||
      s.ai !== 'off'
    )
      return notify('请在分析局面中选取一道题')
    const rows =
      e.fen === current.value.fen ? (e.pv.length ? e.pv : e.live) : []
    const p = pos.value
    const id = keyOf(p),
      old = cards.value.find((c) => c.id === id)
    const picks = [
      ...new Set([
        top,
        ...rows.map((row) => row.pv[0]),
        ...(old?.targets || []),
      ]),
    ].filter((m) => legal(p, ...parseMove(m)))
    s.form = {
      id,
      fen: toFen(p),
      targets: [top],
      picks: picks.map((m) => ({ m, label: notation(p, m) })),
      name: old?.name || team(p.turn) + '走 · 第 ' + p.full + ' 回合',
      reason: old?.reason || current.value.comment || '',
      model: e.model,
      variant: p.variant,
    }
    s.modal = 'exercise'
  }
  function persistExercise() {
    const f = s.form
    if (!f.targets?.length || !f.name.trim())
      return notify('请填写题名并选择至少一种解法')
    const same = s.exercises.find((x) => x.id === f.id)
    const item = {
      id: f.id,
      fen: f.fen,
      variant: f.variant,
      name: f.name.trim(),
      reason: f.reason,
      model: f.model,
      version: (same?.version || 0) + 1,
      targets: [...f.targets],
      created: Date.now(),
      due: Date.now(),
      attempts: [],
      streak: 0,
    }
    const updated = [item, ...s.exercises.filter((x) => x.id !== item.id)]
    if (!saveValue('my-practice', updated))
      return notify('空间不足，练习题未保存', true)
    s.exercises = updated
    s.modal = ''
    notify('已收进「练习」')
  }
  function removeExercise(card) {
    if (!window.confirm('移除练习「' + card.name + '」及其尝试记录？')) return
    const next = s.exercises.filter((c) => c.id !== card.id)
    if (saveValue('my-practice', next)) s.exercises = next
    else notify('未能写入题库', true)
  }
  function loadExercise(card) {
    if (link().ui.mode || s.review || s.editing || s.training) return
    const p = readFen(card.fen, card.variant)
    if (validate(p) || !card.targets.every((m) => legal(p, ...parseMove(m))))
      return notify('题目局面或解法无效', true)
    const backup = { doc: s.doc, flipped: s.flipped, own: s.own }
    quiesce()
    s.training = {
      backup,
      card,
      target: card.targets[0],
      answer: card.targets.map((m) => notation(p, m)).join('、'),
      tries: 0,
      hint: false,
      won: false,
    }
    s.doc = documentFor(p, card.name)
    s.flipped = p.turn === 'black'
    s.own = p.turn
    s.tab = 'learn'
  }
  function attempt(m) {
    const tr = s.training,
      c = tr.card
    const win = c.targets.includes(m)
    c.attempts.push({ move: m, date: Date.now(), correct: win, hint: tr.hint })
    c.attempts = c.attempts.slice(-100)
    c.streak = win && tr.tries === 1 && !tr.hint ? c.streak + 1 : 0
    c.due =
      Date.now() + 86400000 * ([0, 1, 3, 7, 14, 30][Math.min(5, c.streak)] || 0)
    if (!saveValue('my-practice', s.exercises))
      notify('本次练习记录未写入', true)
    return win
  }

  // 从历史节点或候选行生成独立盘面数组。实盘仍由跟随器推进，试走不改游标、不产生向外发送的动作。
  function visit(index) {
    if (!link().ui.mode) return jump(index)
    if (!s.doc.nodes[index] || s.editing || s.training) return
    const ids = lineOf(s.doc)
    if (!ids.includes(index)) return
    const frames = ids.map((i) => stateOf(s.doc, i))
    const seq = ids.slice(1).map((i) => s.doc.nodes[i].move || '')
    s.selected = -1
    s.preview = {
      detached: true,
      history: true,
      p: frames[ids.indexOf(index)],
      seq,
      frames,
      index: ids.indexOf(index),
    }
  }
  function previewMoves(pv, index = 1) {
    if (s.editing || s.training || s.review || s.pending || s.ai !== 'off')
      return
    let p = pos.value
    const frames = [p],
      seq = []
    for (const m of pv) {
      const [a, b] = parseMove(m)
      if (!legal(p, a, b) || hidden(p.cells[a]) || hidden(p.cells[b])) break
      seq.push(m)
      p = advance(p, m)
      frames.push(p)
    }
    if (!seq.length) return notify('首着涉及翻子或暗吃，等实际身份确认后再试走')
    const at = Math.min(seq.length, Math.max(0, index))
    s.preview = {
      p: frames[at],
      frames,
      seq,
      index: at,
      detached: !!link().ui.mode,
    }
    s.selected = -1
  }
  function previewStep(offset) {
    const tr = s.preview
    if (!tr) return
    tr.index = Math.min(tr.seq.length, Math.max(0, tr.index + offset))
    tr.p = tr.frames[tr.index]
    s.selected = -1
  }
  function trialMove(m) {
    const v = s.preview
    if (!v || !legal(v.p, ...parseMove(m))) return
    const [a, b] = parseMove(m)
    if (hidden(v.p.cells[a]) || hidden(v.p.cells[b]))
      return notify('试走不推测未知暗子')
    v.frames.splice(v.index + 1)
    v.seq.splice(v.index)
    v.history = false
    v.seq.push(m)
    v.p = advance(v.p, m)
    v.frames.push(v.p)
    v.index++
    s.selected = -1
  }
  async function exportDiagram() {
    return safe(async () => {
      const svg = document.querySelector('.study-board')?.cloneNode(true)
      if (!svg) throw Error('当前没有棋盘')
      svg.setAttribute('width', '1904')
      svg.setAttribute('height', '2104')
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      svg
        .querySelectorAll('text')
        .forEach((t) =>
          t.setAttribute('font-family', 'STKaiti,Kaiti SC,Songti SC,serif'),
        )
      const file = new Blob([new XMLSerializer().serializeToString(svg)], {
        type: 'image/svg+xml;charset=utf-8',
      })
      const src = URL.createObjectURL(file)
      try {
        const image = new Image()
        image.src = src
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = 1904
        canvas.height = 2104
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0, 1904, 2104)
        const saved = await native('save', {
          name: '棋眸-局面图.png',
          text: canvas.toDataURL('image/png'),
          png: true,
        })
        if (saved) notify('已保存当前盘面图片')
      } finally {
        URL.revokeObjectURL(src)
      }
    })
  }
  return {
    cards,
    saveExercise,
    persistExercise,
    loadExercise,
    removeExercise,
    attempt,
    visit,
    previewMoves,
    previewStep,
    trialMove,
    exportDiagram,
  }
}

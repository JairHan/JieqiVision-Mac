import { computed } from 'vue'
import {
  publicRecord,
  metadataOf,
  recordSummary,
  recordText,
  openingPreview,
} from './records.js'
import { readText, readDocument, pgn } from './notation.js'
import {
  loadNotation,
  preflightFiles,
  staticRecord,
  xqfMainline,
} from './fileFormats.js'
import { saveGame } from './library.js'
import { native, windows } from '../native'

export function useArchive({
  s,
  variant,
  link,
  safe,
  notify,
  archive,
  leave,
  newDocument,
  closeDialog,
  libraryRefresh,
}) {
  const stats = computed(() => recordSummary(s.doc))
  const textPreview = computed(() => {
    if (!['import', 'fen'].includes(s.modal) || !s.text.trim()) return null
    try {
      return openingPreview(readText(s.text, variant.value))
    } catch (e) {
      return { error: e.message }
    }
  })
  function details() {
    const f = s.form
    return {
      title: (f.title || '未命名对局').trim().slice(0, 80),
      players: { red: f.red || '红方', black: f.black || '黑方' },
      result: f.result,
      meta: metadataOf(f.meta),
    }
  }
  async function saveMeta() {
    const doc = s.doc,
      at = s.modal
    if (s.form.docId && doc.id !== s.form.docId)
      return notify('已换局，请重新打开保存窗口')
    const meta = details()
    // 现场结果只接受棋盘或对局记录。保存框的下拉选项不参与正在跟随的自动走棋判定。
    if (!link.ui.mode) Object.assign(doc, meta)
    else Object.assign(doc, { ...meta, result: doc.result })
    doc.date = Date.now()
    await archive(doc, true)
    if (s.modal === at && s.doc === doc) closeDialog()
  }
  async function exportGame(type) {
    return safe(async () => {
      if (s.form.docId && s.form.docId !== s.doc.id)
        throw Error('已换局，请重新打开导出窗口')
      const record = { ...s.doc, ...details() }
      const doc = s.form.public ? publicRecord(record) : record
      const text =
        type === 'pgn'
          ? pgn(
              doc,
              doc.variant === 'xiangqi' ? s.form.format || 'ICCS' : 'ICCS',
            )
          : type === 'txt'
            ? recordText(doc)
            : type === 'html'
              ? staticRecord(doc)
              : type === 'xqf'
                ? xqfMainline(doc)
                : JSON.stringify(doc, null, 2)
      const name =
        (doc.title.replace(/[\/:\\]/g, '').trim() || '棋眸') + '.' + type
      const path = await native('save', {
        name,
        text,
        ...(type === 'xqf' ? { binary: true } : {}),
      })
      if (path) notify('棋谱已导出')
    })
  }
  function loadParsed(doc) {
    leave()
    newDocument(doc, false, false)
    s.tab = 'score'
    link.syncReader()
    notify('已载入 ' + (doc.nodes.length - 1) + ' 个棋谱节点')
  }
  async function importText(content = s.text) {
    return safe(async () =>
      loadParsed(
        typeof content === 'string'
          ? readText(content, variant.value)
          : readDocument(content),
      ),
    )
  }
  function legacyAutosave() {
    const saved = localStorage.getItem('autosave')
    if (saved) importText(saved)
    else notify('没有找到经典版自动存档')
  }
  async function loadFile(file) {
    if (!file) return
    const target = s.modal
    return safe(async () => {
      const doc = await loadNotation(file, variant.value)
      if (target !== s.modal) return
      if (windows) return loadParsed(doc)
      s.imported = { doc, summary: openingPreview(doc), file: file.name }
      s.text = ''
    })
  }
  async function prepareBatch(files) {
    if (!files?.length) return
    const job = { done: 0, failed: 0, rows: [], cancel: false, stage: 'read' }
    s.batch = job
    return safe(async () => {
      try {
        job.rows = await preflightFiles(
          Array.from(files),
          variant.value,
          () => job.cancel || s.batch?.cancel || s.modal !== 'library',
        )
        if (s.batch) s.batch.rows = job.rows
      } finally {
        if (s.batch) s.batch.stage = 'preview'
      }
    })
  }
  async function confirmBatch() {
    const job = s.batch
    if (!job || job.stage === 'save') return
    job.cancel = false
    job.stage = 'save'
    for (const row of job.rows) {
      if (job.cancel || s.modal !== 'library') break
      if (row.error || row.saved) continue
      try {
        await saveGame(row.doc)
        row.saved = true
        row.problem = ''
        job.done++
      } catch {
        row.problem = '写入失败，可重试'
      }
    }
    job.stage = 'done'
    await libraryRefresh()
  }
  return {
    saveMeta,
    exportGame,
    importText,
    loadFile,
    legacyAutosave,
    recordStats: stats,
    textPreview,
    loadParsed,
    prepareBatch,
    confirmBatch,
  }
}

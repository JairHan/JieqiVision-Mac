import { readXQF, writeXQF, convertXQFToJieqiNotation } from '../utils/xqf'
import { readDocument, readText, lineOf, stateOf } from './notation.js'
import { pack, hidden, side, names } from './position.js'

// 任何外部文件都先在独立文档解析。调用者确认之后才替换当前棋局或写入本机棋谱库。
export async function loadNotation(file, variant) {
  if (!file || file.size > 6_000_000) throw Error('文件为空或超过 6 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.xqf$/i.test(file.name))
    return variant === 'jieqi'
      ? readDocument(convertXQFToJieqiNotation(bytes))
      : readStandard(bytes)
  let source
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    source = new TextDecoder('gb18030').decode(bytes)
  }
  return readText(source, variant)
}
function readStandard(bytes) {
  const source = readXQF(bytes)
  // 经典解析库给出主线坐标，但局面字段是初始值。逐步应用坐标才能正确还原回吃与重复。
  for (const move of source.moves) delete move.fen
  return readDocument(source)
}
export function xqfMainline(doc) {
  if (doc.variant !== 'xiangqi') throw Error('XQF 导出仅限普通象棋主线')
  const ids = lineOf(doc)
  const data = {
    metadata: {
      event: doc.title,
      site: doc.meta?.site,
      round: doc.meta?.round,
      white: doc.players.red,
      black: doc.players.black,
      result: doc.result,
      initialFen: doc.nodes[0].fen,
      currentFen: doc.nodes[ids.at(-1)].fen,
    },
    moves: ids.slice(1).map((id) => {
      const n = doc.nodes[id]
      if (!n.move || n.pair) throw Error('含校正或缺步，请改用完整 JSON')
      return { type: 'move', data: n.move, fen: n.fen, comment: n.comment }
    }),
  }
  const bytes = writeXQF(data, 10)
  // 仅当本机读回后每一步位置、轮次都一致才交给保存面板，避免把不兼容的起局写成另一盘。
  const check = readStandard(bytes)
  if (
    check.nodes.length !== ids.length ||
    ids.some((id, n) => {
      const a = stateOf(doc, id),
        b = stateOf(check, n)
      return pack(a.cells) !== pack(b.cells) || a.turn !== b.turn
    })
  )
    throw Error('此局面无法无损写回 XQF 主线，请改用 PGN 或 JSON')
  let raw = ''
  for (let i = 0; i < bytes.length; i += 16384)
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(raw)
}
const escapeHtml = (text) =>
  String(text || '').replace(
    /[<>&"']/g,
    (x) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[
        x
      ],
  )
// 图文棋谱不执行任何脚本，也不引用网络资源。按节点的锚点展示所有分支与批注。
export function staticRecord(doc) {
  if (doc.nodes.length > 1600)
    throw Error('图文谱超过 1600 个局面，请拆分或改用 JSON')
  const link = (id, label) =>
    '<a href="#n' + id + '">' + escapeHtml(label) + '</a>'
  const pages = doc.nodes.map((n, i) => {
    const p = stateOf(doc, i)
    const pieces = p.cells
      .map((c, k) =>
        c === '.'
          ? ''
          : '<text fill="' +
            (side(c) === 'red' ? '#b12619' : '#192823') +
            '" x="' +
            ((k % 9) * 60 + 34) +
            '" y="' +
            (Math.floor(k / 9) * 60 + 35) +
            '">' +
            (hidden(c) ? '●' : names[c]) +
            '</text>',
      )
      .join('')
    return (
      '<section id="n' +
      i +
      '"><h2>' +
      i +
      '　' +
      escapeHtml(n.label) +
      ' ' +
      escapeHtml(n.mark) +
      '</h2>' +
      '<svg viewBox="0 0 548 608" role="img" aria-label="棋盘"><use href="#grid"/>' +
      pieces +
      '</svg><p>' +
      escapeHtml(n.comment) +
      '</p><nav>' +
      (i ? link(n.parent, '← 上一步') : '') +
      n.children
        .map((j, k) => link(j, (k ? '变着 ' : '主线 ') + doc.nodes[j].label))
        .join('') +
      '</nav></section>'
    )
  })
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escapeHtml(doc.title) +
    '</title>' +
    '<style>body{max-width:660px;margin:auto;background:#f4f6f4;padding:24px;font:16px system-ui;color:#20332c}section{padding:24px;background:white;margin:24px 0;border-radius:12px;break-inside:avoid}section:target{outline:2px solid #147358}section svg{display:block;margin:auto;width:min(100%,440px);background:#ffe2ae;border-radius:8px}text{font:700 36px STKaiti,serif;text-anchor:middle;dominant-baseline:central;stroke:#ffe7bf;stroke-width:9;paint-order:stroke}p{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#0b6b52;margin-right:18px;line-height:2}</style>' +
    '<svg width="0" height="0"><g id="grid" fill="none" stroke="#a07940" stroke-width="1.6">' +
    Array.from(
      { length: 10 },
      (_, r) => '<path d="M34 ' + (34 + 60 * r) + 'h480"/>',
    ).join('') +
    Array.from(
      { length: 9 },
      (_, r) =>
        '<path d="M' +
        (34 + 60 * r) +
        ' 34v240' +
        (r && r < 8 ? 'm0 60' : 'v60') +
        'v240"/>',
    ).join('') +
    '<path d="M214 34l120 120m0-120l-120 120M214 454l120 120m0-120l-120 120"/></g></svg>' +
    '<h1>' +
    escapeHtml(doc.title) +
    '</h1><p>' +
    escapeHtml(doc.players.red) +
    '　对　' +
    escapeHtml(doc.players.black) +
    '　' +
    escapeHtml(doc.result) +
    '</p>' +
    pages.join('') +
    '</html>'
  )
}
export async function preflightFiles(files, variant, abort = () => false) {
  if (files.length > 300) throw Error('一批最多 300 份文件')
  const results = []
  const known = new Set()
  for (const file of files) {
    if (abort()) break
    try {
      const doc = await loadNotation(file, variant)
      const id = JSON.stringify(
        doc.nodes.map((n) => [n.parent, n.fen, n.move, n.comment]),
      )
      if (known.has(id)) throw Error('本批重复棋谱')
      known.add(id)
      results.push({ name: file.name, doc })
    } catch (err) {
      results.push({ name: file.name, error: err.message || '不能解析' })
    }
  }
  return results
}

// 仅转发应用约定的消息。引擎由原生层白名单选择，界面无需提供可执行文件路径。
const host = window as any
export const windows = !!host.chrome?.webview
const ready = new Promise<void>((resolve) => {
  if (!windows || host.pywebview?.api) resolve()
  else window.addEventListener('pywebviewready', () => resolve(), { once: true })
})
// WebView2 把调用交给不同线程。引擎命令和窗口绑定分别串行，保证换局时先暂停再恢复。
let engineQueue = Promise.resolve()
let bindingQueue = Promise.resolve()
export const native = (op: string, data: any = {}): Promise<any> => {
  if (!windows) return host.webkit.messageHandlers.native.postMessage({ op, ...data })
  const call = () => ready.then(() => host.pywebview.api.request(op, data))
  if (['arm','holdMove','resumeMove','disarm'].includes(op)){
    const result=bindingQueue.then(call)
    bindingQueue=result.catch(()=>{})
    return result
  }
  if (!['start', 'send', 'stop'].includes(op)) return call()
  const result = engineQueue.then(call)
  engineQueue = result.catch(() => {})
  return result
}
host.onPikaExit = () => window.dispatchEvent(new Event('pika-exited'))
const events = new Map<string, Set<any>>()
export async function listen<T>(name: string, fn: (e: { payload: T }) => void) {
  if (!events.has(name)) events.set(name, new Set())
  const set = events.get(name)!
  set.add(fn)
  return () => {
    set.delete(fn)
  }
}
host.onPikaLine = (line: string) => {
  for (const cb of events.get('engine-output') || []) cb({ payload: line })
}
const keyOf = (fen: string) => fen.trim().split(/\s+/).slice(0, 3).join(' ')
const readBook = () =>
  new Map<string, any[]>(JSON.parse(localStorage.getItem('book') || '[]'))
function opening(command: string, args: any) {
  const book = readBook()
  const store = () => {
    localStorage.setItem('book', JSON.stringify([...book]))
    return true
  }
  const add = (fen: string, row: any) => {
    if (!fen || !/^[a-i][0-9][a-i][0-9]$/.test(row.uci_move))
      throw Error('开局库着法格式有误')
    const key = keyOf(fen)
    const items = (book.get(key) || []).filter(
      (m) => m.uci_move !== row.uci_move,
    )
    items.push(row)
    book.set(
      key,
      items.sort((a, b) => b.priority - a.priority),
    )
  }
  switch (command) {
    case 'opening_book_query_moves':
      return book.get(keyOf(args.fen)) || []
    case 'opening_book_add_entry': {
      const { fen, ...row } = args.request
      add(fen, row)
      return store()
    }
    case 'opening_book_delete_entry': {
      const key = keyOf(args.fen)
      const rest = (book.get(key) || []).filter(
        (m) => m.uci_move !== args.uciMove,
      )
      if (rest.length) book.set(key, rest)
      else book.delete(key)
      return store()
    }
    case 'opening_book_get_stats': {
      const moves = [...book.values()].flat()
      const count = moves.filter((m) => m.allowed).length
      return {
        totalPositions: book.size,
        totalMoves: moves.length,
        allowedMoves: count,
        disallowedMoves: moves.length - count,
      }
    }
    case 'opening_book_clear_all':
      book.clear()
      return store()
    case 'opening_book_export_all':
      return JSON.stringify(
        [...book].map(([fen, moves]) => ({ key: fen, fen, moves })),
      )
    case 'opening_book_import_entries': {
      const rows = JSON.parse(args.jsonData)
      for (const row of rows) for (const m of row.moves) add(row.fen, m)
      store()
      return [rows.length, []]
    }
    default:
      throw Error(command)
  }
}
export async function invoke<T = any>(cmd: string, a: any = {}): Promise<T> {
  const run = () => {
    switch (cmd) {
      case 'load_config':
        return localStorage.getItem('config') || ''
      case 'save_config':
        return localStorage.setItem('config', a.content)
      case 'clear_config':
        return localStorage.removeItem('config')
      case 'load_autosave':
        return localStorage.getItem('autosave') || ''
      case 'save_autosave':
        return localStorage.setItem('autosave', a.content)
      case 'spawn_engine':
        return native('start')
      case 'kill_engine':
        return native('stop')
      case 'send_to_engine':
        return native('send', { text: a.command })
      case 'copy_to_clipboard':
        return native('copy', { text: a.text })
      case 'paste_from_clipboard':
        return native('paste')
      case 'open_external_url':
        return native('url', { url: a.url })
      case 'save_chart_image':
      case 'save_game_notation_with_dialog':
      case 'save_game_notation':
        return native('save', {
          text: a.content,
          name: a.filename || a.defaultFilename,
          png: cmd === 'save_chart_image',
        })
      default:
        return opening(cmd, a)
    }
  }
  return (await run()) as T
}

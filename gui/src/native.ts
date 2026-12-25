// 仅转发应用约定的消息。引擎由原生层白名单选择，界面无需提供可执行文件路径。
const host = window as any
export const windows = !!host.chrome?.webview
const ready = new Promise<void>((resolve) => {
  if (!windows || host.pywebview?.api) resolve()
  else window.addEventListener('pywebviewready', () => resolve(), { once: true })
})
// WebView2 dispatches calls on separate threads. Preserve UCI command order.
let engineQueue = Promise.resolve()
export const native = (op: string, data: any = {}): Promise<any> => {
  if (!windows) return host.webkit.messageHandlers.native.postMessage({ op, ...data })
  const call = () => ready.then(() => host.pywebview.api.request(op, data))
  if (!['start', 'send', 'stop'].includes(op)) return call()
  const result = engineQueue.then(call)
  engineQueue = result.catch(() => {})
  return result
}

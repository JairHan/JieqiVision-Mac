// 界面只传枚举标识，原生层独立校验棋种和包内路径。能力由各引擎的实际协议决定。
export const models = {
  xiangqi: [
    {
      id: 'pika-next',
      name: '皮卡鱼 · 最新主线',
      short: '皮卡鱼主线',
      detail: '2026-12-24 · 74587598 · 11 月 14 日 NNUE · PGO 优化',
      multi: true,
    },
    {
      id: 'pika',
      name: '皮卡鱼 · 正式版',
      short: '皮卡鱼正式版',
      detail: '2026-09-06 · 官方发布版源码与配套 NNUE',
      multi: true,
    },
    {
      id: 'fairy',
      name: 'Fairy-Stockfish',
      short: 'Fairy-Stockfish',
      detail: '象棋模式 · 专用 NNUE c07e94a5c7cb',
      multi: true,
    },
    {
      id: 'eleeye',
      name: '象眼 · ElephantEye',
      short: '象眼',
      detail: '3.31 · UCCI · 经典评估 · 单线程单路',
      multi: false,
    },
  ],
  jieqi: [
    {
      id: 'jieqi',
      name: '皮卡鱼 · 揭棋',
      short: '皮卡鱼揭棋',
      detail: '官方 jieqi_old 分支 23b9466c · 经典评估',
      multi: true,
    },
    {
      id: 'abj',
      name: 'AB JChess 2.1',
      short: 'AB JChess',
      detail: '2026-12-15 · 大网 HNN 768 · 单路',
      multi: false,
    },
    {
      id: 'jqe',
      name: 'JQE · it014',
      short: 'JQE',
      detail: '自对弈网络 it014 · 量化评估 · 单路',
      multi: false,
    },
  ],
}
export function modelKey(variant) {
  return variant === 'xiangqi' ? 'xiangqiModel' : 'jieqiModel'
}
export function selectedModel(variant, prefs) {
  const list = models[variant] || models.jieqi
  return list.find((m) => m.id === prefs[modelKey(variant)]) || list[0]
}

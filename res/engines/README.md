# 下棋引擎与评估文件

本版为 Apple Silicon 编译 7 个独立引擎程序。下表记录实际构建依据。上游部分 README 对应较早的发布包，版本以所列源码和引擎自身标识为准。界面和识别模型不随下棋引擎切换。

| 棋种 | 选项与源码 | 评估与接入方式 | 许可或声明 |
| --- | --- | --- | --- |
| 象棋 | [Pikafish 主线 74587598](https://github.com/official-pikafish/Pikafish/tree/745875989f50623d11feb921240cc3b584350255) | 2026-12-24 快照，Apple Silicon PGO 构建，使用 [master-net](https://github.com/official-pikafish/Networks/releases/tag/master-net) 的 2026-11-14 网络。与正式版单独存放 | [GPLv3](pika-next/Copying.txt) 及 [NNUE 条款](../standard/NNUE-License.md) |
| 象棋 | [Pikafish 2026-09-06 正式版](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06) | 使用同一正式发布包内的 NNUE | [GPLv3](../standard/Copying.txt) 及 [NNUE 条款](../standard/NNUE-License.md) |
| 象棋 | [Fairy-Stockfish 47794413](https://github.com/fairy-stockfish/Fairy-Stockfish/tree/4779441312a5ddfbee5e340ce46a6b95d23cd421) | 启用 xiangqi 大棋盘，启动时加载 [象棋 NNUE c07e94a5c7cb](https://github.com/fairy-stockfish/Fairy-Stockfish-NNUE/tree/10c8772b966745a727a17a56f6647914137643a3)。转换两种纵坐标 | [GPLv3](fairy/Copying.txt)，象棋权重见 [CC0 说明](../standard/NNUE-License.md) |
| 象棋 | [象眼 3.31](https://github.com/xqbase/eleeye/tree/61c2f8b45c1acf8ec99326746ca0f8ab9bc8305f) | 经典评估，UCCI 单线程，单路。对接毫秒计时、禁着和分数 | [LGPL 2.1](eleeye/LICENSE) |
| 揭棋 | [PikaJieQi 23b9466c](https://github.com/official-pikafish/Pikafish/tree/23b9466c981f0f3a1133f92de1a6f86406c4eccc) | 官方 jieqi_old 分支及本地 [UCI 适配](../source/JieqiBox.patch)，经典评估 | [GPLv3](../source/Copying.txt) |
| 揭棋 | [AB JChess 2.1](https://github.com/lxsgx23/AB-JChess/tree/a231caae033a26ebc4a493f3a6e604bc105761f0) | 使用 [2026-12-15 发布包](https://github.com/lxsgx23/AB-JChess/releases/tag/AB-JChess-20261215) 的 HNN 768 大网。用自带工具无损展开并核验，单路 | [GPLv3](abj/LICENSE)、[第三方声明](abj/THIRD_PARTY_NOTICES.md)。引擎声明免费使用、不得转售 |
| 揭棋 | [JQE it014](https://github.com/devinokeefe/jieqi/tree/331a6e612a038c4a04cf980f7b9482910fd50078) | 自对弈量化网络 it014，五段 FEN，单路 | [MIT](jqe/LICENSE) 及 [第三方说明](jqe/THIRD_PARTY.md) |

## 构建与兼容

- 在完整源码根目录运行 `bash prepare.sh`。引擎必要源码、许可和适配代码随源码包提供。网络文件由脚本下载并逐项校验 SHA-256。缺失或校验错误时终止构建。若主线网络的滚动发布地址已更新，可从本版本安装包中将 `Contents/Resources/Latest/pikafish.nnue` 复制为 `vendor/master.nnue`，保留原校验值。
- 两个主线象棋版本需要分别配套的权重，不能交换。Fairy 的 `nnue=no` 禁止嵌入默认国际象棋网络，界面用 `EvalFile` 加载象棋专用文件。AB JChess 使用上游的可移植指令实现。JQE 对 x86 专用头文件和系统宏重名作了 Apple Silicon 兼容处理。
- 仅使用本机程序包中白名单列出的引擎和评估文件。换引擎会撤销旧着法和走棋授权。上游网络及引擎的使用条件分别适用。请仅在规则允许的环境进行本地练习和分析，未经授权不得商用或转售。

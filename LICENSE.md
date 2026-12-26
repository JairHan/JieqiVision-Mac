# 棋眸 QiMou 许可说明

本仓库是 [dxeledx/QiMou](https://github.com/dxeledx/QiMou) 的 Windows 维护分支。各组件适用各自的许可。本文件用于查找原文，不授予整套应用统一的使用或再分发许可。

| 组件 | 许可与原文 |
| --- | --- |
| JieqiBox 界面基础代码 | [MIT 许可证及版权声明](gui/LICENSE) |
| 明棋与揭棋识别模型 | [明棋模型来源](res/Recognition-upstream.md)与 [MIT 声明](res/Recognition-MIT.txt)，[揭棋模型许可](res/models-license.txt) |
| Pikafish、PikaJieQi、Fairy-Stockfish、AB JChess | 各引擎的 GPLv3 文本、源码与第三方声明见[引擎清单](res/engines/README.md) |
| 象眼、JQE | [象眼 LGPL 2.1](res/engines/eleeye/LICENSE) 与 [JQE MIT](res/engines/jqe/LICENSE)，另见 [JQE 第三方说明](res/engines/jqe/THIRD_PARTY.md) |
| 评估网络 | [Pikafish NNUE 条款](res/standard/NNUE-License.md)禁止未经许可的商业使用。其他权重逐项参见[引擎清单](res/engines/README.md)。 |

上游项目未提供覆盖全部源码的统一许可证。对于没有明确许可的文件（包括本分支未单独授权的修改），请先联系相应权利人确认授权范围。请保留各组件的版权与许可声明，分发前核对对应版本的源码、模型及依赖条款。

# 参与棋眸 Windows 版开发

这个分支维护 [JairHan/JieqiVision-Mac](https://github.com/JairHan/JieqiVision-Mac) 的 Windows 构建、窗口识别和分析界面。反馈问题可以[给维护者发邮件](mailto:hanjair9@gmail.com?subject=QiMou%20Windows)。仅涉及 macOS 的问题可以先查阅[上游项目](https://github.com/dxeledx/QiMou)。

## 反馈一个可复现的问题

请写明发行版本或提交号、Windows 版本、安装版或便携版，以及操作步骤、预期结果和实际结果。

- **棋盘识别**　注明游戏、棋种、执子方、显示缩放比例和窗口大小。遇到快速回吃漏记，请尽量提供走子前后的连续画面，保留棋盘下方的吃子栏，并标明漏掉了哪一步。
- **引擎分析**　附上可复现的 FEN、引擎名称、搜索模式、深度和时间上限。
- **构建失败**　截取 `vendor/logs` 中首次报错附近的日志即可。

发出前请遮住昵称、头像、聊天内容和私人路径。请勿提交完整用户目录、对局数据库、凭据或未经允许的截图。

## 在本地验证

在仓库根目录打开 PowerShell，按 [Windows 构建指南](README.md#windows-构建)准备环境后运行以下命令。

```powershell
.\build-windows.cmd -SourceOnly
.\start-windows.cmd
```

第一条命令会构建源码版并运行自动化测试。只改前端时，安装好依赖后可在 `gui` 目录执行 `npm test` 和 `npm run build`。涉及安装或打包时，请运行完整的 `.\build-windows.cmd`，分别验证安装版和便携版。

## 提交改动

1. 从本仓库的 `main` 创建分支，每次集中解决一个问题。修复识别错误时，优先用脱敏的局面或模拟帧添加回归测试。
2. 执行 `git diff --check`，检查提交中没有构建产物、个人配置或未经授权的模型。新依赖请注明来源和[许可](LICENSE.md)。
3. 创建 Pull Request 时确认目标为 **JairHan/JieqiVision-Mac 的 main**。描述改动前后的行为、测试环境和未验证的平台，界面改动可附脱敏截图。

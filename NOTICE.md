# NOTICE

**三张旧牌** · WhaleLife 游戏平台子插件

Copyright (c) 2026 iinukami and contributors.

## 来源

本项目是 [WhaleLife](https://github.com/iinukami/whalelife) 的独立子插件，依据其公开插件契约开发：

- 原项目：WhaleLife（本地 AI 伙伴框架）
- 源码仓库：<https://github.com/iinukami/whalelife>
- 主要依据文档：`architecture/PLUGINS.md`、`architecture/MEMORY.md`，
  以及游戏平台插件（`games`）的 `CONTRACT.md`

本插件**不包含** WhaleLife 主干或游戏平台（`games`）的源码，也**不修改**它们。
接入方式仅为公开服务：`ctx.get('games').registerGame(info, adapter, ctx.signal)` 与 `ctx.web`。

本仓库中除 `LICENSE`、`LICENSE-ADDITIONAL` 两份协议文本沿用原项目外，
其余代码、规则设计、界面与测试均为本插件原创。

## 许可

代码采用 **AGPL-3.0-only**，并适用 `LICENSE-ADDITIONAL` 中依据 AGPL 第 7(b)、7(c) 条
声明的附加条款（保留合理署名、如实说明来源）。

## 不包含的内容

本仓库**不包含**任何用户数据：

- 对局存档由游戏平台写在宿主的 `plugins/games/data/` 下，不在本仓库；
- 战绩与棋力进度写在运行时的 `data/progress.json`，已在 `.gitignore` 中排除；
- 不含任何账号、密钥、Cookie 或本机配置。

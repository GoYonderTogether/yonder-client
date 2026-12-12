# Yonder 客户端工作约定

公开 GPL-3.0 客户端仓（Web / 四端壳 / 微信小程序）；多仓边界、安全红线、主分支并行纪律与开发态免登录/零 Keychain/默认 `zh-CN` 规范见顶层 [`../AGENTS.md`](../AGENTS.md)。

> **自动化门禁（代码为准）**：依赖方向、入口导入、文件行数、Tailwind 源、UI 裸值与公开仓边界均由 `npm run check`（`tools/check-*.mjs` + Biome + `tsc` + Vitest）强制执行，提交前必须通过。

## 开工前按需读

| 改动领域                     | 文档                                                                   |
| ---------------------------- | ---------------------------------------------------------------------- |
| 界面、tokens、组件、页面骨架 | `docs/design-system.md`                                                |
| 设置页与表单                 | `docs/settings-forms.md`                                               |
| 页面、路由、缓存、分层       | `docs/architecture.md`                                                 |
| 发版、预览、Web 部署         | `docs/operations/release.md` / `internal-preview.md` / `web-deploy.md` |

## 不可自动化的界面与缓存判断

- **交互与克制**：交互对标 QQ/微信、移动端对标 iOS（跟手、层级清、有震动反馈）；不放不可交互解释文字、示例数据或假模型；失败给白话原因（错误码与堆栈不进气泡）。
- **Bot 卡片**：只有提问和确认两种，不加摘要、徽标或额外文案。
- **页面克制与三层结构**：主 Bot 用聊天/工具能更快办成时不新增页面/表单/设置；纵向只有顶栏、内容、底部三层（顶栏下不叠分段/工具条，输入框上不浮按钮行；横向 `Segmented` 一律胶囊紧凑形）。
- **文案与图标**：所有可见文案具备 `zh-CN` 与 `en`；通用图标用 `lucide-react`，第三方品牌（微信/飞书/QQ 等）用官方正版图标；按桌面、桌面窄屏、手机逐屏核对。
- **缓存复用**：静态资源、媒体、聊天历史与时间线复用 `docs/architecture.md#数据和缓存` 的缓存与查询键，验证命中时无重复下载或签名请求；不操作用户屏幕，用单测/浏览器自动化/adb/隔离原生测试验证（原生更新可跑 `python3 scripts/desktop-updater-test/run.py`）。

## 发版与预览纪律

- 测试渠道：`gh workflow run release.yml -R GoYonderTogether/yonder-client --ref main -f ref=main`；正式晋升：`promote-stable.yml -f tag=<候选标签>`（核对完整 CI、已验收签名包与 Web 快照）。
- 预览按完整 SHA 构建并标注实际 SHA（不冒充最新 main）；未正式签名/公证/验证更新链路的包不得标为可自动更新或写入正式更新源/TestFlight/生产 Web。

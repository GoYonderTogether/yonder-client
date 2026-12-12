# Yonder 客户端架构

本文件是公开客户端仓库 `yonder-client` 的高层架构地图与强不变量；细粒度页面按钮、像素与表单细节以 [`design-system.md`](design-system.md)、[`settings-forms.md`](settings-forms.md)、[`contracts/`](contracts/) 与源码为准，不在此堆砌流水账。

## 仓库定位与跨仓边界

| 仓库                                    | 定位与边界                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| `yonder-client`（本仓，公开 / GPL-3.0） | Web/PWA、macOS/Windows/iOS/Android 壳、微信小程序、协议类型、API 客户端、全部界面   |
| `yonder`（私有）                        | 云端 API、账号、聊天、额度、模型适配与计费、记忆/事件/连接器/渠道服务、数据库、部署 |
| `yonder-admin`（私有）                  | 内部运营后台，通过源码别名直接引用本仓 5 个共享包                                   |

- **公开仓安全红线**：严禁写入生产密钥、数据库地址、模型价目表、供应商地址或类别。
- **API 端点约定**：新桌面与移动构建默认连接 `https://yonderbot.net`；Web 维持同源 API（自建仅在构建时通过 `VITE_API_BASE` 指定）；旧客户端与微信小程序仍兼容 `https://yonder.zethai.cn`。
- **跨仓契约同步**：`packages/protocol` 与 `packages/api-client` 以本仓已提交 `HEAD` 为权威源，改动提交后须在 `yonder/` 运行 `npm run sync:shared`；`yonder-admin` 直接别名引用 `@yonder/protocol`、`@yonder/ui-tokens`、`@yonder/ui-components`、`@yonder/chat-model`、`@yonder/chat-presentation`，改动这 5 个包后须在 `yonder-admin/` 同步跑通 `npm run check`。

## 分层依赖图与包地图

```text
apps/web                          装配：providers、路由、页面、输入区、预览、本机能力桥与 Web 业务域（src/features/*）
  packages/ui/features/legal      法务协议静态文本（Web 与小程序共用）
  packages/ui/data                TanStack Query、/v1/realtime、本地存储、媒体与偏好缓存
  packages/ui/shell               三层导航（tab/detail/overlay）、布局模式、返回手势
  packages/ui/components          纯净原子组件（含 AmbientField 着色器 vendor，跳过长度/格式检查）
  packages/ui/tokens              设计变量（packages/ui/i18n 与之并列，提供 zh-CN / en 字典）
  packages/ui/auth-presentation   登录表现层（Web 与小程序共用）
  packages/ui/chat-presentation   聊天/附件/输入区表现与正文解析（Web 与小程序共用）
  packages/ui/chat-model          无 React/CSS 的消息合并与分组纯规则

packages/api-client ──▶ packages/protocol（零外部与零工作区依赖）
```

- **单向依赖**：上层只能依赖下层，跨端/跨仓共享包留在 `packages/`，仅 Web 使用的业务域收敛在 `apps/web/src/features/`；允许矩阵以 `tools/check-dependency-direction.mjs` 的 `LAYERS` 表为准，新增包须先登记。
- **入口约束**：跨包导入必须走根入口或 `package.json` `exports` 公开子入口（`tools/check-entry-imports.mjs`）。
- **设计系统约束**：用户可见文案同时提供 `zh-CN` 与 `en`，颜色/尺寸/圆角只用 tokens，通用图标用 `lucide-react`（第三方品牌使用官方图标）；受 `tools/check-ui-raw-values.mjs` 与 `tools/check-tailwind-sources.mjs` 校验。

## 六端应用壳一览表

| 宿主 / 模块     | 路径                       | 职责与原生边界                                                                                                                                                                                                                      |
| --------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web / PWA       | `apps/web`                 | 唯一页面、路由（`src/pages/`）、外框/输入区（`src/app/`）、文件预览（`src/preview/`）、能力桥（`src/lib/`）与更新逻辑（`src/updates/`）；同源构建 + `site.webmanifest`（启动页 `/ai`），生产 `push-sw.js` 处理 Web 推送与断网重试页 |
| macOS / Windows | `apps/desktop`             | Tauri 2 壳，打包同一份 `apps/web` 产物；`src-tauri/` 提供系统钥匙串、4 项桌面连接器、联系人独立窗口、更新入口与重启确认                                                                                                             |
| iOS / Android   | `apps/desktop`             | 同源 `apps/web` 产物经 `tauri.ios.conf.json` / `tauri.android.conf.json` 打包；适配原生键盘/安全区/触感/PhotoKit 相册（iOS）、系统返回事件 `back-button` 与应用内更新（Android）                                                    |
| 微信小程序      | `apps/miniprogram`         | 独立 Taro 壳与独立依赖/lockfile（不在 npm workspaces）；复用 `auth-presentation`、`chat-presentation` 与 `chat-model`，由宿主适配键盘、滚动、文件与预览                                                                             |
| 录音笔记插件    | `plugins/meeting-recorder` | Tauri 原生插件（桌面 Rust、iOS、Android），4 秒分段 WAV 与异常恢复；桌面原生持久上传队列独立于 WebView，界面位于 `apps/web/src/features/meetings`                                                                                   |

- **桌面托盘**：macOS / Windows 固定尺寸独立 Webview，不启动主窗口数据层或会话；仅接收本地刷新信号后经按窗口标签授权的原生命令读取快照，按已认证本地会话与 Bot ID 精确匹配，不猜测当前对话或保留跨账号/断线旧任务。
- **桌面 Bot MCP**：Tauri 监听固定回环 `127.0.0.1:45973` 提供 Streamable HTTP，在「通用」设置开启后签发凭据；已验证调用经 Tauri Channel 进入主窗口，复用其 API 客户端、权限与计费，目标以 canonical Bot ID 为准。契约见 [contracts/desktop-bot-mcp.md](contracts/desktop-bot-mcp.md)。

## 核心界面与数据不变量

### 界面与导航骨架

- **五页 IA**：`AI`（`/ai`）、`记忆`（`/memory`）、`灵感`（`/ideas`）、`任务`（`/tasks`）、`人`（`/people`），注册在 `packages/ui/shell/src/navigation/routes.ts`。桌面竖栏为账号头像 + 五页；手机底栏只放 `AI / 记忆 / 灵感 / 人` 四标签，`任务` 从左侧抽屉（`packages/ui/shell/src/layout/phone-sidebar.tsx`）进入。分组设置统一为 `/me/:section`（宽窗居中弹窗，窄窗与手机整页推进）。
- **纵向三层与模态三层**：页面纵向只有顶栏、内容区、底部（输入区与标签栏）三层；导航层级划分为 `tab` / `detail` / `overlay`，`layout-mode.ts` 按 `wide` / `medium` / `compact` / `mobile` 决定并排或覆盖呈现，横向返回手势与 Android 系统返回统一按图层栈逐层关闭。
- **公开路由**：`/`、`/download`、`/sign-in`、`/terms`、`/privacy`、`/pricing`、`/i/:code`、`/@ID`。

### 数据和缓存

- **唯一数据出口**：所有页面和 feature 只经 `packages/ui/data` 的 hooks 读写服务端状态，禁止直接调用 `@yonder/api-client`。
- **本地优先媒体缓存**：静态构建资源与公开图走版本化 URL + HTTP 缓存；聊天、时间线、记忆、会议的私有图片、文件与分段音频使用同一契约（缓存键由账号、资源标识、内容版本与规格决定，列表只拉可见缩略图、点开才取原图），冷读经业务 API 鉴权签名后由媒体域直达，命中时签名与下载请求均为零；切换账号清理私有快照与媒体。
- **本地快照与草稿**：历史聊天与时间线先渲染账号本地快照，再按版本/游标合并与增量补分页；查询缓存受 `CACHE_VERSION` 控制整体失效；草稿、未发送附件与发件箱存于 IndexedDB（`chat-cache`），发送先入本地对话再按会话顺序投递。
- **实时通道**：服务端推送统一走 `/v1/realtime` WebSocket，事件名与载荷定义在 `packages/protocol/src/realtime`。
- **真实错误不伪造**：页面不放示例用户、假模型、假通知或硬编码价格（`/pricing` 只读公开接口显示名）；失败只向用户展示白话原因与恢复入口，技术细节与堆栈不进聊天气泡。

## 验证与门禁规则

- **全量检查**：合入前必须通过 `npm run check`（Biome、`tsc -b`、`vitest`、发布脚本测试、`check-entry-imports.mjs`、`check-dependency-direction.mjs`、`check-file-length.mjs`、`check-dead-code.mjs`、`check-tailwind-sources.mjs`、`check-ui-raw-values.mjs` 与 `check:miniprogram`）。
- **文件长度门禁**：`tools/check-file-length.mjs` 对手写生产源码执行 **800 行警告、1200 行失败**（鼓励高内聚深模块）；自动豁免测试文件与 fixture/mock（`*.test.ts`、`*.test.tsx`、`*.test.mjs`、`*.spec.ts`、`*_test.rs`、`*_tests.rs`、`*.fixtures.*`、`*.mock.ts`）、已暂停归档 `apps/miniprogram/` 与 i18n 字典（`packages/ui/i18n/src/locales/**`），并跳过构建产物、生成工程与 `vendor/`。
- **流程验证**：跨端与原生流程补 Playwright（`e2e/`）或隔离原生测试（`scripts/native-*-test/`、`scripts/desktop-updater-test/`），不操作用户屏幕做点击验证。

## 文档地图

| 位置                                          | 权威内容                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `docs/architecture.md`                        | 本文件：高层架构地图、跨仓边界、壳清单与数据/验证不变量                               |
| [`docs/design-system.md`](design-system.md)   | 设计 tokens、原子组件目录、页面骨架与细粒度界面规范                                   |
| [`docs/settings-forms.md`](settings-forms.md) | 设置页与表单交互约定                                                                  |
| [`docs/contracts/`](contracts/)               | 长期行为契约（`desktop-bot-mcp.md`、`miniprogram.md`、`skills.md`、`voice-input.md`） |
| [`docs/specs/connectors/`](specs/connectors/) | 4 项桌面连接器权威规格（`local-files.md`、`terminal.md`、`browser.md`、`desktop.md`） |
| [`docs/operations/`](operations/)             | 发版、内部预览、Web 部署与缓存发布手册                                                |
| [`docs/third-party/`](third-party/)           | 第三方素材与开源许可登记                                                              |

> 一次性评审与验收报告不进入公开仓库，统一存放于工作区外的 `~/Documents/yonder/reviews/`。

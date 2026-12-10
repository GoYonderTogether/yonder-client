# Yonder 客户端工作约定

公开客户端仓库：Web、macOS、Windows、Android、iOS，以及微信小程序。
云端业务、数据库、模型密钥和生产环境配置在私有服务端仓库 `~/Documents/yonder/yonder`，不要移入本仓库。

本文件只放工程与协作硬纪律；`docs/architecture.md` 只维护高层次架构地图与不变量（细粒度 UI/交互规则以 `docs/design-system.md`、`docs/settings-forms.md`、`docs/contracts/` 和代码为准），不再把一次性细枝末节持续追加到这两个文件。

## 开工前读

| 要做什么                     | 先读                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| 界面、tokens、组件、页面骨架 | `docs/design-system.md`                                                                              |
| 设置页和表单                 | `docs/settings-forms.md`                                                                             |
| 页面、路由、缓存、分层       | `docs/architecture.md`                                                                               |
| 发版、预览、Web 部署         | `docs/operations/release.md`、`docs/operations/internal-preview.md`、`docs/operations/web-deploy.md` |

## 界面硬规则

- 交互照 QQ、微信，移动端照 iOS：跟手、层级清楚、有震动反馈。
- 能不显示就不显示；页面不放不能交互的解释性文字，不放示例用户、示例消息、假模型或假数据。
- 卡片只有提问和确认两种，不加摘要、徽标或额外文案。
- 失败给白话原因，技术细节、错误码和堆栈不进气泡。
- 每个页面都要有目的：已有功能已能满足需求，且主 Bot 用工具调用或聊天交互能更简单快捷地办成时，不新增页面、表单或设置；用户需要阅读、浏览或掌握全局的内容（如记忆、任务、灵感）可以有页面。
- 页面纵向只有顶栏、内容、底部（输入框与标签栏）三层：顶栏下不叠分段行、子标签行或工具条，输入框上方不浮按钮行；多出的交互收进顶栏（分段可替代标题居中）或放进内容与已有菜单。横向选择器（`Segmented`）一律胶囊形、紧凑高度。
- 每个用户可见文案都有 `zh-CN` 与 `en`，颜色、尺寸、圆角只用 tokens，通用图标使用 `lucide-react`；出现第三方品牌（微信、飞书、QQ 等）时必须用官方正版图标，不用通用图标代替，也不手绘。
- 按桌面、桌面窄屏、手机逐屏核对。

## 代码规则

- 当前唯一主线是 `main`；新任务从最新 `main` 切出，不从旧 worktree 或 `~/Archive` 复制实现。
- 前端交互、页面细节、下载、更新和四端壳都在这里改。
- 遵守 `docs/architecture.md`；分层、入口导入和文件长度检查必须通过（`tools/check-file-length.mjs`：生产源码 400 行警告 / 550 行失败，豁免 `*.test.ts`、`*.test.tsx`、`*.test.mjs`、`*.spec.ts` 与 `packages/ui/i18n/src/locales/**`）。一次性评审和验收报告不放进 `docs/`，放在仓库外 `~/Documents/yonder/reviews/`。
- 涉及 `packages/protocol`、`packages/api-client` 或共享 UI 包（`tokens`、`components`、`chat-model`、`chat-presentation` 等）变更时，提交后需同步私有服务端 `yonder`（在 `~/Documents/yonder/yonder` 运行 `npm run sync:shared`）并通知/核对直接引用这些包的 `yonder-admin`。
- 新增或修改组件、样式、页面和模块时，静态资源、图片、文件、音频、聊天历史与时间线统一遵守 [数据和缓存](docs/architecture.md#数据和缓存)。新入口复用既有媒体缓存、查询键和实时更新，验证命中时没有媒体下载或签名请求。
- 不操作用户屏幕做验证；用单元测试、浏览器自动化、adb、隔离原生测试和 GitHub Actions。
- 发版前读取最新 `origin/main` 并快进同步；完成改动跑 `npm run check`，原生更新功能可运行 `python3 scripts/desktop-updater-test/run.py`。

## 多 Agent 并行开发（硬纪律）

- **默认一律直接在 `main` 主干并行开发，禁止擅自建 worktree 或切分支**：用户会同时并行管理十几个到二十个对话窗口；除非用户明确授权，严禁擅自切新分支或建 worktree，防止仅过 1–2 小时就被并发推进的主干甩开导致代码遗失或无法合并。
- **自适应并行、互不干扰**：工作区如存在其他并发 Agent 的未提交改动，不得受其阻塞或擅自回退/覆盖对方文件；聚焦自身任务边界，提交时只暂存自己改动的文件，验证通过后 `git pull --rebase origin main` 并立刻快进推送回 `main`。
- **开发 / 调试 / 测试模式免登录、零钥匙串弹窗与默认中文规范**：所有开发模式、调试预览与测试包统一复用 `apps/web/src/dev/` 下的免登录开发工具组件自动进入测试账号，桌面调试构建（`debug_assertions` / `LOCAL_DEBUG_PROFILE` / `DEV`）禁止访问系统钥匙串以免触发 Apple/系统授权弹窗，且默认界面与开发者面板一律采用简体中文（`zh-CN`）；正式生产包通过构建开关严格剥离，严禁向公开仓写入任何真实生产密钥/凭据。

## 发版与测试（2026-11-28 起）

- 日常发布使用 `gh workflow run release.yml -R GoYonderTogether/yonder-client --ref main -f ref=main`。它只推进测试渠道，完整 CI 可以异步反馈。
- 正式发布使用 `gh workflow run promote-stable.yml -R GoYonderTogether/yonder-client --ref main -f tag=<候选标签>`，核对该标签的完整 CI 和已验收的签名包以及 Web 快照。正式下载、更新清单与正式 Web 由该流程推进。见 [发布手册](docs/operations/release.md)。
- 发布负责人核对各端实际版本。iOS 等 TestFlight 对目标测试组显示可安装，再通知用户。iOS 和微信小程序正式分发按各平台流程确认。

## 预览与正式发版

- 预览按完整提交 SHA 构建并验证，保留上一个完整可验收版本。可把等待中的候选替换为较新提交；不要因每次推送而反复中断正在打包的预览。预览必须标注实际 SHA，不冒充最新 main。
- 预览下载、保留期限和签名边界见 [预览流程](docs/operations/internal-preview.md)。只有完整 CI 成功且该次产物仍存在才可验收。未正式签名、公证或验证更新链路的包，不能标为可自动更新；预览不写正式更新源、下载入口、TestFlight 或生产 Web。
- 正式发布使用已经验收的主线候选及其对应的签名产物。跨端协议变更必须用相配的前后端提交联调，并确认仍受支持的旧客户端可用。

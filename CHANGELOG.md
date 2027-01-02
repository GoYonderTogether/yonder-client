# Changelog

## [Unreleased]

### Added

- people：打通聊天、录音、连接器记录与人物档案页全链路人名联动

## [0.3.27010203] - 2027-01-02

### Fixed

- chat：身份核验或存储挂起后解除阻塞并按原标识续发图片

## [0.3.27010202] - 2027-01-02

### Fixed

- mobile：为跨端网页媒体代理声明 hyper-util 直接依赖

## [0.3.27010201] - 2027-01-02

### Added

- headless：明确授权后注册本机读取并按命令回传原件，撤权与断线终止传输
- connectors：设备端核对私有来源授权并透传来源角色
- connectors：允许设备回传自建来源已授权的记录范围
- protocol：标注桌面结果摘录前的原始长度
- records：将稳定来源范围绑定到授权并核对原始消息版本
- protocol：允许任务浏览器校验原配置未切换
- protocol：协商设备端模型流空闲期限并标注传输故障
- chat：分开读取主人私有人物引用与原消息
- meetings：定义发言纠正和分角色的只读会议名单
- connectors：将来源人物角色和标识范围纳入私有记录授权
- people：定义个人目录、受限联系方式和来源更正契约
- chat：手机主聊扣点后在设置齿轮旁短暂显示总可用点数
- quota：在我的额度区分每日赠送余额和今日实际用量
- native：桌面及移动应用改名小未，保持原有安装标识与升级地址
- client：小程序和命令行客户端使用小未名称
- client：将各端共用界面、安装入口和分享卡的应用名统一为小未
- chat：give one light haptic for incoming messages in the active mobile chat

### Changed

- people：移除仅供新界面使用的消息标注和原件版本类型
- chat：移除顶部进行中事项弹窗并复用头像状态入口
- records：将记录页分为重点和全部记录并统一标记文案
- navigation：统一四页分工、跟进状态和联系人分段
- records：统一常看卡片和引用操作并保留回看路径
- chat：录音整理稿、进度与交付物复用聊天正文和长文展开
- chat：use the assistant portrait and lighter shared icons for citations
- chat：助理动态按状态分组，事项统一在聊天中阅读和回复
- client：移除消息渠道与用户侧技能管理、阅读和聊天入口

### Fixed

- headless：文件分页与检索遵守版本约定，删除核对原件且恢复不覆盖
- headless：编辑前复核原件版本并以同目录临时文件替换，避免中断截断正文
- items：已授权订阅复用设备通道，分清本机文字与云端事项
- desktop：协商后按读取进度维持原生模型流并精简长正文回显
- headless：读取与原件回传共用有界文件快照，拒绝替换和特殊文件
- desktop：保留本机中断半稿和继续所需历史，切换订阅账号前确认
- browser：恢复时复核浏览器配置和登录模式，区分启动断连
- desktop：协商模型流期限，顺序发送完整事件与唯一终态
- headless：按进度维护模型流并定时排空有界分片
- items：交接本机回答时说明省略范围并遵守旧记录的分享选择
- headless：独占新建文件，避免并发覆盖已有草稿
- shell：让记录按钮独立悬浮并按页面分段恢复滚动位置
- chat：分开保存主聊天与每个事项的侧栏和草稿
- chat：distinguish connector citations by source and original excerpt
- media：导出文件使用小未前缀并继续接受原有文件名
- chat：clarify Bot Markdown headings and fit short tables on phones
- apple：distinguish assistant recipients and align permission text
- ui：name personal assistants consistently in settings, chats and profiles
- protocol：align assistant settings labels with the app
- chat：follow new messages until interrupted and jump to unread messages without losing position
- chat：preserve a collapsed reply across immediate reopen
- chat：keep streamed Bot replies open and remember reading choices
- client：recover browser navigate disconnects & extract SPA page metadata
- client：isolate per-file/ignore read errors in mixed-dir grep
- client：unify web_read proxy/fake-ip & browser reconnect (1231 P0)

## [0.3.26123102] - 2026-12-31

## [0.3.26123101] - 2026-12-31

## [0.3.26123006] - 2026-12-30

## [0.3.26123005] - 2026-12-30

### Fixed

- windows：release the managed browser helper before installing desktop updates
- windows：move a locked BrowserSkill executable aside before NSIS replacement
- android：declare both permissions required for WebView microphone capture

## [0.3.26123004] - 2026-12-30

### Fixed

- recording：distinguish interrupted and unconfirmed remote capture and acknowledge pending sync
- recording：stop capture on remote request and drain the final local audio before sealing
- composer：show mobile Send alongside keyboard submission

### Changed

- composer：separate state machine, DOM/IME adapter, and presentation view

## [0.3.26123003] - 2026-12-30

### Fixed

- composer：scope post-send IME guard and harden iOS accessory removal
- ci：restore unit and e2e tests after connector and animation updates
- web：support older Chromium/Edge browsers on public site and web bundles

## [0.3.26123002] - 2026-12-30

### Fixed

- ios：link Intents framework in prepare-ios for release archive

## [0.3.26123001] - 2026-12-30

### Fixed

- composer：restore mobile tap-to-type on empty hold-to-talk input

## [0.3.26122914] - 2026-12-29

## [0.3.26122913] - 2026-12-29

## [0.3.26122912] - 2026-12-29

## [0.3.26122911] - 2026-12-29

## [0.3.26122910] - 2026-12-29

## [0.3.26122909] - 2026-12-29

## [0.3.26122908] - 2026-12-29

## [0.3.26122907] - 2026-12-29

## [0.3.26122906] - 2026-12-29

## [0.3.26122905] - 2026-12-29

## [0.3.26122904] - 2026-12-29

## [0.3.26122903] - 2026-12-29

## [0.3.26122902] - 2026-12-29

### Changed

- 额度首页直接显示可用点数、今日剩余和充值余额。切换方案时可以同时查看当前账户与预览权益。
- 充值输入金额后自动显示预计到账点数。桌面端确认金额后即可打开支付宝，返回查看付款和到账进度，点「完成」回到余额页。

### Fixed

- 修复手机设置标题遮住额度页返回、卡包和用量入口的问题。

## [0.3.26122901] - 2026-12-29

### Added

- 在「设置 → 额度」查看每日点数、会员点数和充值余额。支持支付的客户端可用支付宝开通、续费、升级会员或单次加量。
- 升级后，原会员剩余时长会暂停，新档到期后自动接回。重置卡使用前可查看预计恢复的点数。
- chat：let owners save eligible messages and recordings to Records
- records：replace the timeline home with private posts, source selection and live pins
- records：expose shared record queries to both record views
- protocol：support full-library filters by tag and document kind
- protocol：distinguish recurring plans from individual runs and recording sources
- records：sync private notes, saved sources and live pins through the API client
- protocol：filter photo and video records before paging
- protocol：define private records and live source references

### Fixed

- photos：honor iOS photo transforms and Android mirrored EXIF before encoding and avatar cropping

## [0.3.26122822] - 2026-12-28

## [0.3.26122821] - 2026-12-28

### Added

- Mac 上可在私聊中按需查询本机位置和估计地址。首次使用由 macOS 请求定位权限。
- mobile：hand off selected attachments to native background transfers with live progress
- macos：support one-shot location and address in owner chats
- desktop：add compact tray context menu and register the icon before the panel

### Fixed

- ui：use the current Yonder bubble for timeline chat citations

## [0.3.26122820] - 2026-12-28

## [0.3.26122819] - 2026-12-28

### Fixed

- meetings：reconcile caption echoes by ID and preserve simultaneous tracks

### Added

- protocol：correlate finalized captions with live meeting snapshots

## [0.3.26122818] - 2026-12-28

### Fixed

- meetings：keep overlapping live captions separate per stream and sentence
- chat：恢复本地附件的图片、视频和文件卡片，收紧文件卡片高度

## [0.3.26122817] - 2026-12-28

### Fixed

- site：provide accessible download template defaults

## [0.3.26122816] - 2026-12-28

### Fixed

- site：keep bilingual installer guidance visible across download page startup
- release：resume a notarized Mac upload from its pinned recovery job

## [0.3.26122815] - 2026-12-28

## [0.3.26122814] - 2026-12-28

### Fixed

- release：pass Mach-O inputs before the lipo architecture list
- release：allow pinned Apple Silicon DMG recovery on an Intel runner
- release：skip regional Maven mirrors on Android GitHub builds
- release：select macOS 26 SDK for recovery DMG builds

## [0.3.26122813] - 2026-12-28

### Fixed

- recordings：align Android capture and iOS Live Activity timers with the six-hour recording limit
- web：back off stalled recording uploads and preserve six-hour caption timing

## [0.3.26122812] - 2026-12-28

### Fixed

- recording：keep unsaved notes recoverable and clear stale feedback

## [0.3.26122811] - 2026-12-28

### Fixed

- web：keep the Bot eyes visible and balance landing wordmarks

## [0.3.26122810] - 2026-12-28

## [0.3.26122809] - 2026-12-28

## [0.3.26122808] - 2026-12-28

### Fixed

- web：show installation guidance on early downloads and retain it after startup

## [0.3.26122807] - 2026-12-28

### Fixed

- windows：reserve a full title bar and align navigation with content

## [0.3.26122806] - 2026-12-28

### Fixed

- clear stale errors, preserve drafts and retry only unfinished operations
- windows：reserve a full title bar and align navigation with content

## [0.3.26122805] - 2026-12-28

### Added

- install：offer Chinese and English Windows setup and platform-specific download guidance

## [0.3.26122804] - 2026-12-28

### Fixed

- web：keep mobile attachment actions opaque and remove divider
- web：confine floating bot hover feedback to the avatar

## [0.3.26122803] - 2026-12-28

### Fixed

- release：extract the verified BrowserSkill zip from disk on Windows

## [0.3.26122802] - 2026-12-28

### Added

- desktop：reconnect live Chrome and Edge profiles and keep device permissions independent

## [0.3.26122801] - 2026-12-28

### Fixed

- chat：保留中断录音和事项结果，支持单次选图、时间线溯源及授权后继续
- web：稳定首屏输入栏与时间线位置，主页面仅在首次就绪时淡入

## [0.3.26122711] - 2026-12-27

### Fixed

- invite：保留导出海报与二维码，修正任务列表和 Bot 状态的验收定位

## [0.3.26122710] - 2026-12-27

### Fixed

- invite：keep offscreen export poster at native 600x760 geometry

## [0.3.26122709] - 2026-12-27

### Added

- invite：fill the desktop settings pane with sky and center sharing controls

## [0.3.26122708] - 2026-12-27

### Fixed

- invite：compact the desktop entry and center the card without duplicate headings

### Added

- invite：open a shareable paper-plane card directly below account settings

## [0.3.26122707] - 2026-12-27

## [0.3.26122706] - 2026-12-27

### Fixed

- ui：统一聊天、时间线和持续关注的顶部渐变，滚动时背景不再跟随头像跳动

## [0.3.26122705] - 2026-12-27

## [0.3.26122704] - 2026-12-27

### Added

- chat：让 Bot 待机时自然眨眼，工作时跟随笔尖、书页和声纹调整视线

## [0.3.26122703] - 2026-12-27

## [0.3.26122702] - 2026-12-27

## [0.3.26122701] - 2026-12-27

### Changed

- cache：limit durable writes to changed chats and restore readable full stores

## [0.3.26122605] - 2026-12-26

## [0.3.26122604] - 2026-12-26

### Changed

- chat：bound history snapshots, batch refreshes and release offscreen messages

### Fixed

- meetings：separate live screen controls from saved media thumbnails

## [0.3.26122603] - 2026-12-26

### Fixed

- ios：link AVKit and QuickLook for native file previews

## [0.3.26122602] - 2026-12-26

### Fixed

- client：精简长会话缓存，减少重复渲染，自动回收已完整留存的录音副本

## [0.3.26122601] - 2026-12-26

### Added

- protocol：export MeetingSourceKind for live meeting sources
- remote-files：add native iOS AVPlayer/QuickLook streaming over encrypted LAN Range proxy
- web：smooth status text cross-dissolve for softer continuity
- web：lighten blur and tighten timing for fluid status text transitions
- web：slow down status text transition with wider frosted blur veil
- web：add blur-dissolve transition for live agent status text
- chat：link primary chat replies and side-panel topic chat
- lan-direct：add encrypted LAN file preview data plane
- dev：add interactive topic-chat linkage preview

### Changed

- chat：open item conversation directly with read-only details panel

## [0.3.26122501] - 2026-12-25

### Added

- release：add wechat-review OSS runtime release workflow and skill bundle
- invite：streamline invite home, share card, two-step onboarding, and official copy

### Fixed

- invite：preserve invite code in WeChat, improve mobile card save, and use yonderbot.net

## [0.3.26122409] - 2026-12-24

### Fixed

- test：align browser connector and task reading tests with merged main

## [0.3.26122408] - 2026-12-24

### Fixed

- browser：make built-in browser connector self-contained without bsk

## [0.3.26122407] - 2026-12-24

### Fixed

- desktop：fix Windows window enumeration, share UIA refs, support key chords, and relax bsk 0.x check

## [0.3.26122406] - 2026-12-24

### Fixed

- web：show task progress chronologically and scroll task view to bottom

## [0.3.26122405] - 2026-12-24

### Fixed

- windows：polyfill URL.canParse for older WebView2 and enable top drag inset

## [0.3.26122404] - 2026-12-24

### Fixed

- web：show safe error details in ChunkBoundary and guard task icon lookup

## [0.3.26122403] - 2026-12-24

### Fixed

- windows：add CREATE_NO_WINDOW to shell, taskkill, connector and doctor spawns

## [0.3.26122402] - 2026-12-24

## [0.3.26122401] - 2026-12-24

### Fixed

- windows：pass cmd.exe runner line via raw_arg to avoid quote escaping

## [0.3.26122306] - 2026-12-23

### Changed

- Windows 桌面端将最小化、最大化和关闭按钮放到应用顶栏，窄窗口下给搜索和图片预览留出操作空间。
- 添加供应商时可直接填写配置，在表单内选择预设。切换预设前会提醒保留未保存的修改，同一站点下调整新供应商的请求路径会保留已填密钥。
- 统一模型列表、复选框和开关的选中与悬浮反馈，扩大触屏按钮可点击的范围。

### Fixed

- Windows 安装包不再要求用户先安装 Visual C++ 运行库，解决安装完成后因缺少 MSVCP140 系列文件而无法打开的问题。
- 修复本机模型请求受系统代理干扰、手机复选框触控区遮挡和删除日程后键盘焦点丢失的问题。
- 修复部分本机模型端点无法连接、Mac 邮件进程退出后无法重新请求授权和语音备忘录目录选择的问题。
- desktop：ignore stale PIDs for Automation launch and accept Voice Memos container folder
- models：accept UUIDv5 local endpoint IDs in device model runtime
- preview：fix Windows/macOS/iOS image downloads and mobile photo viewer interactions

## [0.3.26122305] - 2026-12-23

### Fixed

- preview：fix Windows/macOS/iOS image downloads and mobile photo viewer interactions

## [0.3.26122304] - 2026-12-23

### Fixed

- 修复 Windows、macOS、iOS 图片与附件下载链路（启用跨桌面端原生保存与目录定位、补齐 ACL 能力声明、放行同源 `blob:` 下载导航、移动端调用系统分享保存），优化手机端图片展开动画与长按显示（去掉图片背后的文件灰底卡并禁用 iOS 系统长按浮层）
- 统一输入框与多行文本框在 1x 屏幕下的边框对比度，隐藏 Windows WebView2 原生密码显示图标避免双眼睛，整理登录页次要操作行与输入占位提示
- ui：unify form control borders, suppress WebView2 password reveal, and tidy sign-in actions
- connectors：scope directory connection status to current device
- connectors：unify macOS authorization flows and bundle pending client updates

### Added

- models：add collapsible Advanced custom headers for device endpoints

## [0.3.26122303] - 2026-12-23

## [0.3.26122302] - 2026-12-23

### Fixed

- 移除额外的分享开关和个人操作上报，更新隐私说明

## [0.3.26122301] - 2026-12-23

### Added

- 可在设置中自愿分享操作记录，关闭后清除并同步到其他设备

## [0.3.26122207] - 2026-12-22

## [0.3.26122206] - 2026-12-22

## [0.3.26122205] - 2026-12-22

### Fixed

- ios：sync app icon badge count with real unread count on launch and foreground

### Changed

- web：split app-frame and add import fan-out gate (U9) (#11)
- ui：clear raw-value baseline to zero and add inline-svg/clipboard/cjk guards (U8) (#10)

## [0.3.26122204] - 2026-12-22

### Added

- memory：preview chat sources in-place on desktop/mobile and fix mobile Back
- notifications,tools：add typed notification bridge fixtures, Rust tests, and architecture-map check (U10-client) (#9)
- tools：add reciprocal sibling protocol drift check (U2-client) (#8)
- protocol：register connector-android-photos in SETTINGS_CATALOG
- connectors：add android-photos driver (with Android 14 limited access) and iOS background sync config
- scripts：replace worktree-only agent-land with main-native preflight (#6)
- connectors：propagate OS limited accessMode on connector.ready

### Fixed

- composer：upload auto-converted pasted text files as cloud attachments
- checks：clear HEAD violations, enforce Keychain guards and CI parity (#7)

## [0.3.26122203] - 2026-12-22

## [0.3.26122202] - 2026-12-22

## [0.3.26122201] - 2026-12-22

## [0.3.26122108] - 2026-12-21

## [0.3.26122107] - 2026-12-21

## [0.3.26122106] - 2026-12-21

## [0.3.26122105] - 2026-12-21

## [0.3.26122104] - 2026-12-21

## [0.3.26122103] - 2026-12-21

## [0.3.26122102] - 2026-12-21

## [0.3.26122101] - 2026-12-21

### Added

- assets：connect a lightweight personal timeline to scoped, read-only local sources

## [0.3.26122001] - 2026-12-20

### Added

- composer：convert long pasted text and oversized drafts into .txt attachments

## [0.3.26121901] - 2026-12-19

### Fixed

- keep mobile update banner stacked, refresh model list on mount, and update e2e fixtures
- opt-in LAN discovery, queued confirm overlay, meeting/search/OAuth UX, and OSS upload cleanup

## [0.3.26121803] - 2026-12-18

## [0.3.26121802] - 2026-12-18

## [0.3.26121801] - 2026-12-18

### Added

- release UI/UX audit fixes and unified top notice bar
- devices：add same-host Web-desktop bridge, local confirm handoff, and proxy-bypassed LAN direct discovery

### Fixed

- connectors：fix iOS EventKit permission sync and streamline connector runtime

## [0.3.26121602] - 2026-12-16

## [0.3.26121601] - 2026-12-16

### Fixed

- notifications：show Bot portraits in signed Apple communication alerts
- landing：optically align Y mark one pixel above wordmark baseline

### Added

- chat：float compact references and anchor channel badges at top left
- chat：group citation icons and expand source details in replies
- desktop：extend interface scaling to 50–150% and reset with Command-0

## [0.3.26121502] - 2026-12-15

### Fixed

- notifications：开启通知后可选择显示正文，设置页预览通知并检查 Mac 横幅状态

## [0.3.26121501] - 2026-12-15

### Fixed

- session：renew signed-in clients before expiry and recover after network loss
- session：keep recovering an offline client and show the outage

## [0.3.26121406] - 2026-12-14

### Added

- models：show remaining ChatGPT quota inline and refresh per account on tap

## [0.3.26121405] - 2026-12-14

### Fixed

- desktop：use one Codex browser grant for ChatGPT models, quota and local inference
- notifications：keep sender portrait and show task icon inline in title
- notifications：show one badged portrait and drop duplicate attachments

## [0.3.26121404] - 2026-12-14

### Fixed

- android：link the C++ runtime and verify native imports before publishing APKs

## [0.3.26121403] - 2026-12-14

### Fixed

- permissions：verify recording widget and push delivery, recover device access and use private photo selection

## [0.3.26121402] - 2026-12-14

### Added

- notifications：show sender and task below the safe area and restore Android builds
- items：create any item in one composer and switch models inline for sessions
- notifications：distinguish private foreground previews from system content
- items：carry the session model and effort on the first message

## [0.3.26121401] - 2026-12-14

### Fixed

- notifications：recover device enrollment, show other chats and test delivery
- bot：keep custom avatars static and offer only the classic Yonder portrait
- tasks：show work results and pending decisions outside chat history
- recordings：recover lost microphones and surface capture health on device and Live Activities

### Added

- tasks：share completed local work with the main Bot by choice
- tasks：define opt-in desktop result sharing with the main Bot
- open the web app from the landing header and sync Apple marketing URLs
- recording：show the recording Bot's own portrait in live activities, notifications and notes

## [0.3.26121306] - 2026-12-13

### Added

- recordings：prepare verified device models and transcribe independently of audio capture
- bot：offer nine portraits, sync chat and tab states, and simplify Bot profiles

## [0.3.26121305] - 2026-12-13

### Fixed

- chat：keep touch excerpt actions usable after dragging and verify the animated avatar fill

## [0.3.26121304] - 2026-12-13

### Added

- chat：animate Bot listening and live work in the header and verify current interaction flows
- chat：bundle four SVG families for 30 task topics and choose styles by context
- chat：restore the Bot caption and show listening status below a centered avatar
- recordings：move live timer to the header, switch views and return from system controls
- recordings：simplify live notes, capture and manage media, quote recordings and recover subtitles
- recordings：carry live summaries and per-message recording references
- models：order main and delegated work separately and share selected desktop subscriptions

### Changed

- chat：simplify card decisions and show task and channel identity
- chat：unify card actions, reconcile pending choices and report device failures

## [0.3.26121303] - 2026-12-13

### Added

- protocol：distinguish subtask orders and Responses device requests
- channels：browse Feishu chats and mark incoming owner messages in place
- chat：distinguish owner message origins and external chat avatars
- channels：expose conversation summaries and reply delivery status to owners

## [0.3.26121302] - 2026-12-13

### Fixed

- desktop：make MCP model notes read-only and respect explicit cloud routes

### Changed

- protocol：retire API provider balance readings

## [0.3.26121301] - 2026-12-13

### Fixed

- updates：复用已验签的更新包，空闲时直接重启并保护正在进行的任务
- session：断网后自动恢复登录与实时连接

## [0.3.26121207] - 2026-12-12

### Changed

- web：render responsive landing before app scripts

## [0.3.26121206] - 2026-12-12

### Added

- web：ship the Yonder coastal landing with interactive timeline and direct downloads

## [0.3.26121205] - 2026-12-12

### Added

- web：refine landing downloads and media previews

## [0.3.26121204] - 2026-12-12

### Fixed

- landing：commit the phrase module landing-spaces already imports

### Added

- models：the ChatGPT subscription's Codex backend, with its own quota read

## [0.3.26121203] - 2026-12-12

### Added

- models：a provider on your Mac can also answer from the cloud
- protocol：a provider names the channels its calls may leave through

## [0.3.26121202] - 2026-12-12

### Changed

- Wave 0-2 guardrails, dead-code removal, and deep-module consolidation

### Added

- models：a model the owner turns off leaves every picker and tool
- protocol：export the model switch's request and response
- protocol：a model the owner turns off leaves the provider's list
- tasks：the task page becomes 任务 | 关注, and a row says what happened
- protocol：the watch tab's read

### Fixed

- watches：name a connector the way the owner named its grant
- ios：retry APNs registration after reconnecting
- ios：keep the installation identity outside webview storage
- mcp：say which list argument a refusal is about

## [0.3.26121201] - 2026-12-12

### Fixed

- mcp：pause and update say when they take effect
- mcp：a refused call names its real reason

## [0.3.26121110] - 2026-12-11

### Fixed

- models：a note survives a save, and a v5 endpoint id is accepted

## [0.3.26121109] - 2026-12-11

### Fixed

- desktop：keep the MCP modules out of the mobile builds

## [0.3.26121108] - 2026-12-11

### Added

- protocol：carry an Anthropic reasoning level on the device wire
- desktop：local Bot MCP guide, tasks, notes, and the local model file
- protocol：notes, dispatched subtasks and device sync contracts

## [0.3.26121107] - 2026-12-11

## [0.3.26121106] - 2026-12-11

## [0.3.26121105] - 2026-12-11

## [0.3.26121104] - 2026-12-11

## [0.3.26121103] - 2026-12-11

## [0.3.26121102] - 2026-12-11

## [0.3.26121101] - 2026-12-11

### Added

- headless：add cross-platform zero-dep headless CLI daemon for Linux/macOS/Windows
- channels：simplify Feishu settings UI to enabled toggle and disconnect
- landing：redesign marketing page for proactive context hub & third-person view

### Fixed

- landing：pass lint on the merged redesign
- ui：one compact message menu instead of five one-row sections

## [0.3.26121005] - 2026-12-10

### Fixed

- ui：style Bot switcher remarks as secondary text
- ui：show saved Bot remarks in the chat switcher

## [0.3.26121004] - 2026-12-10

### Fixed

- ui：one clipboard helper, and lift the touch menu off the finger
- ui：keep pane collapse only on the Bot settings root
- ui：restore Bot pane collapse and reader close controls
- ui：simplify the Bot chat detail pane
- ui：keep the lens gesture when the host cannot capture the pointer

## [0.3.26121003] - 2026-12-10

### Fixed

- ios：export the plugin entry points Xcode 27's linker requires

## [0.3.26121002] - 2026-12-10

### Added

- ui：generic LiquidLensBar with two-layer cells for the phone tab bar

## [0.3.26121001] - 2026-12-10

### Fixed

- desktop：bound screen capture and persist the installation id natively
- ui：one selection, long-press and drag policy for every surface
- desktop：fix 3 Rust unit tests and run cargo test in macOS CI

### Added

- ui：iOS-style pressed liquid-glass lens with rim refraction on mobile tab pill
- dev：one-tap passwordless dev sign-in button and LAN dev-api support for iOS preview builds
- ui：add iOS 26 native Liquid Glass variants, unified mobile composer, zero-keychain dev auto-login and zh-CN dev defaults
- landing：redesign landing page and align landing e2e specs
- me：show the App filing number on the about page
- dev：install the iOS build straight to a paired iPhone

### Changed

- ui：extract useShellLayout, dismantle native-mobile.css and group meetings
- ui：fold web-only feature workspaces into apps/web and purify ui-components
- ui：prune unused shell/data exports, drop deprecated radius aliases and merge timeline CSS

## [0.3.26120605] - 2026-12-06

## [0.3.26120604] - 2026-12-06

## [0.3.26120603] - 2026-12-06

## [0.3.26120602] - 2026-12-06

## [0.3.26120601] - 2026-12-06

## [0.3.26120507] - 2026-12-05

## [0.3.26120506] - 2026-12-05

## [0.3.26120505] - 2026-12-05

## [0.3.26120504] - 2026-12-05

## [0.3.26120503] - 2026-12-05

## [0.3.26120502] - 2026-12-05

## [0.3.26120501] - 2026-12-05

## [0.3.26120404] - 2026-12-04

## [0.3.26120403] - 2026-12-04

## [0.3.26120402] - 2026-12-04

## [0.3.26120401] - 2026-12-04

### Changed

- speed up web startup and defer desktop tools

## [0.3.26120310] - 2026-12-03

## [0.3.26120309] - 2026-12-03

### Added

- show saved quick notes in recording timelines
- open web previews in a separate desktop window

## [0.3.26120308] - 2026-12-03

## [0.3.26120307] - 2026-12-03

## [0.3.26120306] - 2026-12-03

## [0.3.26120305] - 2026-12-03

### Fixed

- chat：keep sending available during Bot replies
- chat：clear obsolete reply failures after retry

## [0.3.26120304] - 2026-12-03

## [0.3.26120303] - 2026-12-03

## [0.3.26120302] - 2026-12-03

## [0.3.26120301] - 2026-12-03

## [0.3.26120201] - 2026-12-02

### Changed

- connectors：move the device master row out of its 524-line file

## [0.3.26120108] - 2026-12-01

### Fixed

- desktop：deliver macOS message and Bot task notifications
- memory：remove chat composer from timeline

### Added

- show saved image actions in macOS previews

## [0.3.26120107] - 2026-12-01

## [0.3.26120106] - 2026-12-01

### Fixed

- chat：drop a message row when the server removes it by id
- preview：render images at their zoomed size
- tasks：move detail timing below the title row
- chat：stop the phone composer loop and draw no divider for empty rows

## [0.3.26120105] - 2026-12-01

### Added

- contacts：integrate workspace and task updates

## [0.3.26120104] - 2026-12-01

## [0.3.26120103] - 2026-12-01

## [0.3.26120102] - 2026-12-01

### Fixed

- desktop：save ChatGPT connections before model discovery

## [0.3.26120101] - 2026-12-01

### Added

- desktop：connect ChatGPT subscriptions on-device

### Fixed

- tasks：prompt users to select an item

## [0.3.26113004] - 2026-11-30

## [0.3.26113003] - 2026-11-30

### Added

- desktop：add local Yonder Bot MCP

## [0.3.26113002] - 2026-11-30

### Fixed

- recordings：allow late final captions after stopping

### Added

- models：三层模型设置、按场景选择与任务会话模型

## [0.3.26113001] - 2026-11-29

### Added

- recordings：stream meeting captions and constrain the capsule

## [0.3.26112907] - 2026-11-29

## [0.3.26112906] - 2026-11-29

## [0.3.26112905] - 2026-11-29

### Fixed

- shell：scope desktop details to the selected workspace
- macOS：reuse the task tray while recording
- meetings：preserve capture through preview, stop and updates
- recordings：make transcript speaker turns readable and seekable

## [0.3.26112904] - 2026-11-29

## [0.3.26112903] - 2026-11-29

## [0.3.26112902] - 2026-11-29

### Fixed

- meetings：keep the microphone dropdown at the lower left
- web：register desktop external preview once
- connectors：keep file tools independent of other computer capabilities
- chat：keep moved Bot replies and their quotes in mini program history
- protocol：mirror the server memory file kind "lessons"
- meetings：give the recording panel a dialog role and its microphone slot
- ui：use outline icons for inactive navigation tabs
- chat：keep message position while editing drafts

### Added

- mac：show Screen Recording permission for desktop control
- client：show and refresh chat and meeting storage balances
- miniprogram：show storage remaining when choosing chat files
- desktop：integrate BrowserSkill and trusted task browser controls

## [0.3.26112901] - 2026-11-29

### Added

- android：custom message sound on a fresh messages-v2 channel
- chat：show compact scrollable Bot sources
- ui：one card style for dialogs and the tray panel, recording controls in the tray
- desktop：yonder-env runtime installer for document artifacts
- desktop：hand a computer-control file back as an original
- desktop：document artifact gate scripts
- desktop：system access and environment form, auto computer-control, env_ensure at sign-in
- notifications：open from a tap, present in a background tab, take read ones down, desktop sound
- notifications：use Google's Material notification_simple-01 as the message sound
- notifications：open from a tap, present in a background tab, and take read ones down
- shell：floating layer host so the recording capsule never covers content
- chat：read on open regardless of scroll, tiered unread dots, mark read/unread
- meetings：wire the live scene to the real API and realtime events
- meetings：show a detached recording device's banner and split the timeline row styles
- meetings：join a running recording, confirm its end, and cover the panel by width
- meetings：host the recording panel as a side page with a phone full-screen layer
- meetings：order the live timeline by server time and add device dots
- meetings：expose live photo items and live recording endpoints in the api client
- meetings：add live recording source, clip and in-recording message types
- chat：mark the conversation read on content click

### Fixed

- desktop：validate_pdf ran nothing when started through a symlinked directory
- chat：toggle Bot details from the conversation header
- desktop：do not auto-enable the terminal where the connector page has no switch for it
- chat：keep message position while editing drafts
- chat：render streamed text as it arrives
- meetings：give the device-left banner a clear break above the first timeline row
- mobile：stabilize navigation and the bottom dock

## [0.3.26112821] - 2026-11-28

### Added

- connectors：stream reader pages and verify private original downloads

## [0.3.26112820] - 2026-11-28

### Added

- protocol：face match types and the question card kind, as the server has them
- connectors：confirm a custom connector at the proposal's own revision
- connectors：run a Bot-written connector package on the device (pa-cc-desktop)
- memory：entity links open a person's page with their own picture (pa-link)
- icons：a brand registry, and BrandIcon draws by registry id

### Fixed

- release：select the intended TestFlight internal group

## [0.3.26112819] - 2026-11-28

### Fixed

- chat：show outgoing messages before background delivery
- miniprogram：queue messages locally before delivery

## [0.3.26112818] - 2026-11-28

### Fixed

- chat：allow sending while a Bot replies

## [0.3.26112817] - 2026-11-28

### Fixed

- connectors：补齐 browser 能力字段并适配桌面控制合入后的类型

### Added

- connectors：browser control on computer-control through BrowserSkill

## [0.3.26112816] - 2026-11-28

### Added

- connectors：browser control on `computer-control` through Tencent's BrowserSkill `bsk` CLI — status, Agent Window sessions, navigate, observe and act; its own `browser` capability and a connector-page switch with the install entry

### Fixed

- speech：reuse finalized live transcripts

## [0.3.26112815] - 2026-11-28

### Added

- media：cache signed files and recording segments

## [0.3.26112814] - 2026-11-28

### Added

- connectors：connect button, offline mark with retry, cancel while waiting, close on all devices

### Fixed

- memory：open public, other connector and archived files in the main pane
- web：show private friend cards and align task headers
- release：isolate Android beta concurrency
- memory：open notes, recordings and summaries in the main pane instead of the side panel

## [0.3.26112813] - 2026-11-28

### Added

- release：publish beta by default and promote verified stable builds
- updates：select account release channels

### Fixed

- updates：acknowledge only stable Android notifications
- updates：keep channel switches on the same origin
- web：restore the selected item highlight, the working status, image drops on conversation rows and image rotation

## [0.3.26112812] - 2026-11-28

### Fixed

- mobile：stabilize navigation and the bottom dock
- contacts：open a contact chat in the full right pane instead of the bot profile side panel

### Added

- media：cache images locally and load thumbnails directly from OSS

## [0.3.26112811] - 2026-11-28

### Added

- memory：photo cards in a feed-style grid, and no seam under the top bar

## [0.3.26112810] - 2026-11-28

### Changed

- protocol：name the desktop delivery and permission types, as the server does

### Added

- connectors：desktop control (computer use) device side

## [0.3.26112809] - 2026-11-28

### Fixed

- connectors：the elevated terminal's output reaches the log, and kill reaches the tree

## [0.3.26112808] - 2026-11-28

### Added

- memory：a small dashed arrow to the next node of a thing when it is on another day

## [0.3.26112807] - 2026-11-28

### Fixed

- models：a provider shows and answers with its chosen model, and only that model row is marked

## [0.3.26112806] - 2026-11-28

### Added

- chat：a member's namecard shown as a message card
- protocol：namecard fields, two audiences and a member card message

## [0.3.26112805] - 2026-11-28

### Added

- models：official models and own providers are separate lists; a provider picks its own model
- memory：part-of-day group heads with flat coloured animated icons

## [0.3.26112804] - 2026-11-28

### Added

- connectors：administrator execution as computer_shell's elevated argument

## [0.3.26112803] - 2026-11-28

### Fixed

- devices：a window binds its own device from its own session

## [0.3.26112802] - 2026-11-28

### Added

- memory：a flat time-ordered timeline, oldest first

## [0.3.26112801] - 2026-11-28

### Added

- meetings：play and scrub original recordings in the reader

## [0.3.26112725] - 2026-11-27

### Fixed

- terminal：the Windows runner compiles: compare the exit code as u32 and drop the unused imports

## [0.3.26112724] - 2026-11-27

### Fixed

- local-files：the read upgrade reports tools version 7; the terminal keeps 6

### Added

- local-files：read large files by byte range, cut long lines, report binary files, stream grep

## [0.3.26112723] - 2026-11-27

### Added

- terminal：run commands on the device through computer-control

## [0.3.26112722] - 2026-11-27

### Added

- models：a device endpoint may forward to a public https provider, not only loopback

## [0.3.26112721] - 2026-11-27

### Fixed

- ui：keep detail navigation inline and omit redundant actions

## [0.3.26112720] - 2026-11-27

### Added

- tasks：empty states say what to tell the Bot

## [0.3.26112719] - 2026-11-27

### Added

- models：the provider form follows CC Switch — a model picker dialog, a read-only row summary and an editable Advanced fold

## [0.3.26112718] - 2026-11-27

### Added

- memory：oldest-first timeline opening at the bottom, sky cards, week and month bands on live data
- contacts：group my bots, friends and group chats on the contacts page

## [0.3.26112717] - 2026-11-27

### Fixed

- models：keep the typed address and key on every change, never leave Get models stuck loading, and allow saving a provider without models

### Added

- memory：compact the sidebar file tree

## [0.3.26112716] - 2026-11-27

### Fixed

- connectors：restore Mac file previews and keep chat links concise
- chat：truncate the composer quote bar and keep its cancel button visible

## [0.3.26112715] - 2026-11-27

### Added

- ui：selected tab icons use the accent colour; align confirm dialogs with the released API; development stays on main
- ui：neutral glass materials for floating chrome
- connectors：add device file preview protocol
- auth：require invitations to join the beta
- landing：use a globe menu for language selection
- web：make Yonder installable as a web app
- protocol：a device endpoint serves the same four wires a cloud one does

### Fixed

- release：verify desktop operating system signatures
- chat：use a standard row for Bot visits
- miniprogram：use message list row for Bot visits
- chat：open Bot visits in a dedicated message pane
- miniprogram：open incoming Bot visits in a separate list
- chat：fold incoming Bot visits and relay from the composer
- notifications：show content setting when supported by the server
- ios：open system settings to change notification permission

## [0.3.26112714] - 2026-11-27

### Fixed

- ui：draw the invitation entry without a reward rule, and measure round bubbles

## [0.3.26112713] - 2026-11-27

### Fixed

- models：per-protocol address suffixes, keep the address and key when the run location changes, and show the server reason when a model fetch fails

## [0.3.26112712] - 2026-11-27

### Added

- ui：add shared detail panes and device file readers

## [0.3.26112711] - 2026-11-27

### Fixed

- web：keep the rebased branch in step with main
- web：move developer panel below the header

### Added

- memory：expand notes and recordings in the sidebar
- tasks：show live runtime beside active items
- contacts：separate contacts and friend requests

## [0.3.26112710] - 2026-11-27

### Added

- web：the present above the main composer, built-in brand icons, official channel icons

## [0.3.26112709] - 2026-11-27

### Added

- ui：flat two-layer glyphs for memory kinds, activities, files, folders, tasks and contacts

## [0.3.26112708] - 2026-11-27

### Fixed

- invite：keep the track at its spots when an account invited more

### Added

- ui：neutral glass materials for floating chrome

## [0.3.26112707] - 2026-11-27

### Fixed

- chat：show quoted replies below rounded bubbles

## [0.3.26112706] - 2026-11-27

### Added

- models：K/M token input, output limit field, sectioned provider form and the real reason a model fetch failed

## [0.3.26112705] - 2026-11-27

### Added

- chat：quote, forward, recall, delete and rate messages

## [0.3.26112704] - 2026-11-27

### Added

- beta invitations, one-screen invite page and entry points, desktop access, PWA, device file previews
- chat：offer an attachment's download row from the message menu
- chat：add attachment download actions and image navigation
- chat：restore avatar and message context menus

## [0.3.26112703] - 2026-11-27

### Added

- connectors：one card per connector, device switches inside

## [0.3.26112702] - 2026-11-27

### Fixed

- chat：send immediately after IME confirmation
- chat：cap the phone composer within the chat area
- chat：use a chevron for the group member list
- chat：show waiting dots for owned secondary bots
- memory：show back on desktop memory pages
- tasks：keep the selected desktop item highlighted
- chat：grow the desktop composer within line and height limits

## [0.3.26112701] - 2026-11-27

### Added

- settings：group computer access permissions per device

## [0.3.26112609] - 2026-11-26

### Fixed

- providers：show raw lowercase reasoning levels
- providers：restore local URL and compact reasoning level selection
- providers：preserve native endpoint editing and local key handoff

## [0.3.26112608] - 2026-11-26

### Fixed

- chat：use a standard row for Bot visits
- miniprogram：use message list row for Bot visits

## [0.3.26112607] - 2026-11-26

### Added

- connectors：align device cards and restore Apple setup entries

## [0.3.26112606] - 2026-11-26

### Fixed

- chat：open Bot visits in a dedicated message pane
- miniprogram：open incoming Bot visits in a separate list

## [0.3.26112605] - 2026-11-26

### Fixed

- chat：fold incoming Bot visits and relay from the composer
- ios：read public group from build relationships
- ios：make TestFlight status exact and redact private data
- notifications：show content setting when supported by the server
- ios：open system settings to change notification permission
- ios：verify TestFlight availability and signed build identity

## [0.3.26112603] - 2026-11-26

### Added

- models：a device endpoint serves the same four wires a cloud one does

## [0.3.26112509] - 2026-11-25

### Added

- notifications：ask for permission, subscribe to Web Push, report presence
- models：four upstream protocols, per-model effort and a slot table

## [0.3.26112506] - 2026-11-25

### Added

- meetings：a recording's card opens its transcript and write-up files
- protocol：a recording reports the two memory files it keeps

## [0.3.26112505] - 2026-11-25

### Added

- voice-memos：a long memo is read one two-minute window at a time
- intake：the connector import card shows what will be imported and opens its session

## [0.3.26112504] - 2026-11-25

### Fixed

- photos：compare the iCloud refusal by its numeric code

### Added

- protocol：the picture command carries the edge it must encode at
- photos：read at the model's edge, name the real refusal, and hand a picture back
- chat：inline code and quotes are drawn, and one page previews them

## [0.3.26112503] - 2026-11-25

### Fixed

- recording：tolerate older server responses without progress

### Added

- memory：the organization tree reads the server's folder names too
- memory：read every folder name from the server
- protocol：an agent message may carry image references
- web：the live page prints the same time and speaker label as the reader
- web：the live page and the recording reader read the shared paragraphs
- protocol：one reading format for a stored transcript

## [0.3.26112502] - 2026-11-25

### Fixed

- e2e,composer：a mention's caret no longer undoes a newline, and two fixtures stop trusting the machine
- chat：give bubbles 90% of the column, keep the tab capsule and the grey card

## [0.3.26112501] - 2026-11-25

### Fixed

- queue passive notifications in the top overlay

## [0.3.26112414] - 2026-11-24

### Added

- memory：archived group, read-only archived files, and 恢复

### Fixed

- composer：keep mobile draft text and Markdown overlay aligned at all scales

## [0.3.26112413] - 2026-11-24

### Added

- 通用：界面大小 5 档（最小/小/中/大/最大），一处倍率带动字号、间距、圆角、控件、图标、输入区与标签栏；默认「中」比原先大 10%
- settings：interface size in five levels, default 10% larger
- shell：the system's Back closes the top layer before history
- shell：make the back gesture follow the system's page transition
- chat：confirm cards list their targets, and the privacy policy matches real deletion

### Fixed

- client：simplify chat bubbles, update notices and version display
- shell：find the page below a pushed page, not the page itself
- chat：the phone's bar is grey under a white composer, and a tab wears a capsule

## [0.3.26112412] - 2026-11-24

## [0.3.26112411] - 2026-11-24

### Fixed

- chat：let the phone draft sit on the composer's one card

## [0.3.26112410] - 2026-11-24

### Fixed

- chat：wrap at the field's width and give bubbles a sender's tail

## [0.3.26112409] - 2026-11-24

## [0.3.26112408] - 2026-11-24

### Fixed

- ios：enable locked SHA-256 for photo cursor scope

## [0.3.26112407] - 2026-11-24

## [0.3.26112406] - 2026-11-24

### Added

- chat：a failed reply is one system line, never a caption on the bubble

## [0.3.26112405] - 2026-11-24

## [0.3.26112404] - 2026-11-24

## [0.3.26112403] - 2026-11-24

### Fixed

- chat：unify desktop Bot conversation headers

## [0.3.26112402] - 2026-11-24

### Fixed

- client：align chat rows and automatically fit large photo uploads

## [0.3.26112401] - 2026-11-24

### Added

- tasks：fold archived items under the list and load them on open
- chat：merge identical failures in a row into one counted line
- groups：members bring and take out their own Bots; confirm cards show what they ask and what came of it
- chat：the photo archive plan line, and archive strings in their own locale file
- chat：show the photo archive's stop, end and finish as a system line
- tasks：hand off preset drafts to the main Bot
- models：speak the server's device-local relay protocol
- stage desktop model providers and signed-in landing

### Fixed

- chat：preserve cached history across refresh failures and races
- mobile：align Bot chat headers and simplify Me chrome
- miniprogram：keep the existing app available with a saved session
- auth：open known sessions offline without new UI
- web：resume stored sessions across service updates
- miniprogram：restore login after temporary service interruptions
- auth：preserve sessions during transient refresh failures

## [0.3.26112302] - 2026-11-23

### Fixed

- chat：keep the phone voice control on the left

### Added

- chat：say why a reply failed the reply protocol

## [0.3.26112301] - 2026-11-23

### Added

- tasks：a calmer goals tab with goals, their checks and finished ones
- memory：show the Bot's profile of the owner in AI 对我的了解
- recording：improve task recording cards and synchronize recording titles
- preview the AI impression and opt in to internal error reporting

### Fixed

- unblock provider settings and improve recording conversations

## [0.3.26112201] - 2026-11-22

### Changed

- web：prioritize visible entry content and contain header chrome

### Fixed

- models：align desktop providers with canonical device-local relay
- protocol：match the server's connector argument docs and order
- mac：show permissions already granted on first sign-in
- recording：simplify live recorder controls and waveform
- recording：keep live audio syncing while prior recordings finish
- ci：align internal iOS web build version
- support native QuickTime Voice Memos recordings
- page macOS Notes attachments
- expose Apple Notes attachment pagination
- clarify iPhone Calendar access recovery
- show mobile chat unread dots and open iOS notification settings
- guide Apple connector permissions and simplify actions
- devices：leave social exports with their implementation
- settings：keep device downloads in the application
- ui：anchor overlay actions below the scroll body

### Added

- web：add platform icons to signed-in downloads
- stage device model Keychain support and landing downloads
- chat：open a task session from its entry in the main chat
- chat：render owner Agent question and namecard cards in the chat
- agent：load owner Agent cards through the protocol and cache
- meetings：draw opt-in SVG diagrams in recording notes
- export native macOS Apple connector media
- show cross-device connector sources and route Apple media
- reception：drag files and folders between directories
- connectors：connect Apple data through device permissions
- reception：review Bot organization of shared memory files
- settings：group channels and scale reception browsing
- settings：redesign Bot selection and reception library
- devices：group platforms and confirm device sign-out
- contacts：open desktop contacts as a tab page
- chat：add Bot restart and clear history actions

## [0.3.26112109] - 2026-11-21

### Added

- memory：make the AI profile a private reading page
- meetings：open a recording archive with source-linked notes

## [0.3.26112108] - 2026-11-21

### Fixed

- meetings：start live recording directly and report upload status

## [0.3.26112107] - 2026-11-21

### Added

- meetings：add recoverable live recording and private task delivery

## [0.3.26112106] - 2026-11-21

### Fixed

- mobile：switch directly away from the main Bot tab

### Changed

- shell：drive swipe-to-close with Motion drag instead of hand-rolled pointer tracking

## [0.3.26112103] - 2026-11-21

### Fixed

- ci：make main green again after merging the day's work
- desktop：build the local-files mutations module on desktop only
- ios：keep the camera usage description when preparing the project
- merge the composer focus handlers and drop the unused Me back label
- ci：align internal iOS web build version
- support native QuickTime Voice Memos recordings
- page macOS Notes attachments
- expose Apple Notes attachment pagination
- clarify iPhone Calendar access recovery
- show mobile chat unread dots and open iOS notification settings
- guide Apple connector permissions and simplify actions
- devices：leave social exports with their implementation
- settings：keep device downloads in the application
- ui：anchor overlay actions below the scroll body

### Added

- export native macOS Apple connector media
- show cross-device connector sources and route Apple media
- reception：drag files and folders between directories
- connectors：connect Apple data through device permissions
- reception：review Bot organization of shared memory files
- settings：group channels and scale reception browsing
- settings：redesign Bot selection and reception library
- devices：group platforms and confirm device sign-out
- contacts：open desktop contacts as a tab page
- chat：add Bot restart and clear history actions
- connectors：implement desktop file tools v2
- mobile：follow the finger to a stop, round close on Me, form header, Me card
- tasks：one plus menu on Items and Goals; scrim leaves as the overlay closes

## [0.3.26112102] - 2026-11-21

### Added

- mobile：main Bot as a phone tab, haptics, and keyboard-following dock

## [0.3.26112101] - 2026-11-21

### Fixed

- chat：keep legacy connector requests from breaking chat

## [0.3.26112002] - 2026-11-20

### Fixed

- ui：restore compact chat header and disambiguate notices
- chat：keep Bot replies running without a stop control
- ui：raise the system notice slightly
- ci：retain the existing Web artifact policy
- ui：unify transient notices and connector recovery
- recover tray activity and resolve cold-cache connector context
- visits：confirm inline before a visitor cancels a relay request
- preserve explicit sign-in return paths

### Added

- connectors：authorize from any client; the device applies the grant without a confirmation box
- ui：a card's fill follows the surface under it
- add desktop tray and default main Bot entry (#1)
- add desktop tray and open the main Bot by default

## [0.3.26112001] - 2026-11-20

### Fixed

- cap realtime reconnect delays at three seconds
- show compact update progress and confirm restart in app
- landing：drop the invented people from the landing page
- web：scan every UI feature package for Tailwind classes

### Added

- devices：device remarks, native device names, and connect-a-device downloads
- devices：define the device remark API
- quota：show the tools pool, tool charges and tool prices
- tools：fail on new raw UI values above a committed baseline
- shell：page widths, overlay footer and ConfirmDialog
- ui：canonical feedback, menu, switch and badge components
- tokens：add icon, width, layer, opacity, spring and motion tokens

## [0.3.26111904] - 2026-11-19

### Added

- quota：one-screen quota dashboard with pool meters, daily chart and drill-down pages

## [0.3.26111903] - 2026-11-19

### Added

- memory：one memory page under a two-sided card; Codex's chat, meeting and voice updates
- chat：read active subtasks for one Bot

## [0.3.26111902] - 2026-11-19

### Added

- social：avatars open cards, cards list a person's Bots, memory page gets a shareable QR card

### Fixed

- ios：skip removing push keys the generated project does not have

## [0.3.26111901] - 2026-11-19

### Added

- settings：one settings form standard across Bot, channel, reception and chat pages
- integrate settings, notifications, voice messages and chat layout updates
- meetings：choose speaker separation before recording
- updates：add safe desktop restart shortcut to sidebar
- friends：add contacts and system notification workflows

### Fixed

- meetings：keep idle browser recovery clear of recording start
- chat：replace activity display with message sources
- ui：limit QR camera scanning to mobile hosts

## [0.3.26111802] - 2026-11-18

### Fixed

- memory：readable error sentences, and leave a deleted file cleanly
- memory：name every file author, never by internal words
- ui：align list headers and task creation actions
- ui：dismiss action dialogs and toggle desktop settings

### Added

- memory：undo a reply's memory change across all its writes
- memory：a meeting source on a timeline card opens that meeting
- memory：memory page, file pages and the chat update line per design 24
- shell：one right-hand side panel for group info, Bot detail and member cards
- memory：wire the web memory page and file history
- chat：open and revert a memory update
- miniprogram：show the memory timeline and about files
- data：wire memory files and realtime refresh
- protocol：define memory files and update notices
- integrate bot, goals, channels and recording updates
- protocol：sync release handoff and connector contracts
- protocol：extend channel and delivery contracts
- protocol：align shared chat and channel contracts

## [0.3.26111801] - 2026-11-18

### Added

- quota：show the coding floor refusal as the coding quota being used up
- quota：a public price page built only from the published endpoints
- quota：the usage list shows only the name the server gives each call
- quota：read the cycle, fixed floor and catalog names on the quota page
- quota：a low-quota banner that names the pool and the reset date
- tasks：事项 | 目标 页，接入合并事项列表
- quota：fetch the quota catalog only when its version changes
- quota：version the quota catalog and drop vendor names from prices

## [0.3.26111703] - 2026-11-17

### Changed

- memory：remove every automatic trigger; nothing collects or organizes on its own

## [0.3.26111702] - 2026-11-17

### Added

- memory：timeline v4 on real days, with sources, delete and day status

## [0.3.26111701] - 2026-11-17

### Fixed

- web：one exit for Back and Escape, tolerate a shell without the recorder, update e2e to the new frame
- memory：restore memory page files dropped by the previous commit

### Added

- quota：pool usage, invite rewards and scheduled tasks
- landing：scroll story with damped scrolling, pinned demos and SVG motion
- web：assemble the new frame and routes
- quota：show pools, the rate card and the platform model catalog
- invite：rebuild the invite page with a shareable poster
- connectors：connect the local device and let the Bot read and write files
- skills：import, inspect and enable skills from the me section
- memory：show memory cards and a timeline
- desktop：open add-contacts in its own window
- chat：add the new-chat menu, contacts and QR codes
- chat：rebuild the conversation view with streaming and file messages
- chat：add the /compact command to the composer
- composer：add drafts, completion and voice input to the composer
- attachments：send files with messages and preview them in place
- devices：register login devices and show them in the account page
- miniprogram：add the WeChat mini program client
- meetings：record meetings natively and keep the audio across restarts
- landing：rebuild the public landing and download pages
- native：extend content behind system bars and keep controls in the safe area
- shell：reflow list and detail into covering panes with gestures
- theme：add the Semi-based classic and glow styles

### Changed

- auth：share the sign-in presentation with the mini program
- web：defer views and coalesce cache writes

## [0.3.26111505] - 2026-11-15

### Changed

- defer web views and coalesce query cache writes

## [0.3.26111504] - 2026-11-15

### Added

- keep the public client in step with official app updates

## [0.3.26111503] - 2026-11-15

### Fixed

- include the release version consistency check
- remove server-only workspaces from the public release

## [0.3.26111503] - 2026-11-15

### Fixed

- allow native shells to reach the production API
- auth：retain shell sessions across restarts
- refresh OSS upload signatures and handle upstream disconnects

### Added

- updates：show update status in About
- updates：add native desktop and Android bridges

## [0.3.26111502] - 2026-11-15

### Fixed

- support approved single-parameter SMS templates

## [0.3.26111501] - 2026-11-15

### Fixed

- shell：preserve detail state across responsive layouts
- render readable conversation previews
- show platform providers and their models
- account：format device dates in the selected language
- restore chat Markdown list markers
- models：show localized provider validation errors
- keep chat tables readable on small screens
- chat：show reconnecting while reply status is unknown
- keep Chinese punctuation outside chat links
- auth：keep setup action labels readable
- show exact quota balance
- legal：make Chinese website links explicit

## [0.3.26111403] - 2026-11-14

### Fixed

- provider requests on the server, and the mobile builds

## [0.3.26111402] - 2026-11-14

### Fixed

- return focus to the legal link only once the sign-in form is visible again
- desktop：tauri dev talks to the local server through the Vite proxy
- ui：leave 「我」 for sign-in in the same click as signing out; exact tab names in e2e
- e2e：create .e2e/ before the server's log redirect
- ci：kill the health server by port, not by its npm wrapper
- ci：stop the health-check server before the end-to-end run
- health reported a stale version and called an unconfigured SMS "configured"
- a shell build needs an absolute API origin

### Added

- add public legal documents
- price glm-5.3-flash and keep each price's source with its entry
- implement audited cloud chat model loop
- deploy：backend install script, systemd unit, nginx routes; real download links
- web：landing page and download page with environment detection
- show invitations and quota in the web app
- record signup invitations and quota grants
- add development debug panel
- ui：Bot face avatars, flat conversation list, rounded app icons
- web：add development component preview
- auth：align sign-in views and language switching
- ui：standardize tokens and form controls
- ui：adopt three-tab shell navigation
- ui：use selected logo across product surfaces
- desktop：regenerate platform app icons
- brand：replace selected logo and web icons
- ui：IM-style frame, styling, and the 「我」 tab

### Changed

- shell：use the library Segmented and IconButton; no back button beside the list on wide

## [0.3.26111401] - 2026-11-14

### Fixed

- release：retry OSS uploads instead of failing the release

## [0.3.26111302] - 2026-11-13

### Fixed

- release：add --rebuild for republishing the same Android version
- release：pin CFBundleVersion instead of appending a build number
- ci：find the installed exe by the name Tauri actually uses
- ci：pass the installer name to the windows install step
- release：let android-release rebuild an existing version from a ref
- ci：give windows-install-check the repository to talk to
- desktop：restore tauri::mobile_entry_point on run()

## [0.3.26111301] - 2026-11-13

- 从零重建：仓库里只剩新壳（网页 + Tauri 桌面/移动外壳），旧产品移出主线，保留在 tag `archive/harness-20261113` 与分支 `archive/harness-main`。
- 发版改为全手工：`auto-release.yml` 不再监听 CI，只有 `release.yml` 的 workflow_dispatch 能发版。

### Fixed

- release：restore CHANGELOG.md and gate it in CI

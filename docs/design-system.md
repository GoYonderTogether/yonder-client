# 设计系统

[样式变量](../packages/ui/tokens/src/tokens.css) 和 [JS 尺度](../packages/ui/tokens/src/scale.ts) 的对应关系由[测试](../packages/ui/tokens/src/scale.test.ts)核对。新增裸值见[检查器](../tools/check-ui-raw-values.mjs)。

优先让主 Bot 在当前对话完成操作，确需独立浏览或编辑时再增加页面。Bot 交互卡只承担提问或确认。移动端参照 iOS 手势和反馈，保证取消、返回自然。逐屏核对中英文、桌面宽窄窗和手机。

## 一、Tokens

### 字号

正文、行标题和常规按钮用 `text-body`，副标题、错误和小按钮用 `text-caption`，徽标与标签栏用 `text-micro`。页头、弹窗和空态标题用 `text-h3 font-semibold`。资料名与分区用 h2，登录与法律页用 h1，公开页主标题用 title，额度大数字用 display。

字重只写 `font-normal/medium/semibold/bold` 或 `var(--font-weight-*)`；深色主题自动减 40（360–660），写数字就跟不上。

### 界面大小

桌面浏览器和 Yonder macOS App 共用 `⌘+` / `⌘−`，每次调整 5 个百分点（50%–150%，默认 100%）。按 `⌘0` 恢复到 100%。界面大小不改变网页或 WebView 的原生缩放。
右上角显示当前百分比、减号、加号和重置，最后一次操作后 3 秒收起。设置页不提供选择器。
百分比分别保存在浏览器和 Mac App 的本地空间，不跨端同步。手机端和其他原生壳保持默认，不读取该偏好。

`--ui-scale` 让字号、间距、控件、行高等一起变化。阅读宽度（`--width-*`、`--side-panel-width`、
弹窗宽）和 2px 的 `--spacing-hair` 不参与缩放。新 token 写成 `calc(<基准>px * var(--ui-scale))`，
不在组件里再乘一次。JS 尺寸用 `iconPixels(size, uiScale)`；CSS 图标可用 `.icon-scaled`（`apps/web/src/index.css`）。

### 间距、尺寸与层级

页面和卡片由 `PageFrame`、`Card` 提供内边距。同一行的控件同档。`--spacing-hair` 只用于相邻列表行或标签图文之间。圆角随控件、卡片或面板类型选择。

内容宽度按用途选 form（身份与引导）、sheet（弹层与名片）、reading（设置、任务、聊天）、wide（群资料与预览）、max（公开页）。层级使用 sticky、dock、popover、overlay、toast，同层靠文档顺序或局部 `isolate`。

### 颜色

使用语义颜色，头像、记忆和媒体各有专用色。

**卡片和它所在的面对比，不和自己比。** 页面是白的，页面上的卡片就是灰的；列表列、侧栏是灰的（`.yonder-chrome`），里面的卡片就是白的。组件只读 `--color-bg-card`，由所在容器通过 `data-surface="chrome"` 决定用哪一半，所以同一个组件放进哪一列都自动对；页面和面板用 `--color-bg-page` 表示自己这一面的颜色（时间轴节点的镂空环用它）。`--color-bg-surface` 只留给浮在一切之上的面（对话框、菜单），它不进这个互换，因为浮层永远比底下那一层亮/暗一档。

规则的理由：浅色主题里白页配白卡，边界只能靠阴影，而阴影在小面积上几乎看不见（收藏、任务列表就是这样糊掉的）。灰卡落在白页上，边界是颜色本身。深色主题原本就是这个结构（页面 `#16161a`、卡片 `#232429`），浅色补上之后两个主题是同一种层次。

## 二、组件目录

| 场景         | 组件                                       | 包         | 主要 props                                                                                                                                     |
| ------------ | ------------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 按钮         | `Button`                                   | components | `variant` primary/secondary/ghost/danger/destructive/link（`destructive` 只给确认弹窗的提交键），`size` sm/md/lg，`loading`，`block`，`pill`   |
| 图标按钮     | `IconButton`                               | components | `aria-label` 必填，`size` sm/md                                                                                                                |
| 文字链接按钮 | `Button variant="link" size="sm"`          | components | 不再手写 `text-accent-text hover:underline`                                                                                                    |
| 卡片面       | `Card` + `CardHeader/Body/Footer`          | components | `variant` plain/raised/interactive                                                                                                             |
| 设置列表     | `ListGroup` + `ListRow`                    | components | 行：`leading` `title` `subtitle` `trailing` `chevron`；`static` 纯展示；`value` 当前值；`control` 放 `Switch`/`Checkbox`，整行是 label         |
| 会话列表     | `ConversationRow`                          | components | —                                                                                                                                              |
| 开关         | `Switch`                                   | components | 原生 checkbox + `role="switch"`；`busy`；用于立即生效的设置                                                                                    |
| 勾选         | `Checkbox`                                 | components | 需要点保存的选择                                                                                                                               |
| 分段         | `Segmented`                                | components | `size` sm（桌面工具栏 32）/ lg（列表顶部满宽胶囊）                                                                                             |
| 菜单         | `Menu`                                     | components | `label` `items`（id/label/icon/tone/disabled）`onSelect` `trigger`（渲染触发按钮）                                                             |
| 浮出面       | `MenuSurface`、`MENU_SURFACE`、`MENU_ITEM` | components | 补全、附件菜单等自定义内容的外壳；`Popover`/`Listbox` 已用它                                                                                   |
| 徽标         | `Badge`                                    | components | `tone` neutral/accent/danger；micro，圆角 xs                                                                                                   |
| 提示条       | `Banner`                                   | components | `tone` info/warning/danger，`icon`，`action`；一页一条                                                                                         |
| 行内错误     | `InlineError`                              | components | `onRetry` + `retryLabel`；`as="li"` 放进列表                                                                                                   |
| 加载         | `LoadingRow`、`Spinner`                    | components | `LoadingRow label`；`Spinner size` sm/md/lg，`label` 时是 status                                                                               |
| 空状态       | `EmptyState`                               | components | `variant` page（整屏）/ inline（列表里一行），`as="li"`，`action`                                                                              |
| 页面骨架     | `PageFrame`、`ListFrame`                   | shell      | `PageFrame width` form/sheet/reading/wide/full                                                                                                 |
| 页头         | `TopBar`                                   | shell      | 只经 `PageFrame`/`ListFrame` 用，页面不自己画                                                                                                  |
| 弹层         | `Overlay`                                  | shell      | `wide`，`size` small/wide/alert，`mobilePresentation` page/sheet，`footer` 按钮胶囊、无分隔线                                                  |
| 确认         | `ConfirmDialog`                            | shell      | `title`（问句，带对象）`body`（一句后果）`confirmLabel` `cancelLabel` `closeLabel` `onConfirm` `onCancel` `tone` danger/primary `busy` `error` |

组件不带文案：所有可见文字由调用方 `t()` 传入，`zh-CN` 和 `en` 都要有。

## 三、页面骨架

| 页面类型                                   | 骨架                     | 宽度                                |
| ------------------------------------------ | ------------------------ | ----------------------------------- |
| 标签页列表（消息、任务、记忆、「我」列表） | `ListFrame`              | 列宽（260–420）                     |
| 「我」的设置页、任务详情                   | `PageFrame`              | `reading` 680                       |
| 连接器这类需要横向空间的设置页             | `PageFrame`              | `wide` 880                          |
| 对话                                       | `PageFrame width="full"` | 消息列 680                          |
| 登录、找回密码、引导                       | `AuthFrame` 内一列       | `form` 400                          |
| 普通弹层（Bot 详情、成员名片、子弹层）     | `Overlay`                | `sheet` 560                         |
| 群资料、建群                               | `Overlay wide`           | `wide` 880                          |
| 公开页（定价、下载、法律）                 | `PublicLayout`           | 头尾 `max` 1024，正文 `reading` 680 |

页面不写外边距、不写 `max-w-[Npx]`，只选宽度。现有页面里和这张表不一致的（法律页 768、成员页手写头、setup 自己的 400 列）由页面整理时迁移。

## 四、页头

- 只有一个 `TopBar`：左（头像或返回，由 shell 决定）、中（当前打开的东西的名字，或 Segmented）、右（操作）。标签页根页面不写标签名。
- `Overlay` 头和 TopBar 同一个标题样式：`text-h3 font-semibold`。桌面右上角关闭是 `X` 20，手机页面式弹层左上角返回是 `ChevronLeft` 24。
- 返回、Esc、滑动退出、点遮罩走同一个出口。

## 五、对话框

- 桌面居中，`sheet` 560 或 `wide` 880，圆角 panel，阴影 lg。手机上对话框（确认、短表单）用 `mobilePresentation="sheet"` 从底部升起；内容多的弹层可以整页。
- 一张完整的卡片：标题、内容、按钮之间不画线，靠间距分层；表单类弹窗保留标题和右上角 X（`size` small/wide）。内容区新弹层一律 `padded`（20）；操作放 `footer`：靠右，间距 12，取消在左，主要或危险操作在右。
- `footer` 里的按钮一律胶囊（`--radius-full`，`Button pill`）：靠右的弹窗由 `Overlay` 的 footer 容器统一兜住旧调用点，新代码直接写 `pill`。
- 危险操作一律经 `ConfirmDialog`：不用 `window.confirm`，不用行内展开确认，不直接执行。失败原因用 `error` 显示在按钮上方。
- `ConfirmDialog` 是一个问题，不是表单：`Overlay size="alert"`，宽 `--dialog-width-alert` 360，高随内容，**不走桌面弹窗的方形最小高**，没有页头条、没有右上角 X、没有分隔线。自上而下居中：图标圆（danger 用 `TriangleAlert` + danger-subtle，primary 用 `Info`）、标题、后果一句、两个等宽按钮。
- 标题写成带对象的问句（`删除「周报」？`），不要和按钮同字（`删除` / `删除`）；正文只说后果（`删除后无法恢复。`）。取消在左，确认在右；不可撤销的确认用 `Button variant="destructive"`（实心 danger），普通确认（重启、继续）用 `tone="primary"`。
- 手机上固定 `mobilePresentation="sheet"` 从底部升起，退出走手柄、点遮罩、Esc；确认不整页。

## 详情窗格（桌面）

- 头部只有一行：标签（图标 + 标题 + ×）、收起（右上与左下两个直角）、分隔线、全部关闭（`X`，悬停提示带标签数）。没有「详情」标题行。
- 标签带类型图标（`SidePage.icon`，16px lucide）：文件 FileText/Image/Film/Music，会议 Mic，任务 ListChecks，目标 Target，计划 CalendarClock，群 Users，成员 UserRound，Bot Bot，技能 Sparkles。当前标签用 `--color-bg-selected` 加 medium 字重；非当前标签的 × 悬停或聚焦才显示；标签可收缩，放不下时出现下拉列表。
- 页面的操作（下载、编辑、删除、打开完整任务、来源状态）一律放进 `SidePageActions`，它渲染在标签行下、正文上，一行，没有内容就不占位。页面不在正文里自己摆操作行。
- 图片查看器例外：桌面顶部没有标签和张数，左侧上一张／下一张，右侧下载和关闭当前查看器；单张图不显示切换按钮。缩放控件独立一行。
- 删除、解散一类的按钮一律 `variant=danger`，点击走 `ConfirmDialog`。
- 桌面 Bot 私聊的 Bot 设置及子页不显示外层标签或关闭 ×。仅无返回键的根页显示侧栏收起图标；子页有返回键时，页头只显示返回和标题。附件、网页和录音窗格保留关闭 × 及各自的工具；关闭与收起不同，收起保留内容。窄窗覆盖部分对话时，聊天区的侧栏按钮仍然可用。

## 六、列表和分隔

- 设置项只用 `ListGroup` + `ListRow`。一个分组就是一张卡片，行之间用 `ListRow` 自带的虚线分隔，最后一行没有；卡片之间的间距就是分组之间的距离。
- 不写 `border-b` 贯穿整行的分隔，不在行外再画 `h-px`。
- 分组标题用 `ListGroup title`（caption medium tertiary），放在卡片上方。

## 七、错误、加载、空

| 状态     | 用                                    | 不用                                                  |
| -------- | ------------------------------------- | ----------------------------------------------------- |
| 局部失败 | `InlineError`（真实原因 + 可选重试）  | 复制 `text-caption text-danger` 的 `<p role="alert">` |
| 整页失败 | `EmptyState` + 重试按钮               | 空白页                                                |
| 加载中   | `LoadingRow`；按钮内用 `loading`      | 裸 `<p role="status">加载中</p>`、自己画的转圈        |
| 列表为空 | `EmptyState variant="inline" as="li"` | 灰字 `<p>`、禁用的 `ListRow`                          |
| 整屏为空 | `EmptyState`                          | 「以后这里会有什么」的说明                            |
| 持续提示 | `Banner`                              | 手写 `rounded bg-subtle px-4 py-2` 提示条             |

空态按所在容器选一种：整页内容为空、会话没有消息、桌面详情未选择时用 `page`；列表、设置分组、
搜索无结果和浮层里的分区用 `inline`。两种都保留本来就有的操作，不为了空态新增按钮。加载中、加载失败
和无权限独立处理，不以「暂无」替代；只有已确认没有数据，才展示空态。

应用级临时反馈由共享顶部提示展示。提示浮在内容区上方并避开窗口控件和手机安全区，同一时间显示一条，自动收起。提示不占页面布局、不接收指针事件或键盘焦点。需要用户继续的按钮放在对应的消息、授权卡、表单或错误页里。同一故障按事件去重，短暂断线和后台重试保持静默。

## 八、图标

- 通用图标只用 `lucide-react`。尺寸只有 `ICON_SIZE.sm/md/lg` = 16/20/24：行内和行首 16，控件里和关闭 20，返回箭头和手机标签栏 24。
- 描边 `ICON_STROKE.normal` 1.75，选中（标签栏当前项）`ICON_STROKE.selected` 2.1。
- 只有图标的按钮必须有 `aria-label`；装饰性图标 `aria-hidden`。
- 第三方品牌（微信、飞书、QQ 等）一律用官方正版图标，不用 lucide 的通用气泡、纸飞机之类代替，也不手绘仿制。来源按顺序取：该产品 App 自带的官方图标；许可允许的官方品牌矢量（如 simple-icons，CC0）。取得后放进对应包的资源目录，不写颜色值。

## 九、动效

| 场景                     | token                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------- |
| 颜色、hover、按下        | `--duration-fast` 120 + `--ease-standard`                                          |
| 元素进入、弹层出现       | `--duration-base` 200 + `--ease-decelerate`（`animate-pop-in`、`animate-fade-in`） |
| 元素退出                 | `--duration-fast` + `--ease-accelerate`                                            |
| 页面推入、底部面板       | `--duration-slow` 300（`animate-push-in`、`animate-sheet-up`）                     |
| 大块内容首次出现（少用） | `--duration-slower` 480                                                            |
| 跟手面板松手、进出       | `SPRING.panel`（`--spring-panel-*` 500/46），`GesturePanel` 已用                   |
| 分栏拖拽松手             | `SPRING.pane`（`--spring-pane-*` 1200/80，过阻尼不回弹）                           |
| 复制、点赞等反馈         | `--ease-feedback` + `--feedback-duration`                                          |
| 转圈                     | `animate-spinner`（800ms 线性）                                                    |

系统开了减少动态效果时 tokens 把时长设为 0，用 token 的动画自动关掉；写死时长的要自己加媒体查询，所以不要写死。

## 十、深色模式

- 只换 `data-theme`，组件不写 `dark:`、不写色值。
- 深色字重整体减 40，所以字重必须走 token。
- 深色和浅色是同一种层次：页面和卡片差一档，靠 `--color-bg-page` / `--color-bg-card` 这一对表达，深色只是往上加一档而不是往下压一档。浮层再亮一档（`bg-raised`），阴影只是辅助。
- 例外：`AmbientField` 着色器参数、App 图标色、`--color-switch-thumb` 两种主题相同，都在 tokens 或其组件里登记。

## 十一、小程序对应

小程序只共享 tokens（`generate-tokens.mjs` 生成）、`auth-presentation`、`chat-presentation`，组件是 Taro 重写。以后按下表对齐外观：

| 小程序 `components/ui.tsx` | 对应 Web                                           | 现在的差别                                |
| -------------------------- | -------------------------------------------------- | ----------------------------------------- |
| `Page`                     | `TopBar` + `PageFrame`                             | 标题左对齐、返回是字符 `‹`                |
| `Button`                   | `Button`                                           | 只有 48 高块级一种                        |
| `Field`                    | `TextField`                                        | 48 高，无聚焦样式                         |
| `Row`                      | `ListRow`                                          | 48 高，无细线，箭头是字符 `›`             |
| `State`                    | `LoadingRow` / `InlineError` / `EmptyState inline` | 一个组件合三态                            |
| `.mini-card`               | `Card` / `ListGroup`                               | 小程序还没跟 `--color-bg-card` 的对比规则 |
| `.mini-avatar`             | `Avatar`                                           | Bot 也是圆形，色固定                      |
| `.mini-badge`              | `Badge`                                            | 圆角全圆、body 字号                       |
| `Taro.showToast`           | 无（Web 没有 Toast）                               | —                                         |
| 字符 `× ↑ ✓`               | lucide `X` `ArrowUp` `Check`                       | 应改成 SVG                                |

禁用透明度小程序是 0.5，对齐时改成 `--opacity-disabled`。

## 十二、选中、长按与拖拽（一套规则）

同一个节点只有两种身份，二选一：

| 身份                 | 是什么                                                                        | 规则                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Chrome（界面件）** | 用户「操作」的东西：按钮、Tab、列表行、菜单行、页头、工具条、头像、徽标、底栏 | 不可选中文字、不弹 iOS 长按菜单（拷贝/查询/翻译）、图片不可拖动、无点击高亮、桌面端 `cursor: pointer` |
| **Content（内容）**  | 用户「读」或「复制」的东西：消息正文、Bot 回答、记忆文件、协议条款、报错原因  | 正常文本选择（`user-select: text`），长按可以选字                                                     |

规则写在 `packages/ui/tokens/src/selection.css`，web 与 yonder-admin 都只 import 它，组件里不再单独写 `select-none`。`[data-selectable]` 是内容侧的唯一显式开关：一个本来被判成界面的区域里放了值得复制的内容（邀请码、卡片里的错误详情）才用它。

触屏聊天记录由应用接管选字与长按，编辑框保留系统选区。双击从触点附近的词开始，拖动范围限于正文。按住正文只抬起当前气泡，完整预览和菜单要同时放进可视区。留白不响应，链接、附件、代码块和引用按各自内容提供操作。松手不再触发点击。外部网页在手机系统浏览器、桌面预览或网页新标签中打开，保留当前会话。

桌面主窗口顶部沿用现有标题栏高度，随界面缩放。各栏顶部的空白和静态标题都可拖窗，无需另加可见的标题栏。按到按钮、图标所属的控件、输入框、标签页或分栏手柄时，优先执行控件本身的操作。验收时在宽窗和窄窗分别从留白起拖，再点击按钮内的图标，确认只触发对应动作。

名词在这套东西里各有确切所指，改代码时按下面这几条术语找：

| 术语                                          | 指什么                                                                                                                                                                  | 在本项目的落点                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Long press / long-press**                   | 手指按住约 450–500ms 不移动；本项目的唯一长按实现是 `use-long-press.ts`（触屏、鼠标右键、键盘 ContextMenu/Shift+F10 同一套）                                            | `apps/web/src/pages/use-long-press.ts`                |
| **Context menu**                              | 长按/右键弹出的动作菜单。前端事件叫 `contextmenu`；菜单本身用 `role="menu"` + `role="menuitem"`                                                                         | `message-menu.tsx`、`@yonder/ui-components` 的 `Menu` |
| **Callout**（iOS 专有）                       | `-webkit-touch-callout`：iOS 长按文字弹出的「拷贝/查询/翻译」系统菜单。它不受 `user-select: none` 控制，必须单独关                                                      | `selection.css`                                       |
| **Text-selection loupe**（iOS 专有）          | 长按选字时出现的放大镜。只要允许选择就会出现，无法单独关闭                                                                                                              | 同上，选择开/关决定它                                 |
| **Image saving / data detectors**（iOS 专有） | 长按 `<img>` 弹出的「存储图像/拷贝照片」；`alt` 里的电话、地址、日期还会变成可点的检测链接。关法：`user-select:none` + `-webkit-touch-callout:none` + `draggable=false` | `Avatar` 的 `<img>`、`selection.css` 的 `img` 规则    |
| **`user-select`**                             | 标准属性，决定节点能否被选择；`none` 会让子节点默认也选不了                                                                                                             | `selection.css`                                       |
| **`-webkit-user-drag` / `draggable`**         | 桌面端把图片或链接拖出去；对图片一律关掉                                                                                                                                | 同上                                                  |
| **`-webkit-tap-highlight-color`**             | 手机点按瞬间盖上的灰色高亮块。只在界面件上透明化，内容区保留（选中文字时有用）                                                                                          | `selection.css`                                       |
| **`touch-action: manipulation`**              | 关掉双击缩放和 300ms 点击延迟，让长按更快按到我们自己的 450ms 阈值                                                                                                      | `sender-avatar.tsx`、`conversation-agent-header.tsx`  |
| **Pointer events**                            | `pointerdown/move/up` 统一了触摸、笔和鼠标；也带 `pointerType`（`touch`/`pen`/`mouse`），可用于只在触屏上生效的规则                                                     | `use-long-press.ts`                                   |
| **`@media (pointer: coarse)`**                | 触屏设备判定（手机、平板），比看 UA 更可靠；`(hover: hover)` 才是鼠标                                                                                                   | 消息气泡的例外规则                                    |
| **WAI-ARIA menu pattern**                     | 菜单要 `role="menu"`、行 `role="menuitem"`、Esc 关闭、方向键移动、`aria-haspopup` 标在触发器上、关闭后焦点回到触发处                                                    | `message-menu.tsx` 的键盘处理                         |
| **Selection semantics**                       | 「选择模式」：列表里多选转发（长按进入、每行带勾选框），本项目叫 `message-selection`，与文本选择无关                                                                    | `message-selection.tsx`                               |

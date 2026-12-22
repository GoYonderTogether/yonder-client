# Yonder 客户端架构

Web 组装页面和设备桥。壳决定导航，宽度决定分栏。新增入口先定义[返回路径](navigation.md)、冷启动和失效行为。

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

页面通过 UI data hooks 读写，消息和实时事件依协议。历史先显示本账号快照，再按版本和游标合并。媒体按账号、原件、版本和规格隔离。草稿、未发附件与发件箱须能跨崩溃恢复，退出和切账号不可串读。

界面复用[设计系统](design-system.md)。加载、未授权、失败与无数据分开。聊天里只展示真实可恢复的错误。用户价格来自公开接口，禁止硬编码。构建与测试入口见 [package.json](../package.json)，发布见[操作手册](operations/release.md)。

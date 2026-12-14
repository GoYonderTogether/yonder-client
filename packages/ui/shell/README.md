# @yonder/ui-shell

第三层布局骨架：接收列表、详情和设置内容，负责位置、顶栏、导航层级与手势呈现，不读取业务数据。

## 布局和平台

容器宽度决定面板是否并排，宿主交互类型决定使用桌面侧栏还是手机底栏。应用通过 `desktop` 传入集中平台判断；桌面浏览器和桌面 Tauri 缩窄后仍是桌面界面。

断点与紧凑桌面行为见[布局测试](src/responsive/layout-mode.test.ts)。

列表是根页面；详情从右进入、向右返回。“我”的根层由头像打开，从左进入、向左退出；具体设置页逐层从右进入、向右返回。展开时保留所需父页面，覆盖中的底层不可交互。

## 返回与手势

见[系统返回测试](src/navigation/system-back.test.ts)和[手势测试](src/navigation/back-gesture.test.ts)。

URL 和浏览器历史仍由应用的 React Router 管理；骨架只调用传入的返回动作，不创建第二套 URL 路由。已知父历史通过 pop 返回，刷新深链没有已知父历史时 replace 到语义父级。

手机详情页共用 `GesturePanel`。横向拖动从按下位置计算，露出的页面应与点返回到达的页面一致。松手后按剩余距离和速度收尾。短拖、取消和未保存编辑拦截时留在原页，纵向滚动和输入控件保持可用。已提交的浏览器历史返回不通过反向拖动撤销。

整体分层见 [docs/architecture.md](../../../docs/architecture.md)。

## 分层约定

- 页面通过 `ListFrame` / `PageFrame` 使用骨架提供的顶栏与外边距；宽度怎么选见 `docs/design-system.md`。
- 共用 `useDismiss` 处理 Esc，不在功能页重复监听。
- 新页面同时登记路由和应用装配。

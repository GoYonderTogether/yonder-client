# @yonder/ui-shell

宽度决定分栏，宿主决定导航，桌面窄窗仍用侧栏。应用掌管历史，避免双路由。已知父页用 pop，刷新深链用 replace。侧滑露出的页面须与返回一致，短拖、取消或未保存拦截时留原页。见[手势测试](src/navigation/back-gesture.test.ts)。

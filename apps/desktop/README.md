# @yonder/desktop（Tauri 2 壳）

Build `@yonder/web` first. Tauri bundles `../web/dist`. Keep `dev.yonder.desktop` on desktop and `net.yonderbot.app` on mobile because signing depends on them. CI injects release versions and Android `YYMMDDNN`, then removes temporary signing material. [Desktop signing](../../docs/operations/release.md#desktop-operating-system-signing).

After each Tauri init rerun `prepare-ios.mjs` or `prepare-android.mjs`. iOS rejects icon alpha (90717). Distribution push needs `YONDER_IOS_PUSH=1` and a push profile. Android needs matching Firebase config, Gradle mirrors and IME resize. Missing keystore leaves releases unsigned.

## 授权与恢复

系统决定通知权限，未读和静音跨端共享。Mac 和 iPhone 连接器按目标设备授权，断开即停止访问，系统权限另管。Mac 登录项由用户控制，升级保留原状态。Windows 关窗默认退出，录音或上传时保留托盘操作。重启后仅有已存音频的录音可在恢复期内续录。

## 桌面托盘

右键单击 macOS 菜单栏或 Windows 通知区域的 Yonder 图标，可检查更新或退出应用。按 Esc 或点窗口外收起菜单。左键打开本机任务，录音期间左键返回录音。Windows 可能把图标放在任务栏的隐藏图标区。

## 真机调试

用 rustup 1.99.0、`IOS_SIGNING_STYLE=development node prepare-ios.mjs` 和 `npx tauri ios build --debug --target aarch64 --export-method debugging`。Xcode 自动选含 UDID 的开发描述文件，不动分发签名。直接 xcodebuild 缺 Tauri CLI 状态。锁屏可安装，启动报错 7 时解锁重试。

本机验证过 Mac 临时签名及 iPhone 17 Pro（iOS/Xcode 27.2）离线首页 0.3.26111302，30 秒后 PID 不变。Android、Windows 和移动分发构建仍由 CI 验证。

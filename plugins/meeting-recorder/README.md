# Meeting recorder (M1)

独立于聊天短语音。桌面 CPAL、移动端原生后台采集，每 4 秒保存 PCM16 WAV。

## 采集与归属

仅主窗口先设定当前账号；`ownerId` 仅作本机隔离，不能鉴权。换号先停旧录音、暂停旧队列，文件不转移。

Android 上用户点开始或继续时，主窗口调用 `request_microphone`，该命令只返回授权结果。授权后核对当前账号、操作和续录时限，再执行一次原操作。原生采集前复核麦克风权限。自动恢复不申请权限。

录音不申请通知权限，也不检查通知开关。界面可见时启动服务，立即携带录音通知进入麦克风前台服务。系统可隐藏通知，应用内仍可结束录音。只有服务启动或提升失败且界面仍可见时才改用本次前台录音（`foregroundOnly`），提示保持应用在前台。离开时保存已有片段并标记 `foreground_only_backgrounded`，返回后由用户选择是否续录。采集、归属或存储错误直接报告。

录音期间在系统设置撤销应用通知权限，Android 可能终止整个进程。重开只恢复已落盘的片段，标记中断，不自动开麦。用户可在原有 10 分钟窗口内继续同一条录音。终止前尚未保存的尾段和中断期间的声音无法补回。

优先可确认的内置麦，否则沿用系统输入。外接失联尝试回退并续写原笔记，重连不抢回；漏音无法补齐，失败保留已有片段。提示按恢复、连续约 10 秒全零、已回退排序。静音也会触发，不能据此停录或切麦；权限、计时、转写均不能证明收音。

头像绑定录音原会话，不等加载，归属不明用经典头像，不传备份设备。仅取固定域公开图片，无凭据、无跳转，校验归属和哈希，限 2 MiB、5 秒；方形 JPEG ≤64×64、1900 字节，不写入录音。

iOS 实时活动需签名的 `RecordingWidget.appex`、独立描述文件及 `NSSupportsLiveActivities`，回跳、暂停、结束须真机验证。

## 保存与恢复

WAV 同步后原子改名再写索引，恢复扫描独立文件以补索引。保存失败立即停录，保留已存音频。暂停或明确退出保存尾段；强杀重开标记中断，不自动开麦，符合条件可手动续录。

M2 桌面原生队列已支持关窗保活、退出重开补传。正常结束且开始已绑定会话才自动排队，中断或未绑定旧记录须用户选择。凭据仅驻内存，限 HTTPS 或回环 HTTP，401 等重新认证。移动端提交须等 WebView 恢复。

设备识别不阻塞录音，不扩大同步或读取授权。模型须完整校验，输入 16 kHz 单声道 PCM16；仅预览确认句，退出可能丢失未同步预览，提交失败接续未确认音频。

## 验收

隔离、关闭音频输入的 Android 13+ 模拟器安装 `:tauri-plugin-meeting-recorder:assembleDebugAndroidTest` 的测试包。通过 `am instrument -w -e capture <场景>-no-audio-emulator net.yonder.meetingrecorder.test/net.yonder.meetingrecorder.RecordingStoreTest` 运行。仅对测试包设置权限。通知仅在 `notification-allowed` 允许，其余关闭。麦克风默认允许，`microphone-denied` 和 `microphone-request` 预先撤销，后者在系统弹窗中授权。用 `notification-denied` 验证后台仍写入片段，用 `service-denied` 注入服务启动失败并验证离开前台保留片段。模拟器不能验证卓易通收音。

在 `notification-allowed` 首段写完后从系统设置关闭测试包通知。若系统终止进程，保留测试包数据，在续录窗口内运行 `notification-recovery`，加 `-e probeOwner probe-<本次测试的 UUID>`，检查中断状态、主动续录、录音 ID 及原 WAV 字节。

`../../scripts/native-meeting-test/run.py` 须经本次授权后真麦关窗、读回持久段，拒权如实失败，样本留私有目录。`run-upload.py` 用合成片段，日志屏蔽凭据。`ios/Tests/RecordingStoreCheck.swift` 仅验证合成存储恢复。强杀或合成测试不能证明断电零丢失、锁屏或两小时录音。

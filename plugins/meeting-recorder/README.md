# Meeting recorder (M1)

独立的原生录音插件，与聊天短语音按钮分开。桌面通过 CPAL 采集，原生线程保存 4 秒 PCM16 WAV。移动端由 Swift/Kotlin 持有原生采集与后台生命周期。

## 麦克风切换与异常提示

新录音优先选择能确认的内置麦克风，无法确认时沿用系统输入。用户可手动选择外接麦克风。外接输入失联后，采集器尝试用内置麦克风继续写入同一笔记。已切回内置时，耳机重新上线不会自动抢走输入。切换耗时取决于硬件和系统，已经漏掉的声音无法事后补齐。恢复失败时按中断处理，保留已保存的片段。

在 `get_state` 返回的当前录音状态中读取以下可选字段。旧宿主缺少字段时保留原行为。暂停、结束和换账号后不显示上一次的异常。

| 字段              | 何时显示                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `inputRecovering` | 输入正在恢复或切换，等待采集稳定                                                                 |
| `audioSilent`     | 连续约 10 秒收到全零音频，提醒检查麦克风。正常静音操作也可能触发此提示，不因此切换设备或中止录音 |
| `inputFallback`   | 外接输入已经切回机身，手动重选或新建录音后清除                                                   |

UI 先显示恢复状态，其次是无声提示，最后是回退结果。转写是否出字不参与收音判定。计时器和麦克风权限都不能单独证明正在收到声音。

iOS 的锁屏和灵动岛需要主应用包含 `RecordingWidget.appex` 并开启 `NSSupportsLiveActivities`。通过 `ios-release.yml` 验收此能力时，对当前应用选择 `require_recording_widget=true`。工作流可用独立的 `IOS_RECORDING_PROVISIONING_PROFILE_BASE64`，或从 App Store Connect 只读查找与扩展、团队、发行证书匹配的描述文件。缺少匹配文件时普通构建会在摘要中告警，严格构建会失败。检查归档和导出包后，仍需在系统允许实时活动的设备上验证点击返回、暂停和结束。

`ownerId` 是当前 `person.id` 对应的本机归属键，**不是服务端鉴权凭据**。只有主窗口可以调用，先 `set_owner` 再操作；命令的 owner 必须匹配已激活账号。账号变更先停止旧录音；磁盘中的旧文件不转移到新账号。

## 录音中的 Bot 头像

按照录音保存的 `conversationId` 查找本人和 Bot 的单聊。切换聊天时保留原 Bot 的头像。开始采集不等待头像。iOS 实时活动和 Android 通知先用随包的经典头像，收到自定义缩略图后更新。头像加载失败、会话归属无法确认时使用经典头像。备份设备不接收主设备的头像。

- 移动端 `read_avatar({ownerId,recordingId,conversationId,avatarPath})` 只读取固定图片域名下按内容哈希命名的公开头像。请求不带账号凭据，不跟随跳转，限 2 MiB 和 5 秒。读取前后检查录音归属，并校验内容哈希。
- 移动端 `set_avatar({ownerId,recordingId,conversationId,avatar})` 只更新匹配的当前录音。传入不超过 64 × 64 像素、1900 字节的正方形 JPEG 字节数组，空数组恢复经典头像。缩略图不写入录音文件，系统展示不需要原图地址或聊天内容。

## 命令

命令前缀为 `plugin:meeting-recorder|`，参数为 camelCase：

- `set_owner({ownerId: string | null})`、`get_state({ownerId})`。
- `start({ownerId,title,conversationId?})`、`stop({ownerId,recordingId})`。
- 当录音状态的 `inputSelectionSupported` 为 `true` 时，`list_inputs({ownerId,recordingId})` 查询可选麦克风 `inputs`（每项含 `id` 和 `label`）及 `currentId`。`set_input({ownerId,recordingId,inputId})` 为同一条录音选择麦克风，返回更新后的录音状态。设备 ID 由当前宿主提供。
- `read_audio({ownerId,recordingId,segmentIndex})` 返回单段 WAV 的二进制 `ArrayBuffer`。
- `start` 可附 `conversationId`，在桌面、iOS 和 Android 开始录制时持久绑定 Bot 会话。缺少此字段的旧录音仍可读取，保持原有绑定状态。
- 桌面 `configure_upload({ownerId,baseUrl,accessToken})` 仅在内存提供当前访问凭据；只允许 HTTPS 或 loopback HTTP，不接受 URL 凭据、查询或 fragment。
- `get_upload_jobs({ownerId})` 查看本机队列；`queue_upload({ownerId,recordingId,conversationId})` 显式整理旧记录/中断记录或重排失败上传。移动端本轮不调用这三个桌面上传命令。

录音控制还提供 `pause({ownerId,recordingId})` 和 `resume({ownerId,recordingId})`。暂停保存当前片段，继续沿用同一录音。录音中断后，符合续录条件的笔记也可继续。状态返回 `{supported,activeId,audioLevel,paused,pauseSupported,inputSelectionSupported,recordings}`。`audioLevel` 是最近采集缓冲区的峰值振幅，范围 0–1，空闲或暂停时为 0。记录包含 `id,ownerId,title,state,startedAt,endedAt,durationMs,savedDurationMs,sampleRate,channels,segments,error`；时间戳是 Unix 毫秒，`state` 为 `recording|ended|interrupted`，片段为 `{index,durationMs,byteLength}`。

原生采集、保存与队列不依赖页面存活。录音中关闭桌面窗口会隐藏而非退出，录音时出现最小托盘入口可打开、结束或退出。明确退出先保存尾段；强杀/异常重启后读取记录将其标为 `interrupted`，不会重新打开麦克风或续录。

音频先写临时文件、同步、原子改名，再保存索引；macOS 额外使用 `F_FULLFSYNC` 请求存储设备刷新缓存。恢复扫描独立 WAV，处理“音频已保存而索引未更新”的窗口。保存失败立即结束采集并返回错误，已有 WAV 不删除。断电尾部损失仍须各端实际验证，不能从这些调用推导零丢失。

## 隔离检查

使用已配置网络的 Cargo；`--target-dir` 可指向现有 Tauri 产物缓存以复用编译。测试创建自己的临时目录，不用生产账号、系统钥匙串或已有会议录音。

```sh
cargo test --manifest-path plugins/meeting-recorder/Cargo.toml
cargo build --manifest-path plugins/meeting-recorder/Cargo.toml --example recorder_probe
```

示例 `recorder_probe fixture PRIVATE_DIRECTORY` 每 4 秒写一次明确标注的合成 PCM，外部强杀后用 `recorder_probe inspect PRIVATE_DIRECTORY` 恢复并验证每段 WAV。合成输入只存在于此示例，验证持久保存/恢复，不代表真实麦克风或断电验收。

`recorder_probe capture PRIVATE_DIRECTORY SECONDS` 使用真实默认麦克风（1～7200 秒），不修改权限；拒绝或未授权时应报告真实失败。启动之前确保用户已授权录制本次测试样本。

隐藏原生 IPC 试验 App 位于 `scripts/native-meeting-test/`：

```sh
cargo build --manifest-path scripts/native-meeting-test/Cargo.toml
NATIVE_MEETING_TEST_ROOT=/private/tmp/yonder-native-meeting-qa PATH_TO_NATIVE_MEETING_TEST
```

通过 stdin 按行发送 JSON，例如：

```json
{
	"id": "1",
	"op": "eval",
	"source": "window.__TAURI_INTERNALS__.invoke('plugin:meeting-recorder|set_owner',{ownerId:'qa_native'})"
}
```

支持 `eval`、`inspect`、`close`、`quit`。窗口默认隐藏，不激活用户应用、不输入键鼠、不改 TCC。用真实麦克风 `start` 后发送 `close`、等待持久段、再 `get_state/read_audio/stop`，才是原生窗口关闭后的实际采集证据；无权限时原样保留失败，不替换成合成音频。

重复执行完整的隐藏宿主回归：

```sh
python3 scripts/native-meeting-test/run.py --binary PATH_TO_NATIVE_MEETING_TEST --root PRIVATE_QA_PARENT
```

每次在给定私有目录下新建 `native-meeting-*` 子目录，保留 `report.json`、`transcript.json` 和验证用 WAV。检查真实 ready、后台录音、读取单段、结束、账号隔离、新 ID、强杀和重开恢复；finally 只清理本次进程。转储不包含音频 base64，真实样本留在私有 WAV 中。报告明确不覆盖实际断电、系统休眠/锁屏、2 小时和其他平台。

M2 桌面上传由原生线程与持久队列负责，不依赖 WebView 定时器。正常结束且开始时已绑定会话的录音自动创建云端记录、按服务端确认补传原始 WAV、提交处理。中断记录和无会话的旧记录仅在用户显式选择后排队。关闭窗口时若仍录音或有待上传任务则隐藏保活；明确退出允许中断队列，重开后补传，不续录。托盘与实际采集/上传状态同步。

上传会话凭据只在内存；切账号暂停旧队列，401 等待重新认证，新的会话可恢复上次进程留下的认证暂停状态。队列文件不保存 token。原生 HTTP 复用主壳已有的 reqwest/rustls + ring；云端转写/总结仍在服务端完成，原生层没有供应商凭据或模型调用。

隐藏宿主的 `run-upload.py` 接受明确合成 QA 的分段目录和私有认证 JSON，验证关窗后实际原生上传、真实处理、结果关联和重开后的同一任务；不会打开麦克风。`configure_upload` 的验收请求源码自动从 transcript 中屏蔽，不将 token 记入日志。

iOS 和 Android 由原生采集在后台分段落盘，恢复时保留已保存的片段。正常停止后由应用在 WebView 可运行时自动提交，系统挂起 WebView 时等恢复后提交。原生桌面队列独立于 WebView 运行。

移动端存储检查：

```sh
swiftc plugins/meeting-recorder/ios/Sources/RecordingStore.swift plugins/meeting-recorder/ios/Tests/RecordingStoreCheck.swift -o /tmp/yonder-meeting-store-check
/tmp/yonder-meeting-store-check
```

这是合成 PCM 的保存/恢复检查，不代表 iOS 真机麦克风、锁屏或断电证据。Android 对应检查位于插件 `android/src/androidTest/`，需要隔离模拟器或真机执行。

## 设备转写

原生端登录后，录音状态观察器在设备允许时检查本地资源。模型数据缓存在应用缓存目录的 `device-models` 下，独立于录音和应用包。应用固定资源版本、散列、字节数和解包白名单。两个来源都无法使用时延迟重试，禁止用部分下载启动引擎。构建使用的原生依赖见 `engine/stage.mjs`，许可文本在 `apps/web/public/licenses/speech/`。

手机和桌面可用单线程流式识别。资源允许的桌面还可异步处理本机音频片段。主窗口先用 `edge_status` 检查本机能力，用同一账号和读取器标识依次执行 `edge_start`、`edge_feed`、`edge_stop`。输入为带录音时间位置的 16 kHz 单声道 PCM16。桌面批处理使用 `edge_transcribe`。没有识别器时原音仍写入原有分片。关闭实时字幕、暂停、换账号或中断时，读取器与原音分别收尾。

预览只保存已确认句的时间与文本。设备提交失败时，按会话支持的转写方式接续未确认的音频。应用退出可能丢失未同步的本地预览，录音文件按原有策略保存和同步。开始录音不会等待模型就绪。本机识别本身不改变原始录音的同步范围，也不会授权其他设备来读取录音。

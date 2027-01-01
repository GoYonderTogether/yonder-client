# 小未跨平台无图形客户端（`@yonder/headless`）

适用于 Linux 服务器、无头容器，以及希望以纯 CLI 方式接入小未远程控制的 macOS / Windows 设备。零第三方运行时依赖（仅需 Node.js >= 22）。

## 功能

- **永久在线**：连接 `/v1/realtime` 长连接，自动心跳、断线重连与刷新令牌轮换（`x-yonder-client: shell`）。
- **修改文件**（`--file-tools`）允许创建、编辑、可恢复删除和还原，需要同一设备已有整机文件读取授权。新建时如目标已存在，原文件保持不变。
- **读取与回传**（`--file-tools --read-files`）经确认后允许浏览目录、按文件名或内容搜索、分行读取文本，并按任务回传原件。范围覆盖当前系统账号有权访问的文件。
- **终端工具**：完整支持 `shell`（前台/后台、超时、工作目录）与 `shell_job`（`list`/`status`/`log`/`wait`/`write`/`kill`）。

编辑原文件时，客户端在同一目录准备新内容，复核原文件版本后再替换。文件在编辑期间发生变化时会返回冲突，请重新读取。只读文件、符号链接和有多个硬链接的文件不支持原地编辑。中途离线时，请先核对当前文件内容再决定是否重试。

文本读取支持按行翻页，单页最多 64 KiB，单个文件最多 32 MiB。搜索使用 JavaScript 正则表达式，默认跳过隐藏项和部分构建目录。搜索范围可能包含 `.gitignore` 中的文件，请按需限定目录。原件回传仅支持非空的普通文件，最大 50 MiB。恢复删除的文件需要保留删除回执中的 `recoveryId`，同名文件已存在时请先移开。

## 终端执行环境

macOS 和 Linux 在当前 Node 安装前缀下找到官方 npm 安装的 Codex 时，普通 Shell 作业优先通过本机 `codex exec-server` 运行。也可用 `YONDER_CODEX_CLI` 指定 CLI 可执行文件的绝对路径。该进程只负责本机命令执行，无需另开模型会话。一个终端运行器可在多个作业间复用进程，各作业有自己的工作目录、输出与退出码。

Windows、需要写入标准输入并发送 EOF 的交互作业，以及没有可用 Codex 的设备继续使用原生 Shell。命令发出后若连接中断，不会改用另一个执行器重复运行。请先核对作业结果和目标文件。

## 快速使用

首次登记文件读写时，同时传入 `--read-files` 和 `--file-tools`，按提示输入 `YES`。即使设备已有整机读取授权，也要在本次登录时确认，客户端才会提供读取、搜索和原件回传。仅传 `--file-tools` 不会补授读取权限，升级旧配置也不会自动开启这些功能。

```bash
node apps/headless/src/cli.mjs login --server https://yonderbot.net --name my-linux-box --read-files --file-tools
node apps/headless/src/cli.mjs start
```

只需终端时，将示例中的两个文件参数换成 `--terminal`。它允许以当前系统账号运行任意命令，命令本身也能访问该账号可用的文件。

按提示输入密码，或留空选择短信登录。短信登录需先确认同意条款，才会请求验证码。已有配置时先用 `node apps/headless/src/cli.mjs logout` 退出当前会话。

查看状态或生成 `systemd` / `launchd` / Windows 任务计划配置：

```bash
node apps/headless/src/cli.mjs status
node apps/headless/src/cli.mjs install-service
```

### 可选的本机模型中转

默认关闭。仅在已登录的专用设备上给启动进程设置 `YONDER_HEADLESS_MODEL_CONFIG`，值为独立 JSON 文件的绝对路径。仅信任本机配置的 Unix 套接字，限制其父目录和配置文件的写入权限。服务地址须与登录配置一致，支持 HTTPS 或本机 `http://127.0.0.1:端口`。示例中的设备、端点和模型须改为实际授权值。

```json
{
	"serverUrl": "https://example.invalid",
	"deviceId": "dev_example",
	"socketPath": "/run/model/relay.sock",
	"endpoints": [
		{
			"endpointId": "00000000-0000-4000-8000-000000000001",
			"revision": 1,
			"name": "个人订阅 1",
			"models": [{ "id": "example-model", "efforts": ["low", "medium", "high"] }]
		}
	]
}
```

每份授权固定一个 UUID 端点和一个模型，授权变化时增加 revision。重连后校验当前设备、同步模型并声明在线。同步会替换该设备的设备同步清单，同一设备只运行一个同步进程。检测到清单外的同设备端点时停止同步，保留原有配置。初始化失败会在后续心跳重试，不改变终端或文件权限。修改配置或取消环境变量后需重启进程。停用后已有供应商会显示离线。

独立服务通过 Unix 套接字提供 HTTP `POST /v1/responses`，校验端点、版本、模型和请求内容，并负责凭据、续期与脱敏。请求使用 Responses JSON（`stream: true`、`store: false`）。响应为 SSE。客户端保持完整事件，首段立即发送，此后约每 64 毫秒或接近单片 64 KiB 时刷新，整条流最多 2 MiB。只有 `response.completed` 或明确到达 `max_output_tokens` 的 `response.incomplete` 才可补发 `[DONE]`。流提前断开须报告失败，取消时终止上游请求。

设备在 `provider.relay.ready` 的对应端点声明 `streamIdle: true`。仅当网关在 chat 请求中也带回这个字段时，`expiresAt` 用于拒绝过期的启动请求，之后按流进度维护 300 秒空闲计时，取消 2,048 片的总数限制。旧网关或旧设备仍按原期限和片数处理。发现请求继续遵守原期限。

设备在线只代表中转已连接。若要在设备模型不可用时自动转到小未，请在自动回退设置里确认允许设备转云。额外余额单独授权。

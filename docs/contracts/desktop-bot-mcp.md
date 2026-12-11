# 桌面 Bot MCP

本机 AI 可使用当前登录的 Yonder 账号与 Bot 私聊。消息和 Bot 回复进入 Yonder 的正常会话，并沿用账号的聊天权限、试聊和计费规则。

## 接入

1. 在 Yonder 桌面端登录，打开「设置 → 通用 → 本地 Bot MCP」。服务默认关闭，开关按 Yonder 账号保留。
2. macOS 上，同一系统用户的本机 AI 可按 `yonder-device-diagnostics` Skill 执行 `yonder-device-mcp list` 或 `yonder-device-mcp call`。CLI 自动连接 `/tmp/yonder-mcp-<uid>/desktop.sock`，已有 stdio 管理入口的 MCP 客户端可启动 `yonder-device-mcp stdio`。建立连接时由 macOS 校验调用进程的系统用户，无需复制配置。关闭服务、退出账号或 App 时停止监听，再次开启后 CLI 会重新发现连接。
3. 使用原有 **Streamable HTTP** 接口的客户端仍填写配置中的 `url` 和 `Authorization` 请求头。该接口的令牌只在这次服务运行期间有效。

服务监听固定地址 `http://127.0.0.1:45973/mcp`。端口被占用时，开启会失败。带浏览器 `Origin` 的请求会被拒绝。MCP 配置包含能够代表当前用户调用工具的本机令牌，请交给信任的本机客户端。 [MCP Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

## 使用说明内嵌在协议里

同一个手册按三种方式给出，客户端支持任意一种即可读到：

- `initialize` 的 `instructions`（标准字段）；
- `resources/list` 里的 `yonder://guide`（`text/markdown`），用 `resources/read` 读取；
- 无参工具 `get_guide`，返回 `{ version: "2", guide: "…" }`。

三种内容逐字一致，说明派发子任务的流程、如何按备注挑模型，以及禁止事项。不需要另装 Skill。

## 工具

| 工具                        | 参数                                                                                                                        | 结果                                                                                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_guide`                 | `{}`                                                                                                                        | 完整使用手册，与 `yonder://guide` 相同。                                                                                                                                                                                                                                    |
| `list_bots`                 | `{}`                                                                                                                        | 当前账号的 Bot 私聊目标：`botId`、`handle`、`displayName`、`isOwned`、`conversationId`。发送时仍按 Yonder 聊天权限检查。                                                                                                                                                    |
| `list_conversations`        | `botId?`、`includeTaskSessions?`（默认 true）、`limit?`（1..100，默认 30）                                                  | 自有 Bot 私聊与本人任务会话，按最近活跃倒序。真人私聊、群聊、访客会话与已关闭会话不出现。                                                                                                                                                                                   |
| `get_conversation_messages` | `conversationId`、`before?`／`after?`（互斥）、`limit?`                                                                     | 分页读历史；请求固定带 `markRead=false`，不会清零主人的未读。                                                                                                                                                                                                               |
| `send_message`              | `botId`、`message`                                                                                                          | 向一个 Bot 发送纯文本，返回 `messageId`、`conversationId` 和 `status: "sent"`。`botId` 接受列表中的 ID 或带 `@` 的 Bot 公开号。文本最多 32,000 UTF-8 字节。                                                                                                                 |
| `get_reply`                 | `messageId`、`conversationId?`                                                                                              | 返回 `pending`、`completed`、`failed` 或 `cancelled`，主回复文本在 `reply` 中。带上 `conversationId` 后，Yonder 重启前发出的消息也能查到。                                                                                                                                  |
| `list_models`               | `includeOffline?`、`includePlatform?`、`providerId?`、`choiceIds?`、`noteMode?`                                             | 模型清单：`choiceId`、`efforts`、`deviceStatus`，以及每个供应商和每个模型一一对应的备注。`noteMode` 默认 `auto`：≤20 个模型或指定了 `providerId`／`choiceIds` 时返回完整备注，否则模型备注截到 120 字并标 `noteTruncated`；`brief` 截到 100 字；`full` 全量。永远不含密钥。 |
| `update_model_notes`        | `items`（1..50 条，每条 `targetKind`、`id`、`mode`、`note?`、`separator?`）                                                 | 一次事务内 `replace`／`append`／`clear` 多条供应商或模型备注，直接生效。单条（含 append 拼接后）最多 500 字符，疑似密钥的文本被拒绝。                                                                                                                                       |
| `dispatch_subtask`          | `title`、`instruction`，可选 `botId`、`conversationId`、`context`、`mode`、`model`、`effort`、`sourceClient`、`clientNonce` | 直接派发一个子任务，落入全端共享的任务列表。`mode` 默认 `background`，立即返回 `taskId`；`auto` 等前台窗口。返回 `taskId`、`itemId`、`modelChoice`、`thinkingEffort`、`sourceClient`。                                                                                      |
| `list_tasks`                | `botId?`、`state?`、`source?`、`sourceClient?`、`includeArchived?`、`cursor?`、`limit?`                                     | 当前账号的全部任务与事项，所有客户端派发的都在内，最新在前。                                                                                                                                                                                                                |
| `get_task`                  | `taskId`                                                                                                                    | 单个任务：状态、步骤、进度、当前工具、结论、失败原因，以及派发时的 `modelChoice`、`thinkingEffort`、`sourceClient`。                                                                                                                                                        |
| `manage_task`               | `action`（`pause`／`resume`／`cancel`／`update`／`detail`）、`taskId`、`instruction?`、`strategy?`、`query?`                | 暂停、继续、取消、改要求，或按关键词搜索任务记录（不调用模型）。                                                                                                                                                                                                            |
| `list_capabilities`         | `{}`                                                                                                                        | 当前账号的在线设备与已授权连接器（名称、类型、状态），只有元信息，不含文件、日程或消息内容。                                                                                                                                                                                |

例如先调用 `send_message`。

```json
{
	"botId": "@examplebot",
	"message": "请简要说明你能帮我做哪些事。"
}
```

随后用 `get_reply` 查询回执中的 `messageId`。收到 `pending` 时继续查该 ID。`completed` 表示对应的运行已结束。若 Yonder 将跟进合入上一轮，该回执可能没有独立的回复文本。

## 隐私边界

- 不提供任何记忆接口：没有 `/v1/memory/*` 路由、记忆资源或 `memory` 工具，设置页也没有“允许 MCP 读记忆”的开关。
- `dispatch_subtask` 派发的任务（`parent_run_id IS NULL`）运行时不注入主人私人记忆、也没有记忆工具；它在任务列表里正常显示进度和结论，但不往聊天窗发唤醒气泡，也不产生未读红点。
- 不提供明文密钥：任何工具都不接受 `apiKey`，备注里疑似密钥的文本会被拒绝。

## 访问和限流

- 服务只接收 Bot 标识，并根据当前账号的认证会话解析 Bot 私聊。群聊、真人私聊、系统会话和仅供旁听的访客会话均不属于可发目标，也不出现在 `list_conversations` 里。
- 用 `@` 公开号首次联系外部 Bot 时，Yonder 沿用正常的访客会话入口和服务器权限。需要审批或付费确认时，到 Yonder 处理。
- 对同一 Bot，每两次获准的 MCP 发送至少间隔 1 秒。所有本机 MCP 客户端共用这项限制，Bot ID 与同一 Bot 的公开号也共用。不同 Bot 可以并发发送。
- 回复通过原消息与 Bot 运行记录匹配，保留本次开启期间由 MCP 发出的最近 512 条消息的回执。关闭服务后清除回执；带 `conversationId` 的 `get_reply` 仍能翻页查到。
- 外部直派子任务同一账号 60 秒内最多 12 个，超过返回 `429 subtask_burst`；指定离线的本机模型直接返回 `device_offline`，不会静默改用扣费模型。

## 开发者设备诊断

开发者账号在桌面端可发现 `device_diagnostics`。每台被查设备在「设置 → 通用 → 开发者设备诊断」单独启用，默认关闭。桌面端的「本地 Bot MCP」控制本机 MCP 监听，两项授权分开。

| 参数                                                        | 作用                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `{"action":"list"}`                                         | 枚举同账号设备及其 ID。先按名称、平台和版本核对目标。                                    |
| `{"action":"status","deviceId":"…"}`                        | 回读安装版、平台和当前更新状态。                                                         |
| `{"action":"logs","deviceId":"…"}`                          | 读这次运行中最近最多 64 条脱敏事件，覆盖连接器失败、连接恢复和更新阶段。关闭授权后清空。 |
| `{"action":"update","deviceId":"…","policy":"after_idle"}`  | 请求按目标设备当前发行渠道检查更新，待该设备相关工作结束再交给更新器。                   |
| `{"action":"update","deviceId":"…","policy":"install_now"}` | 调用支持的停止和保存流程。设备整理好当前工作以后再交给更新器。                           |

跨设备请求经 Yonder 服务端和目标设备主动建立的登录连接转发。同账号的手机切到后台后会撤回就绪，回到前台再检查授权。更新的 `requested` 是接单回执。要确认已经安装，等设备重连并查询实际版本。Android 由系统安装器确认，iPhone 由 App Store 或 TestFlight 完成，取决于目标设备渠道和该版本是否可用。

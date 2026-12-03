# 桌面 Bot MCP

本机 AI 可使用当前登录的 Yonder 账号与 Bot 私聊。消息和 Bot 回复进入 Yonder 的正常会话，并沿用账号的聊天权限、试聊和计费规则。

## 接入

1. 在 Yonder 桌面端登录，打开「设置 → 通用 → 本地 Bot MCP」。服务默认关闭，开关按 Yonder 账号保留。
2. macOS 上，同一系统用户的本机 AI 可按 `yonder-device-diagnostics` Skill 执行 `yonder-device-mcp list` 或 `yonder-device-mcp call`。CLI 自动连接 `/tmp/yonder-mcp-<uid>/desktop.sock`，已有 stdio 管理入口的 MCP 客户端可启动 `yonder-device-mcp stdio`。建立连接时由 macOS 校验调用进程的系统用户，无需复制配置。关闭服务、退出账号或 App 时停止监听，再次开启后 CLI 会重新发现连接。
3. 使用原有 **Streamable HTTP** 接口的客户端仍填写配置中的 `url` 和 `Authorization` 请求头。该接口的令牌只在这次服务运行期间有效。

服务监听固定地址 `http://127.0.0.1:45973/mcp`。端口被占用时，开启会失败。带浏览器 `Origin` 的请求会被拒绝。MCP 配置包含能够代表当前用户调用工具的本机令牌，请交给信任的本机客户端。 [MCP Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

## 工具

| 工具           | 参数               | 结果                                                                                                                                          |
| -------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_bots`    | `{}`               | 当前账号的 Bot 私聊目标及各自的 `botId`、`handle`、`displayName`。发送时仍按 Yonder 聊天权限检查。                                            |
| `send_message` | `botId`、`message` | 向一个 Bot 发送纯文本，成功返回 `messageId` 和 `status: "sent"`。`botId` 接受列表中的 ID 或带 `@` 的 Bot 公开号。文本最多 32,000 UTF-8 字节。 |
| `get_reply`    | `messageId`        | 查询本次开启期间由 MCP 发出的消息。返回 `pending`、`completed`、`failed` 或 `cancelled`。对应运行的主回复文本在 `reply` 中返回。              |

例如先调用 `send_message`。

```json
{
	"botId": "@examplebot",
	"message": "请简要说明你能帮我做哪些事。"
}
```

随后用 `get_reply` 查询回执中的 `messageId`。收到 `pending` 时继续查该 ID。`completed` 表示对应的运行已结束。若 Yonder 将跟进合入上一轮，该回执可能没有独立的回复文本。

## 访问和限流

- 服务只接收 Bot 标识，并根据当前账号的认证会话解析 Bot 私聊。群聊、真人私聊、系统会话和仅供旁听的访客会话均不属于可发目标。
- 用 `@` 公开号首次联系外部 Bot 时，Yonder 沿用正常的访客会话入口和服务器权限。需要审批或付费确认时，到 Yonder 处理。
- 对同一 Bot，每两次获准的 MCP 发送至少间隔 1 秒。所有本机 MCP 客户端共用这项限制，Bot ID 与同一 Bot 的公开号也共用。不同 Bot 可以并发发送。
- 回复通过原消息与 Bot 运行记录匹配，保留本次开启期间由 MCP 发出的最近 512 条消息的回执。关闭服务后清除回执。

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

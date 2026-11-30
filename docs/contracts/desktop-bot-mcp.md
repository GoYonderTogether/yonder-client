# 桌面 Bot MCP

本机 AI 可使用当前登录的 Yonder 账号与 Bot 私聊。消息和 Bot 回复进入 Yonder 的正常会话，并沿用账号的聊天权限、试聊和计费规则。

## 接入

1. 在 Yonder 桌面端登录，打开「设置 → 通用 → 本地 Bot MCP」。服务默认关闭，开启后复制配置。
2. 在同一台电脑的 MCP 客户端添加 **Streamable HTTP** 服务，填入复制的 `url` 和 `Authorization` 请求头。支持 JSON 配置的客户端可使用复制的 `url` 与 `headers` 字段。
3. 保持 Yonder 桌面端运行。关闭服务、退出登录或退出应用后，当前连接凭据失效。再次开启时重新复制配置。

服务监听固定地址 `http://127.0.0.1:45973/mcp`。端口被占用时，开启会失败。连接凭据仅授予下表的 Bot 工具，带浏览器 `Origin` 的请求会被拒绝。MCP 配置包含能够代表当前用户发消息的本机令牌，请只交给信任的本机客户端。 [MCP Streamable HTTP 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)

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

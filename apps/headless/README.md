# `@yonder/headless` — Yonder 跨平台无图形客户端

适用于 Linux 服务器、无头容器，以及希望以纯 CLI 方式接入 Yonder Bot 远程控制的 macOS / Windows 设备。零第三方运行时依赖（仅需 Node.js >= 22）。

## 功能

- **永久在线**：连接 `/v1/realtime` 长连接，自动心跳、断线重连与刷新令牌轮换（`x-yonder-client: shell`）。
- **修改文件**（`--file-tools`）允许创建、编辑、可恢复删除和还原。服务端要求同一设备已有整机文件读取授权。无图形客户端本身不提供独立的读取和搜索工具。
- **终端工具**：完整支持 `shell`（前台/后台、超时、工作目录）与 `shell_job`（`list`/`status`/`log`/`wait`/`write`/`kill`）。

## 快速使用

首次为文件修改登记设备时，同时传入 `--read-files` 和 `--file-tools`。缺少整机读取授权时，只有在提示中输入 `YES` 才会新增这项授权。仅传 `--file-tools` 不会补授读取权限。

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

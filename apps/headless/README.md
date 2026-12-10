# `@yonder/headless` — Yonder 跨平台无图形客户端

适用于 Linux 服务器、无头容器，以及希望以纯 CLI 方式接入 Yonder Bot 远程控制的 macOS / Windows 设备。零第三方运行时依赖（仅需 Node.js >= 22）。

## 功能

- **永久在线**：连接 `/v1/realtime` 长连接，自动心跳、断线重连与刷新令牌轮换（`x-yonder-client: shell`）。
- **文件工具**：完整支持 `list`、`read`、`grep`、`search`、`index`、`create`、`edit`、`delete`（可恢复）、`restore`。
- **终端工具**：完整支持 `shell`（前台/后台、超时、工作目录）与 `shell_job`（`list`/`status`/`log`/`wait`/`write`/`kill`）。

## 快速使用

```bash
node apps/headless/src/cli.mjs login --server https://yonderbot.net --name my-linux-box
node apps/headless/src/cli.mjs start
```

查看状态或生成 `systemd` / `launchd` / Windows 任务计划配置：

```bash
node apps/headless/src/cli.mjs status
node apps/headless/src/cli.mjs install-service
```

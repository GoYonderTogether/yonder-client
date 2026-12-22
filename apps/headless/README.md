# `@yonder/headless` — Yonder 跨平台无图形客户端

适用于 Linux 服务器、无头容器，以及希望以纯 CLI 方式接入 Yonder Bot 远程控制的 macOS / Windows 设备。零第三方运行时依赖（仅需 Node.js >= 22）。

## 功能

- **永久在线**：连接 `/v1/realtime` 长连接，自动心跳、断线重连与刷新令牌轮换（`x-yonder-client: shell`）。
- **修改文件**（`--file-tools`）允许创建、编辑、可恢复删除和还原。该授权不包含独立的文件读取和搜索。
- **终端工具**：完整支持 `shell`（前台/后台、超时、工作目录）与 `shell_job`（`list`/`status`/`log`/`wait`/`write`/`kill`）。

## 快速使用

登录时只选择需要的能力。以下示例仅开启修改文件。若需要以系统账号执行任意命令，可换成 `--terminal`。两项都需要时同时传入两个参数。省略两项会在登录前退出，保留原配置。

```bash
node apps/headless/src/cli.mjs login --server https://yonderbot.net --name my-linux-box --file-tools
node apps/headless/src/cli.mjs start
```

查看状态或生成 `systemd` / `launchd` / Windows 任务计划配置：

```bash
node apps/headless/src/cli.mjs status
node apps/headless/src/cli.mjs install-service
```

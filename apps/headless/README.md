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

## 设备盘点

在源码仓根目录运行。默认只在本机统计，按需选取来源。以下命令依次为本地预览、登录后重新盘点并同步、删除账号上的盘点汇总。

```bash
node apps/headless/src/cli.mjs inventory --sources notes,documents
node apps/headless/src/cli.mjs inventory --sources notes,documents --sync
node apps/headless/src/cli.mjs inventory --clear
```

依赖同仓的 `apps/asset-local`。用 `--help` 查看来源，实际可用范围取决于本机权限与支持情况。`notes` 读取家目录下的 `Notes` 文件夹。同步仅提交分类月计数、盘点时间和来源状态。每次同步会替换账号上一份汇总，多台设备不会相加。清除汇总会保留本地原件和 Yonder 已收录的资料。

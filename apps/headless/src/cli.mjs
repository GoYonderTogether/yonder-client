#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import os from "node:os";
import { createInterface } from "node:readline/promises";
import {
	apiRequest,
	clearConfig,
	configPath,
	DEFAULT_SERVER_URL,
	detectPlatform,
	loadConfig,
	refreshSession,
	saveConfig,
} from "./config.mjs";
import { runDaemon } from "./daemon.mjs";

function parseArgs(argv) {
	const [cmd = "help", ...rest] = argv;
	const flags = {};
	for (let i = 0; i < rest.length; i++) {
		const item = rest[i];
		if (item.startsWith("--")) {
			const key = item.slice(2);
			const next = rest[i + 1];
			if (next && !next.startsWith("--")) {
				flags[key] = next;
				i++;
			} else {
				flags[key] = true;
			}
		}
	}
	return { cmd, flags };
}

async function login(flags) {
	const serverUrl = typeof flags.server === "string" ? flags.server : DEFAULT_SERVER_URL;
	const deviceName = typeof flags.name === "string" ? flags.name : os.hostname();
	const platform = detectPlatform();
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		const phone = (await rl.question("手机号（含区号如 +86138... 或 11 位手机号）: ")).trim();
		const password = (await rl.question("密码（留空则使用短信验证码登录）: ")).trim();
		const device = {
			installationId: randomUUID(),
			name: deviceName,
			platform,
			appVersion: "0.3.26121005",
		};
		let auth;
		if (password) {
			auth = await apiRequest(serverUrl, "/v1/auth/password/login", {
				method: "POST",
				body: { phone, password, device },
				shell: true,
			});
		} else {
			await apiRequest(serverUrl, "/v1/auth/sms/send", { method: "POST", body: { phone, purpose: "login" } });
			const code = (await rl.question("请输入短信验证码: ")).trim();
			auth = await apiRequest(serverUrl, "/v1/auth/sms/verify", {
				method: "POST",
				body: { phone, code, device },
				shell: true,
			});
		}

		const created = await apiRequest(serverUrl, "/v1/connectors", {
			method: "POST",
			token: auth.accessToken,
			body: {
				connectorId: "computer-control",
				deviceId: auth.device.id,
				name: `${deviceName} (Headless)`,
				scope: "device",
				capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
			},
		});

		await saveConfig({
			serverUrl,
			accessToken: auth.accessToken,
			refreshToken: auth.refreshToken,
			deviceId: auth.device.id,
			deviceName,
			platform,
			connectionId: created.id,
			revision: created.revision || 1,
			updatedAt: new Date().toISOString(),
		});
		console.log(`登录并注册成功：device=${auth.device.id}, connection=${created.id}`);
		console.log(`配置已保存至 ${configPath()}，运行 \`yonder-headless start\` 启动常驻守护进程。`);
	} finally {
		rl.close();
	}
}

async function status() {
	const cfg = await loadConfig();
	if (!cfg) {
		console.log(`未配置（${configPath()} 不存在）。`);
		return;
	}
	console.log(`配置文件: ${configPath()}`);
	console.log(`服务端:   ${cfg.serverUrl}`);
	console.log(`设备:     ${cfg.deviceName} (${cfg.deviceId}, ${cfg.platform})`);
	console.log(`连接器:   ${cfg.connectionId} (rev=${cfg.revision || 1})`);
	if (cfg.refreshToken) {
		try {
			await refreshSession(cfg);
			console.log("会话状态: 有效（已刷新令牌）");
		} catch (err) {
			console.log(`会话状态: 异常 (${err.message})`);
		}
	}
}

function printServiceGuide() {
	const bin = process.argv[1];
	const node = process.execPath;
	if (process.platform === "linux") {
		console.log(`[Unit]
Description=Yonder Headless Agent
After=network-online.target

[Service]
Type=simple
ExecStart=${node} ${bin} start
Restart=always
RestartSec=5
MemoryMax=256M
CPUQuota=100%

[Install]
WantedBy=multi-user.target`);
	} else if (process.platform === "darwin") {
		console.log(`launchd 示例命令：${node} ${bin} start（可写入 ~/Library/LaunchAgents/dev.yonder.headless.plist）`);
	} else {
		console.log(
			`Windows 任务计划命令：schtasks /Create /TN YonderHeadless /TR "\\"${node}\\" \\"${bin}\\" start" /SC ONSTART`,
		);
	}
}

function help() {
	console.log(`yonder-headless — Yonder 跨平台无图形客户端（Linux / macOS / Windows）

用法:
  yonder-headless login [--server URL] [--name 设备名]   交互式登录并注册 computer-control 连接器
  yonder-headless start                                  启动常驻无头守护进程
  yonder-headless inventory --sources notes,documents [--sync]  仅本地统计，显式 --sync 才同步月度汇总
    可选来源：photos, documents, notes, ai, recordings, wechat, qq
  yonder-headless inventory --sources documents --document-root <绝对路径>
    仅本地统计指定工作文件目录，不扫描其他来源或目录
  yonder-headless inventory --sources documents --document-root <绝对路径> --pair --server <origin>
    交互式确认后隐藏输入配对码并兑换专用令牌，仅上传该目录的非空成功计数（不含文件名或路径）
  yonder-headless inventory --sources documents --document-root <绝对路径> --pair --with-excerpts --server <origin>
    交互式确认后同时上传 .md/.txt 文档的文件名、行号及本地过滤后的文本行（供私有云 Bot 检索，不支持 --pair-stdin）
  yonder-headless inventory --sources documents --document-root <绝对路径> --pair-stdin --server <origin>
    从标准输入读取配对码并兑换专用令牌，仅上传该目录的非空成功计数（不含文件名或路径）
  yonder-headless inventory --sources documents --document-root <绝对路径> --paired-sync --server <origin>
    使用已绑定的配对令牌，再次仅上传同一目录和同一服务源的非空成功计数
  yonder-headless inventory --sources documents --document-root <绝对路径> --paired-sync --with-excerpts --server <origin>
    使用已绑定的摘录模式配对令牌，再次同步同一目录计数与文档摘录（须显式匹配配对模式）
  yonder-headless inventory --clear                     删除当前账号的设备盘点汇总
  yonder-headless status                                 查看配置与会话状态
  yonder-headless install-service                        输出系统常驻服务配置（systemd / launchd / schtasks）
  yonder-headless logout                                 清除本地登录配置`);
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
switch (cmd) {
	case "login":
		await login(flags);
		break;
	case "inventory": {
		const { inventory } = await import("./inventory.mjs");
		try {
			const result = await inventory(process.argv.slice(3));
			if (result) console.log(JSON.stringify(result));
		} catch (error) {
			console.error(error.message);
			process.exitCode = 1;
		}
		break;
	}
	case "start":
		await runDaemon();
		break;
	case "status":
		await status();
		break;
	case "install-service":
		printServiceGuide();
		break;
	case "logout":
		await clearConfig();
		console.log("已清除本地配置。");
		break;
	default:
		help();
}

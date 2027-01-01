#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import os from "node:os";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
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
import { deviceRead, loginCapabilities, validReadGrant } from "./permissions.mjs";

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
	const capabilities = loginCapabilities(flags);
	if (!capabilities) {
		console.log(
			"未选择权限，未登录或更改配置。请明确选择 --file-tools（文件修改）或 --terminal（运行任意命令），可同时选择。",
		);
		return;
	}
	const serverUrl = typeof flags.server === "string" ? flags.server : DEFAULT_SERVER_URL;
	const deviceName = typeof flags.name === "string" ? flags.name : os.hostname();
	const platform = detectPlatform();
	if (flags["read-files"] && !capabilities.fileTools) throw new Error("--read-files 仅可配合 --file-tools 使用。");
	if (await loadConfig()) throw new Error("已有登录配置，请先 logout。");
	const rl = createInterface({
		input: process.stdin,
		terminal: Boolean(process.stdin.isTTY),
		output: new Writable({
			write(_chunk, _encoding, done) {
				done();
			},
		}),
	});
	const lines = rl[Symbol.asyncIterator]();
	async function ask(prompt) {
		process.stdout.write(prompt);
		const answer = await lines.next();
		if (process.stdin.isTTY) process.stdout.write("\n");
		if (answer.done) throw new Error("输入已结束，未完成登录。");
		return answer.value;
	}
	let token;
	const rollback = [];
	try {
		const target = (await ask("手机号（含区号如 +86138... 或 11 位手机号）: ")).trim();
		const password = await ask("密码（留空则使用短信验证码登录）: ");
		const device = { installationId: randomUUID(), name: deviceName, platform, appVersion: "0.3.26121005" };
		const post = (endpoint, body) => apiRequest(serverUrl, endpoint, { method: "POST", body, shell: true, token });
		let auth;
		if (password) {
			auth = await post("/v1/auth/password", { target, password, device });
		} else {
			if (
				(await ask(
					`已阅读并同意用户协议 ${serverUrl}/terms 和隐私政策 ${serverUrl}/privacy？输入 YES 发送短信验证码: `,
				)) !== "YES"
			)
				throw new Error("未同意，未发送短信。");
			const sent = await post("/v1/auth/code", { channel: "sms", target, purpose: "sign_in" });
			if (sent?.sent !== true) throw new Error("未收到短信发送确认。");
			const code = (await ask("请输入短信验证码: ")).trim();
			auth = await post("/v1/auth/sign-in", { channel: "sms", target, code, agreeTerms: true, device });
		}
		if (auth?.status === "invite_required") throw new Error("此账号需要邀请码，请在应用内完成注册后重试。");
		if (!auth?.accessToken || !auth.refreshToken) throw new Error("登录未返回完整会话。");
		token = auth.accessToken;
		const current = (await apiRequest(serverUrl, "/v1/devices", { token })).items.filter(
			(item) => item.current === true,
		);
		if (current.length !== 1 || !current[0].id) throw new Error("无法确认当前设备。");
		const deviceId = current[0].id;
		async function create(connectorId, requested) {
			const grant = await post("/v1/connectors", {
				connectorId,
				deviceId,
				name: `${deviceName} (Headless)`,
				scope: "device",
				capabilities: requested,
			});
			if (
				!grant?.id ||
				grant.deviceId !== deviceId ||
				grant.currentDevice !== true ||
				grant.connectorId !== connectorId ||
				grant.scope !== "device"
			)
				throw new Error("无法核对当前设备的授权回执。");
			rollback.push(grant.id);
			if (
				!Number.isInteger(grant.revision) ||
				grant.revision < 1 ||
				Object.keys(requested).some((key) => grant.capabilities?.[key] !== requested[key])
			)
				throw new Error("授权与所选权限不一致。");
			return grant;
		}
		let readGrant;
		if (capabilities.fileTools) {
			const { items } = await apiRequest(serverUrl, "/v1/connectors", { token });
			if (!Array.isArray(items)) throw new Error("无法核对本机读取授权。");
			const existing = deviceRead(deviceId, items);
			if (flags["read-files"] === true) {
				const consent = await ask("允许读取、搜索本系统账号能访问的全部文件，并按任务回传原件？输入 YES 确认: ");
				if (consent !== "YES") throw new Error("未授权整机读取。");
				const reader =
					existing ??
					(await create("local-files", { fileTools: false, terminal: false, desktop: false, browser: false }));
				if (!validReadGrant(reader)) throw new Error("无法核对本机读取授权。");
				readGrant = { id: reader.id, revision: reader.revision };
			} else if (!existing) {
				throw new Error("文件修改需要整机读取授权。确认需要时同时使用 --read-files 和 --file-tools。");
			}
		}
		const created = await create("computer-control", capabilities);
		await saveConfig({
			serverUrl,
			accessToken: token,
			refreshToken: auth.refreshToken,
			deviceId,
			deviceName,
			platform,
			connectionId: created.id,
			readGrant,
			capabilities,
			revision: created.revision,
			updatedAt: new Date().toISOString(),
		});
		console.log(`登录并注册成功：device=${deviceId}, connection=${created.id}`);
		console.log(`配置已保存至 ${configPath()}，运行 \`yonder-headless start\` 启动常驻守护进程。`);
	} catch (error) {
		for (const id of rollback.reverse())
			await apiRequest(serverUrl, `/v1/connectors/${encodeURIComponent(id)}`, { method: "DELETE", token }).catch(() =>
				console.error("本次授权未能撤销，请在设备设置核对。"),
			);
		if (token)
			await apiRequest(serverUrl, "/v1/auth/sign-out", { method: "POST", token }).catch(() =>
				console.error("未确认远端会话退出。"),
			);
		throw error;
	} finally {
		rl.close();
	}
}

async function logout() {
	const config = await clearConfig();
	if (config?.accessToken)
		await apiRequest(config.serverUrl || DEFAULT_SERVER_URL, "/v1/auth/sign-out", {
			method: "POST",
			token: config.accessToken,
		}).catch(() => {
			throw new Error("本地配置已清除，未确认远端退出，请在设备设置核对。");
		});
	console.log("已清除本地配置。");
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
Description=小未无图形客户端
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
	console.log(`yonder-headless — 小未跨平台无图形客户端（Linux / macOS / Windows）

用法:
  yonder-headless login [--server URL] [--name 设备名] [--file-tools [--read-files]] [--terminal]
    必须明确选择文件修改（--file-tools）或以系统账号执行任意命令（--terminal），可同时选择。
    同时传入 --file-tools 和 --read-files 并确认后，允许读取、搜索和回传整机文件。
  yonder-headless start                                  启动常驻无头守护进程
  yonder-headless status                                 查看配置与会话状态
  yonder-headless install-service                        输出系统常驻服务配置（systemd / launchd / schtasks）
  yonder-headless logout                                 清除本地登录配置`);
}

const { cmd, flags } = parseArgs(process.argv.slice(2));
try {
	switch (cmd) {
		case "login":
			await login(flags);
			break;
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
			await logout();
			break;
		default:
			help();
	}
} catch (error) {
	console.error(error.status ? `请求失败 (HTTP ${error.status})` : error.message);
	process.exitCode = 1;
}

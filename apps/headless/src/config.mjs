import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const DEFAULT_SERVER_URL = "https://yonderbot.net";
export const SHELL_CLIENT_HEADER = { "x-yonder-client": "shell" };

export function detectPlatform() {
	if (process.platform === "darwin") return "macos";
	if (process.platform === "win32") return "windows";
	return "linux";
}

export function configPath() {
	if (process.env.YONDER_HEADLESS_CONFIG) return process.env.YONDER_HEADLESS_CONFIG;
	const base =
		process.platform === "win32"
			? process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming")
			: process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
	return path.join(base, "yonder-headless", "config.json");
}

export function dataDir() {
	if (process.env.YONDER_HEADLESS_DATA) return process.env.YONDER_HEADLESS_DATA;
	const base =
		process.platform === "win32"
			? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
			: process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
	return path.join(base, "yonder-headless");
}

export async function loadConfig() {
	try {
		const raw = await readFile(configPath(), "utf8");
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

// Only serialize the local commit, never a network call. Logout can remove the
// session while refresh is waiting, and the late refresh must not recreate it.
async function changeConfig(change) {
	const target = configPath();
	await mkdir(path.dirname(target), { recursive: true });
	const lock = `${target}.lock`;
	for (let i = 0; ; i++) {
		try {
			await mkdir(lock);
			break;
		} catch (error) {
			if (error.code !== "EEXIST" || i >= 100) throw error;
			await delay(10);
		}
	}
	try {
		return await change(target);
	} finally {
		await rm(lock, { recursive: true, force: true });
	}
}

export function sameBinding(saved, config) {
	return (
		!!saved &&
		saved.connectionId === config.connectionId &&
		saved.readGrant?.id === config.readGrant?.id &&
		saved.readGrant?.revision === config.readGrant?.revision &&
		saved.deviceId === config.deviceId &&
		saved.serverUrl === config.serverUrl
	);
}

export function saveConfig(values, previous) {
	return changeConfig(async (target) => {
		const current = await loadConfig();
		if (previous ? !sameBinding(current, previous) || current.refreshToken !== previous.refreshToken : current)
			throw new Error("登录配置已改变，请重新检查。");
		// Only rotate credentials; never overwrite a newer local permission mask.
		const config = previous ? { ...current, ...values } : values;
		const tmp = `${target}.${process.pid}.tmp`;
		try {
			await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
			await rename(tmp, target);
			return config;
		} finally {
			await rm(tmp, { force: true });
		}
	});
}

export function clearConfig() {
	return changeConfig(async (target) => {
		const current = await loadConfig();
		await rm(target, { force: true });
		return current;
	});
}

export async function apiRequest(serverUrl, endpoint, { method = "GET", token, body, shell = false, signal } = {}) {
	const multipart = body instanceof FormData;
	const headers = {
		...(body !== undefined && !multipart ? { "content-type": "application/json" } : {}),
		...(token ? { authorization: `Bearer ${token}` } : {}),
		...(shell ? SHELL_CLIENT_HEADER : {}),
	};
	const res = await fetch(`${serverUrl.replace(/\/$/, "")}${endpoint}`, {
		method,
		headers,
		signal,
		...(endpoint.startsWith("/v1/connector-commands/") ? { redirect: "error" } : {}),
		...(body !== undefined ? { body: multipart ? body : JSON.stringify(body) } : {}),
	});
	const text = await res.text();
	const json = text ? safeJson(text) : null;
	if (!res.ok) {
		const err = new Error(json?.message || json?.error || `HTTP ${res.status}`);
		err.status = res.status;
		err.body = json;
		throw err;
	}
	return json;
}

export async function refreshSession(config, signal) {
	if (!config?.refreshToken) throw new Error("missing refreshToken");
	const data = await apiRequest(config.serverUrl || DEFAULT_SERVER_URL, "/v1/auth/refresh", {
		method: "POST",
		body: { refreshToken: config.refreshToken },
		signal,
		shell: true,
	});
	if (!data?.accessToken) throw new Error("刷新没有返回有效会话。");
	return saveConfig(
		{
			accessToken: data.accessToken,
			refreshToken: data.refreshToken || config.refreshToken,
			updatedAt: new Date().toISOString(),
		},
		config,
	);
}

function safeJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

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

export async function saveConfig(config) {
	const target = configPath();
	await mkdir(path.dirname(target), { recursive: true });
	const tmp = `${target}.${process.pid}.tmp`;
	await writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
	await rename(tmp, target);
	if (process.platform !== "win32") await chmod(target, 0o600).catch(() => {});
}

export async function clearConfig() {
	await rm(configPath(), { force: true });
}

export async function apiRequest(serverUrl, endpoint, { method = "GET", token, body, shell = false, redirect } = {}) {
	const headers = {
		...(body !== undefined ? { "content-type": "application/json" } : {}),
		...(token ? { authorization: `Bearer ${token}` } : {}),
		...(shell ? SHELL_CLIENT_HEADER : {}),
	};
	const res = await fetch(`${serverUrl.replace(/\/$/, "")}${endpoint}`, {
		method,
		headers,
		redirect,
		...(body !== undefined ? { body: JSON.stringify(body) } : {}),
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

export async function refreshSession(config, redirect) {
	if (!config?.refreshToken) throw new Error("missing refreshToken");
	const data = await apiRequest(config.serverUrl || DEFAULT_SERVER_URL, "/v1/auth/refresh", {
		method: "POST",
		body: { refreshToken: config.refreshToken },
		shell: true,
		redirect,
	});
	const updated = {
		...config,
		accessToken: data.accessToken,
		refreshToken: data.refreshToken || config.refreshToken,
		updatedAt: new Date().toISOString(),
	};
	await saveConfig(updated);
	return updated;
}

function safeJson(text) {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

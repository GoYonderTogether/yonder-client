import { apiRequest, DEFAULT_SERVER_URL, loadConfig, refreshSession } from "./config.mjs";
import { runFileOperation } from "./files.mjs";
import { activeGrant, allowedCommand } from "./permissions.mjs";
import { TerminalRunner } from "./terminal.mjs";

// V6 supports terminal jobs. V7 also requires byte ranges for file reads and
// byte positions for grep hits, while this client provides line-based results.
export const TOOLS_VERSION = 6;
const HEARTBEAT_MS = 25_000;
const REFRESH_EVERY_MS = 10 * 60_000;

function mapFsError(err) {
	if (err?.code === "ENOENT") return "not_found";
	if (err?.code === "EACCES" || err?.code === "EPERM") return "permission_denied";
	if (err?.code === "EEXIST") return "already_exists";
	return "operation_failed";
}

function realtimeUrl(serverUrl, token) {
	const base = (serverUrl || DEFAULT_SERVER_URL).replace(/\/$/, "");
	const wsBase = base.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
	return `${wsBase}/v1/realtime?token=${encodeURIComponent(token)}`;
}

export async function runDaemon({ log = console.log } = {}) {
	let config = await loadConfig();
	if (!config?.refreshToken && !config?.accessToken) {
		throw new Error("未登录：请先运行 `yonder-headless login` 或配置 config.json");
	}
	if (!config.connectionId) {
		throw new Error("缺少 connectionId：请重新登录或由服务端完成设备初始化");
	}

	let stopped = false;
	let socket = null;
	let heartbeatTimer = null;
	let refreshTimer = null;
	let backoffMs = 1_000;

	const serverUrl = config.serverUrl || DEFAULT_SERVER_URL;
	const terminal = new TerminalRunner({
		onFinished: (job) => {
			if (socket?.readyState === WebSocket.OPEN) {
				socket.send(
					JSON.stringify({
						type: "shell.job.finished",
						connectionId: config.connectionId,
						jobId: job.jobId,
						status: job.status,
						exitCode: job.exitCode,
						outputPath: job.logPath,
					}),
				);
			}
		},
	});

	async function stillSignedIn() {
		const saved = await loadConfig();
		if (
			!saved ||
			saved.connectionId !== config.connectionId ||
			saved.deviceId !== config.deviceId ||
			saved.serverUrl !== config.serverUrl
		) {
			shutdown();
			return false;
		}
		config = saved;
		return true;
	}

	async function ensureFreshToken() {
		if (!(await stillSignedIn())) return;
		if (!config.refreshToken) return config.accessToken;
		try {
			config = await refreshSession(config);
			return config.accessToken;
		} catch (err) {
			log(`[yonder-headless] token refresh failed: ${err.message}`);
			return config.accessToken;
		}
	}

	async function postResult(commandId, payload) {
		const endpoint = `/v1/connector-commands/${encodeURIComponent(commandId)}/result`;
		try {
			await apiRequest(serverUrl, endpoint, { method: "POST", token: config.accessToken, body: payload });
		} catch (err) {
			if (err.status === 401 && config.refreshToken) {
				await ensureFreshToken();
				await apiRequest(serverUrl, endpoint, { method: "POST", token: config.accessToken, body: payload });
				return;
			}
			log(`[yonder-headless] post result failed (${commandId}): ${err.message}`);
		}
	}

	async function currentGrants() {
		const result = await apiRequest(serverUrl, "/v1/connectors", { token: config.accessToken });
		return result?.items;
	}

	async function handleCommand(command, ws) {
		let payload;
		try {
			const grants = await currentGrants();
			if (!(await stillSignedIn())) return;
			if (ws !== socket || ws.readyState !== WebSocket.OPEN || stopped) return;
			if (!allowedCommand(config, command, grants)) {
				payload = { ok: false, error: "permission_denied" };
			} else if (command.operation === "shell" || command.operation === "shell_job") {
				payload = await terminal.run(command);
			} else {
				payload = await runFileOperation(command);
			}
		} catch (err) {
			payload = { ok: false, error: mapFsError(err) };
		}
		await postResult(command.id, payload);
	}

	async function connect() {
		if (stopped) return;
		const token = await ensureFreshToken();
		if (!token || stopped) return;
		const ws = new WebSocket(realtimeUrl(serverUrl, token));
		socket = ws;

		ws.addEventListener("open", async () => {
			const grants = await currentGrants().catch(() => null);
			if (!(await stillSignedIn())) return;
			if (ws !== socket || ws.readyState !== WebSocket.OPEN || stopped) return;
			if (!grants) {
				ws.close();
				return;
			}
			backoffMs = 1_000;
			ws.send(
				JSON.stringify({
					type: "connector.ready",
					connections: activeGrant(config, grants)
						? [
								{
									id: config.connectionId,
									revision: config.revision || 1,
									toolsVersion: TOOLS_VERSION,
								},
							]
						: [],
				}),
			);
			log(`[yonder-headless] connected (${config.deviceName || config.deviceId}, connection=${config.connectionId})`);
			if (heartbeatTimer) clearInterval(heartbeatTimer);
			heartbeatTimer = setInterval(() => {
				if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
			}, HEARTBEAT_MS);
		});

		ws.addEventListener("message", (event) => {
			let msg;
			try {
				msg = JSON.parse(String(event.data));
			} catch {
				return;
			}
			if (msg?.type === "connector.command" && msg.command) {
				void handleCommand(msg.command, ws);
			}
		});

		ws.addEventListener("close", (event) => {
			if (heartbeatTimer) {
				clearInterval(heartbeatTimer);
				heartbeatTimer = null;
			}
			if (stopped) return;
			log(`[yonder-headless] disconnected (code=${event.code}), reconnecting in ${backoffMs}ms`);
			const delay = backoffMs;
			backoffMs = Math.min(30_000, backoffMs * 2);
			setTimeout(() => void connect(), delay);
		});

		ws.addEventListener("error", () => {
			// close event handles reconnect
		});
	}

	refreshTimer = setInterval(() => void ensureFreshToken(), REFRESH_EVERY_MS);
	refreshTimer.unref?.();

	const shutdown = () => {
		if (stopped) return;
		stopped = true;
		if (heartbeatTimer) clearInterval(heartbeatTimer);
		if (refreshTimer) clearInterval(refreshTimer);
		try {
			socket?.close();
		} catch {}
		log("[yonder-headless] stopped");
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);

	await connect();
}

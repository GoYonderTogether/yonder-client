import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { flushCompletions, saveCompletion } from "./completions.mjs";
import { apiRequest, DEFAULT_SERVER_URL, loadConfig, refreshSession, sameBinding } from "./config.mjs";
import { runFileOperation } from "./files.mjs";
import { openModelRelay } from "./model-relay.mjs";
import { uploadOriginal } from "./original.mjs";
import { activeGrant, activeReader, allowedCommand } from "./permissions.mjs";
import { TerminalRunner } from "./terminal.mjs";

// V6 supports terminal jobs. V7 also requires byte ranges for file reads and
// byte positions for grep hits, while this client provides line-based results.
export const TOOLS_VERSION = 6;
// V3 adds command-bound originals to line-based reads. Do not advertise V4 preview.
const READ_TOOLS_VERSION = 3;
const PROBE_TIMEOUT_MS = 8_000;
const HEARTBEAT_MS = 25_000;
const REFRESH_EVERY_MS = 10 * 60_000;

function mapFsError(err) {
	if (err?.code === "ENOENT") return "not_found";
	if (err?.code === "EACCES" || err?.code === "EPERM") return "permission_denied";
	if (err?.code === "EEXIST") return "already_exists";
	return "operation_failed";
}

function validReadPath({ operation, path: file }) {
	if (typeof file !== "string" || file.length > 4096 || file.includes("\0")) return false;
	if ((operation === "search" || operation === "index") && file === "") return true;
	if (file.startsWith("~"))
		return operation === "read" && /^~\/Yonder\/[0-9a-f]{32}\/(?!\.\.?$)[^/\\:\p{Cc}]+$/u.test(file);
	return path.isAbsolute(file) && !file.split(/[\\/]/).includes("..");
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
	let watchdog = null;
	// Survive a reconnect without storing terminal output or file contents.
	const seen = new Map();
	let refreshTimer = null;
	let backoffMs = 1_000;

	const serverUrl = config.serverUrl || DEFAULT_SERVER_URL;
	const terminal = new TerminalRunner({
		onStarting: (report, revision) => saveCompletion(config, report, revision),
		onFinished: (report, revision) => {
			void saveCompletion(config, report, revision).then(flush, () => log("[yonder-headless] completion unavailable"));
		},
	});

	// The next heartbeat also retries a lost acknowledgement. Never enqueue a command.
	let flushing = false;
	let dirty = false;
	async function flush() {
		dirty = true;
		if (flushing) return;
		flushing = true;
		try {
			while (dirty && !stopped) {
				dirty = false;
				await flushCompletions(config, reportFinished, log);
			}
		} catch {
			log("[yonder-headless] completion unavailable");
		} finally {
			flushing = false;
		}
	}

	const legacy = new Map();
	async function reportFinished(report) {
		if ((legacy.get(report.jobId) ?? 0) > Date.now()) return false;
		const ws = socket;
		if (ws?.readyState !== WebSocket.OPEN || !(await stillSignedIn())) return false;
		const grants = await currentGrants();
		if (!(await stillSignedIn()) || ws !== socket || ws.readyState !== WebSocket.OPEN) return false;
		const grant = activeGrant(config, grants);
		if (!Array.isArray(grants)) return false;
		if (
			grant?.revision !== report.revision ||
			!grant?.capabilities?.terminal ||
			(config.capabilities !== undefined && !config.capabilities?.terminal)
		) {
			log("[yonder-headless] completion withheld");
			return true;
		}
		const body = { type: "shell.job.finished", connectionId: grant.id, ...report };
		try {
			const ack = await apiRequest(serverUrl, "/v1/connectors/shell-jobs/finished", {
				method: "POST",
				token: config.accessToken,
				body,
				signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
			});
			if (ack?.ok) legacy.delete(report.jobId);
			return ack?.ok === true;
		} catch (error) {
			if (error.status === 404) {
				// One legacy notification per job. A successful send is not a durable acknowledgement.
				const sent = legacy.has(report.jobId);
				if (
					!(await stillSignedIn()) ||
					ws !== socket ||
					ws.readyState !== WebSocket.OPEN ||
					(config.capabilities !== undefined && !config.capabilities?.terminal) ||
					(config.revision ?? 1) !== report.revision
				)
					return false;
				if (!sent) ws.send(JSON.stringify(body));
				legacy.set(report.jobId, Date.now() + REFRESH_EVERY_MS);
				return false;
			}
			if ([400, 403, 410].includes(error.status)) return true;
			throw error;
		}
	}

	async function stillSignedIn() {
		const saved = await loadConfig();
		if (stopped) return false;
		if (!sameBinding(saved, config)) {
			shutdown();
			return false;
		}
		config = saved;
		return true;
	}

	// Reconnect, the periodic refresh and simultaneous 401s share one rotation.
	let refreshing;
	function ensureFreshToken(rejected) {
		refreshing ??= rotate(rejected).finally(() => {
			refreshing = undefined;
		});
		return refreshing;
	}

	async function rotate(rejected) {
		if (!(await stillSignedIn())) return;
		if (!config.refreshToken || (rejected && config.accessToken !== rejected)) return config.accessToken;
		try {
			await refreshSession(config, AbortSignal.timeout(PROBE_TIMEOUT_MS));
		} catch (err) {
			log(`[yonder-headless] token refresh failed: ${err.message}`);
		}
		// A CLI status refresh may have won the local commit. Logout or a different
		// login must stop this daemon even when the network request failed.
		if (await stillSignedIn()) return config.accessToken;
	}

	async function postResult(commandId, payload, signal, checkedToken) {
		const token = await checkedToken?.();
		if (signal?.aborted || (!token && !(await stillSignedIn()))) return;
		const initial = token || config.accessToken;
		const endpoint = `/v1/connector-commands/${encodeURIComponent(commandId)}/result`;
		const body = checkedToken && !token ? { ok: false, error: "permission_denied" } : payload;
		const send = (token) => apiRequest(serverUrl, endpoint, { method: "POST", token, body, signal });
		try {
			await send(initial);
		} catch (err) {
			if (err.status !== 401 || !config.refreshToken) throw err;
			const fresh = await ensureFreshToken(initial);
			if (fresh && (!checkedToken || (await checkedToken())) && !signal?.aborted) await send(fresh);
		}
	}

	async function currentGrants() {
		const result = await apiRequest(serverUrl, "/v1/connectors", {
			token: config.accessToken,
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		return result?.items;
	}

	const activeReads = new Map();
	async function handleCommand(command, ws, lifetime) {
		const now = Date.now();
		for (const [id, deadline] of seen) if (deadline <= now) seen.delete(id);
		if (
			typeof command.id !== "string" ||
			!command.id ||
			command.id === "." ||
			command.id === ".." ||
			seen.has(command.id)
		)
			return;
		// Claim before the first await: even a duplicate whose grant lookup fails
		// must not race the original receipt. The server owns dispatch and expiry.
		const deadline = Date.parse(command.expiresAt);
		if (deadline > now) seen.set(command.id, deadline);
		const reading = command.connectorId === "local-files" || command.operation === "asset_original";
		const controller = reading && deadline > now ? new AbortController() : null;
		const signal = controller
			? AbortSignal.any([lifetime, controller.signal, AbortSignal.timeout(Math.min(deadline - now, 2_147_483_647))])
			: undefined;
		if (controller) activeReads.set(command.id, { command, controller });
		async function checkedToken() {
			const grants = await currentGrants();
			if (!(await stillSignedIn()) || ws !== socket || ws.readyState !== WebSocket.OPEN || signal?.aborted) return;
			if (allowedCommand(config, command, grants)) return config.accessToken;
		}
		let payload;
		try {
			if (!(await checkedToken())) {
				payload = { ok: false, error: "permission_denied" };
			} else if (command.operation === "shell" || command.operation === "shell_job") {
				payload = await terminal.run(command);
			} else if ((reading || command.path?.startsWith("~")) && !validReadPath(command)) {
				payload = { ok: false, error: "path_invalid" };
			} else if (command.operation === "asset_original") {
				payload = await uploadOriginal(serverUrl, command, checkedToken, signal);
			} else {
				payload = await runFileOperation(command, signal);
			}
		} catch (err) {
			payload = { ok: false, error: mapFsError(err) };
		}
		try {
			if (signal?.aborted) return;
			await postResult(
				command.id,
				payload,
				signal,
				reading && payload.error !== "permission_denied" ? checkedToken : undefined,
			);
		} catch {
			if (!signal?.aborted) log(`[yonder-headless] post result failed (${command.id})`);
		} finally {
			if (controller) activeReads.delete(command.id);
		}
	}

	function reconnect(reason) {
		if (stopped) return;
		log(`[yonder-headless] disconnected (${reason}), reconnecting in ${backoffMs}ms`);
		const delay = backoffMs;
		backoffMs = Math.min(30_000, backoffMs * 2);
		setTimeout(() => void connect(), delay);
	}

	async function connect() {
		if (stopped) return;
		const token = await ensureFreshToken();
		if (stopped) return;
		if (!token) return reconnect("missing token");
		const ws = new WebSocket(realtimeUrl(serverUrl, token));
		socket = ws;
		const lifetime = new AbortController();
		let relay;
		let syncing = false;
		async function announce(grants) {
			const path = process.env.YONDER_HEADLESS_MODEL_CONFIG;
			if (!path || relay || syncing || lifetime.signal.aborted) return;
			syncing = true;
			try {
				const current = grants ?? (await currentGrants());
				if (!(await stillSignedIn()) || ws !== socket || stopped) return;
				relay = await openModelRelay(
					path,
					config,
					current,
					async (message, signal) => {
						// WebSocket has no drain event. Stop pulling upstream while
						// four full parts are queued, but leave control frames free.
						while (signal && ws.bufferedAmount >= 4 * 65536) await delay(16, undefined, { signal });
						signal?.throwIfAborted();
						if (ws !== socket || ws.readyState !== WebSocket.OPEN || stopped) throw new Error("connection_interrupted");
						ws.send(JSON.stringify(message));
					},
					AbortSignal.any([lifetime.signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
					lifetime.signal,
				);
			} catch (err) {
				if (!lifetime.signal.aborted)
					log(
						err.message === "endpoint_conflict"
							? "[yonder-headless] model endpoint conflict"
							: "[yonder-headless] model relay setup failed",
					);
			} finally {
				syncing = false;
			}
		}
		const disconnect = (reason) => {
			if (ws !== socket) return;
			socket = null;
			lifetime.abort();
			clearInterval(heartbeatTimer);
			heartbeatTimer = null;
			clearTimeout(watchdog);
			reconnect(reason);
		};
		// Do not wait for close: a half-open connection may never deliver it.
		const arm = () => {
			watchdog = setTimeout(() => {
				if (ws !== socket) return;
				disconnect("timeout");
				ws.close();
			}, PROBE_TIMEOUT_MS);
		};
		arm();

		let readyAttempt = 0;
		let previousReady;
		async function refreshReady() {
			if (ws !== socket || stopped) return;
			const attempt = ++readyAttempt;
			const grants = await currentGrants().catch(() => null);
			if (!(await stillSignedIn()) || ws !== socket || ws.readyState !== WebSocket.OPEN || readyAttempt !== attempt)
				return;
			if (!Array.isArray(grants)) {
				disconnect("grants unavailable");
				ws.close();
				return;
			}
			for (const { command, controller } of activeReads.values()) {
				if (!allowedCommand(config, command, grants)) controller.abort();
			}
			const connections = [];
			const writer = activeGrant(config, grants);
			const reader = activeReader(config, grants);
			if (writer) connections.push({ id: writer.id, revision: writer.revision, toolsVersion: TOOLS_VERSION });
			if (reader) connections.push({ id: reader.id, revision: reader.revision, toolsVersion: READ_TOOLS_VERSION });
			const frame = JSON.stringify({ type: "connector.ready", connections });
			if (previousReady === frame) return;
			previousReady = frame;
			ws.send(frame);
			if (heartbeatTimer) return;
			clearTimeout(watchdog);
			backoffMs = 1_000;
			log(`[yonder-headless] connected (${config.deviceName || config.deviceId}, connection=${config.connectionId})`);
			void announce(grants);
			void flush();
			heartbeatTimer = setInterval(() => {
				if (ws !== socket || stopped) return;
				arm();
				if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping", at: new Date().toISOString() }));
			}, HEARTBEAT_MS);
		}

		ws.addEventListener("open", refreshReady);
		ws.addEventListener("message", (event) => {
			if (ws !== socket || stopped) return;
			let msg;
			try {
				msg = JSON.parse(String(event.data));
			} catch {
				return;
			}
			if (msg?.type === "pong" && heartbeatTimer) {
				clearTimeout(watchdog);
				void announce();
				void flush();
			}
			if (msg?.type === "connectors.changed") void refreshReady();
			if (msg?.type === "connector.command.cancelled") activeReads.get(msg.commandId)?.controller.abort();
			if (relay && (msg?.type === "provider.relay.request" || msg?.type === "provider.relay.cancel"))
				void relay(msg).catch(() => log("[yonder-headless] model relay closed"));
			if (msg?.type === "connector.command" && msg.command) {
				void handleCommand(msg.command, ws, lifetime.signal);
			}
		});

		ws.addEventListener("close", (event) => disconnect(`code=${event.code}`));

		ws.addEventListener("error", () => {
			// close event handles reconnect
		});
	}

	refreshTimer = setInterval(() => void ensureFreshToken(), REFRESH_EVERY_MS);
	refreshTimer.unref?.();

	const shutdown = () => {
		if (stopped) return;
		stopped = true;
		clearTimeout(watchdog);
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

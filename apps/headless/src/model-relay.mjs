import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { isAbsolute } from "node:path";
import { apiRequest, DEFAULT_SERVER_URL } from "./config.mjs";

const protocol = "openai-responses";
const mode = "device-local";
const maxRequestBytes = 16_777_216;
const errors = new Set([
	"endpoint_unavailable",
	"upstream_rejected",
	"model_not_found",
	"invalid_response",
	"timeout",
	"quota_exhausted",
	"insufficient_quota",
	"rate_limited",
	"connection_interrupted",
]);
const fields = new Set([
	"model",
	"input",
	"instructions",
	"stream",
	"store",
	"tools",
	"reasoning",
	"max_output_tokens",
	"tool_choice",
	"parallel_tool_calls",
]);

function check(value, code = "invalid_response", fault) {
	if (!value) throw Object.assign(new Error(code), { fault });
}

// Project local declarations explicitly. Never send socket paths or extra configuration fields.
function declarations(entries) {
	check(Array.isArray(entries) && entries.length && entries.length <= 16);
	const seen = new Set();
	return entries.map(({ endpointId, revision, name, models }) => {
		check(
			typeof endpointId === "string" &&
				/^[0-9a-f]{8}-[0-9a-f]{4}-[45][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(endpointId) &&
				!seen.has(endpointId),
		);
		seen.add(endpointId);
		check(Number.isSafeInteger(revision) && revision >= 1 && revision <= 2147483647);
		check(
			typeof name === "string" &&
				name.trim() &&
				name.length <= 60 &&
				!/[:/@\\]/u.test(name) &&
				![...name].some((c) => c.charCodeAt(0) < 32),
		);
		check(Array.isArray(models) && models.length === 1);
		const [{ id, efforts }] = models;
		check(typeof id === "string" && id.trim() === id && id.length > 0 && id.length <= 200);
		check(
			efforts === undefined ||
				(Array.isArray(efforts) && efforts.every((e) => ["off", "low", "medium", "high", "max"].includes(e))),
		);
		return { endpointId, revision, name, protocol, models: [{ id, ...(efforts ? { efforts } : {}) }] };
	});
}

export async function openModelRelay(path, config, grants, send, signal, disconnected) {
	const { deviceId, serverUrl = DEFAULT_SERVER_URL, accessToken: token } = config;
	const local = JSON.parse(await readFile(path, "utf8"));
	check(deviceId && local.deviceId === deviceId && local.serverUrl === serverUrl);
	const url = new URL(serverUrl);
	check(
		!url.username &&
			!url.password &&
			(url.protocol === "https:" || /^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/u.test(serverUrl)),
	);
	check(grants.some((g) => g.currentDevice === true && g.deviceId === deviceId && g.id === config.connectionId));
	check(isAbsolute(local.socketPath));
	const endpoints = declarations(local.endpoints);
	// device-sync replaces the device's list. Never submit a partial list over another binding.
	const { items } = await apiRequest(serverUrl, "/v1/providers", { token, signal });
	check(
		Array.isArray(items) &&
			items.every(
				(row) =>
					(row.target?.deviceId ?? row.deviceId) !== deviceId ||
					(row.protocol === protocol &&
						endpoints.some((e) => e.endpointId === (row.target?.endpointId ?? row.endpointId))),
			),
		"endpoint_conflict",
	);
	const result = await apiRequest(serverUrl, "/v1/providers/device-sync", {
		method: "PUT",
		token,
		signal,
		body: { deviceId, endpoints },
	});
	check(result?.ok && Array.isArray(result.synced));
	const approved = endpoints.filter((e) =>
		result.synced.some((s) => s.endpointId === e.endpointId && s.enabled === true),
	);
	signal.throwIfAborted();
	await send({
		type: "provider.relay.ready",
		endpoints: approved.map(({ endpointId, revision, name }) => ({
			endpointId,
			revision,
			label: name,
			protocol,
			maxRequestBytes,
			streamIdle: true,
		})),
	});
	return modelRelay(local.socketPath, approved, send, disconnected);
}

function post(socketPath, endpoint, body, signal) {
	return new Promise((resolve, reject) => {
		const req = request(
			{
				socketPath,
				path: "/v1/responses",
				method: "POST",
				agent: false,
				signal,
				headers: {
					"content-type": "application/json",
					accept: "text/event-stream",
					"x-yonder-endpoint-id": endpoint.endpointId,
					"x-yonder-revision": String(endpoint.revision),
				},
			},
			resolve,
		);
		req.on("error", reject);
		req.end(body);
	});
}

// An incomplete envelope can echo instructions and partial tool arguments.
// Only the stop reason, counts and presence of a call are needed to resume.
function outputLimit(response) {
	const usage = {};
	for (const key of ["input_tokens", "output_tokens", "total_tokens"]) {
		const count = response.usage?.[key];
		if (Number.isSafeInteger(count) && count >= 0) usage[key] = count;
	}
	const cached = response.usage?.input_tokens_details?.cached_tokens;
	if (Number.isSafeInteger(cached) && cached >= 0) usage.input_tokens_details = { cached_tokens: cached };
	return {
		type: "response.incomplete",
		response: {
			status: "incomplete",
			incomplete_details: { reason: "max_output_tokens" },
			usage: Object.keys(usage).length ? usage : undefined,
			output: response.output?.some((item) => item.type === "function_call") ? [{ type: "function_call" }] : undefined,
		},
	};
}

function upstreamFailure({ error, fault }) {
	const code = errors.has(error) ? error : "upstream_rejected";
	if (code === "invalid_response" && (fault === "astra_frame_bytes" || fault === "astra_sse"))
		return Object.assign(new Error(code), { fault });
	return new Error(code);
}

async function* events(response) {
	let sawText = false;
	response.setEncoding("utf8");
	let pending = "";
	if (response.statusCode !== 200) {
		for await (const part of response) {
			pending += part;
			check(pending.length <= 4096);
		}
		throw upstreamFailure(JSON.parse(pending));
	}
	check(response.headers["content-type"]?.split(";")[0] === "text/event-stream");
	for await (const part of response) {
		pending = (pending + part).replaceAll("\r\n", "\n");
		while (true) {
			const index = pending.indexOf("\n\n");
			if (index === -1) break;
			const frame = pending.slice(0, index);
			pending = pending.slice(index + 2);
			const raw = frame
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5))
				.join("\n");
			if (!raw) continue;
			const event = JSON.parse(raw);
			check(typeof event?.type === "string");
			const r = event.response;
			const limited =
				event.type === "response.incomplete" &&
				r?.incomplete_details?.reason === "max_output_tokens" &&
				(r.status == null || r.status === "incomplete");
			if (
				event.type === "error" ||
				event.type === "response.failed" ||
				event.error != null ||
				r?.error != null ||
				(event.type === "response.incomplete" && !limited) ||
				(event.type === "response.completed" && r?.status != null && r.status !== "completed")
			) {
				throw upstreamFailure(event);
			}
			if (event.type === "response.output_text.delta" && event.delta) sawText = true;
			if (limited && !sawText) {
				let text = "";
				for (const item of r.output ?? []) {
					if (item.type !== "message" || item.role !== "assistant") continue;
					for (const part of item.content ?? [])
						if (part.type === "output_text" && typeof part.text === "string") text += part.text;
				}
				if (text) yield { type: "response.output_text.delta", delta: text };
			}
			yield limited ? outputLimit(r) : event;
			if (limited || event.type === "response.completed") return;
		}
		check(Buffer.byteLength(pending) <= 65536, "invalid_response", "frame_bytes");
	}
	throw new Error("connection_interrupted");
}

// A timer can flush while the next read is blocked. Await each write before
// accepting another frame so neither a slow socket nor a timer can reorder data.
async function stream(response, chunk, progress) {
	let batch = "",
		bytes = 0,
		writing,
		timer;
	function flush() {
		clearTimeout(timer);
		timer = undefined;
		if (batch) {
			writing = chunk(batch);
			batch = "";
			bytes = 0;
		}
		return writing;
	}
	try {
		for await (const event of events(response)) {
			if (writing) await writing;
			const frame = `data: ${JSON.stringify(event)}\n\n`;
			const size = Buffer.byteLength(frame);
			check(size <= 65536, "invalid_response", "frame_bytes");
			if (event.delta || event.type === "response.output_item.added") progress();
			if (bytes + size > 65536) await flush();
			batch += frame;
			bytes += size;
			if (!writing) await flush();
			else timer ??= setTimeout(() => flush().catch((error) => response.destroy(error)), 64);
		}
		await flush();
		await chunk("data: [DONE]\n\n");
	} catch (error) {
		if (error.message === "connection_interrupted" || error.code === "ECONNRESET") await flush();
		throw error;
	} finally {
		clearTimeout(timer);
		await writing;
	}
}

function modelRelay(socketPath, endpoints, send, disconnected) {
	const running = new Map();
	return async (msg) => {
		if (disconnected.aborted || msg?.mode !== mode) return;
		const { relayId, operation, body } = msg;
		if (typeof relayId !== "string" || !/^[a-z0-9_-]{1,100}$/iu.test(relayId)) return;
		if (msg.type === "provider.relay.cancel") return running.get(relayId)?.abort();
		if (msg.type !== "provider.relay.request" || running.has(relayId)) return;
		const cancel = new AbortController();
		const remaining = Date.parse(msg.expiresAt) - Date.now();
		// Only a new gateway can opt in. Older peers still enforce an absolute
		// deadline and count every transport part, including the final marker.
		const idle = msg.streamIdle === true && operation === "chat";
		const deadline = new AbortController();
		const timer = setTimeout(() => deadline.abort(), idle ? 300_000 : Math.min(120000, Math.max(1, remaining || 1)));
		timer.unref?.();
		const signal = AbortSignal.any([deadline.signal, cancel.signal, disconnected]);
		let seq = 0,
			total = 0,
			response;
		async function chunk(part) {
			signal.throwIfAborted();
			const bytes = Buffer.byteLength(part);
			total += bytes;
			check(bytes <= 65536, "invalid_response", "frame_bytes");
			check(total <= 2097152, "invalid_response", "total_bytes");
			check(idle || seq < 2048, "invalid_response", "part_count");
			if (!seq)
				await send({
					type: "provider.relay.head",
					mode,
					relayId,
					status: 200,
					contentType: operation === "discover" ? "application/json" : "text/event-stream",
				});
			signal.throwIfAborted();
			await send({ type: "provider.relay.chunk", mode, relayId, seq, part }, signal);
			seq++;
		}
		let error, fault;
		try {
			const endpoint = endpoints.find((e) => e.endpointId === msg.endpointId && e.revision === msg.revision);
			check(endpoint && msg.protocol === protocol, "endpoint_unavailable");
			check(remaining > 0 && remaining <= 125000, "timeout");
			check(msg.url === undefined && msg.headers === undefined, "upstream_rejected");
			check(running.size < 12, "rate_limited");
			running.set(relayId, cancel);
			if (operation === "discover" && body === undefined) {
				await chunk(JSON.stringify({ data: endpoint.models.map(({ id }) => ({ id })) }));
			} else {
				check(
					operation === "chat" &&
						body?.stream === true &&
						body.store === false &&
						Array.isArray(body.input) &&
						body.input.length &&
						Object.keys(body).every((k) => fields.has(k)),
					"upstream_rejected",
				);
				check(
					endpoint.models.some((m) => m.id === body.model),
					"model_not_found",
				);
				const encoded = JSON.stringify(body);
				check(Buffer.byteLength(encoded) <= maxRequestBytes, "upstream_rejected");
				response = await post(socketPath, endpoint, encoded, signal);
				await stream(response, chunk, () => idle && timer.refresh());
			}
		} catch (err) {
			error = deadline.signal.aborted
				? "timeout"
				: errors.has(err.message)
					? err.message
					: err instanceof SyntaxError
						? "invalid_response"
						: seq
							? "connection_interrupted"
							: "endpoint_unavailable";
			if (error === "invalid_response") fault = err.fault ?? "sse";
			if (idle && deadline.signal.aborted) fault = "idle";
		} finally {
			clearTimeout(timer);
			response?.destroy();
			running.delete(relayId);
		}
		if (!disconnected.aborted && !cancel.signal.aborted)
			await send({
				type: "provider.relay.end",
				mode,
				relayId,
				nextSeq: seq,
				...(error ? { error, stage: fault?.startsWith("astra_") ? "astra" : "headless" } : {}),
				...(fault ? { fault } : {}),
			});
	};
}

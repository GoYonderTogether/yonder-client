import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { openModelRelay } from "./model-relay.mjs";

describe("Headless streamed model replies", { skip: process.platform === "win32", timeout: 60_000 }, () => {
	const delta = 'data: {"type":"response.output_text.delta","delta":"x"}\n\n';
	const complete = 'data: {"type":"response.completed"}\n\n';
	const done = "data: [DONE]\n\n";
	const cycle = () => new Promise((resolve) => setImmediate(resolve));
	async function firstChunk(sent) {
		for (let i = 0; sent.length < 2 && i < 100; i++) await cycle();
		assert.equal(sent[1]?.seq, 0);
	}
	async function fixture(t, beforeSend) {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yr-"));
		const socketPath = path.join(dir, "local.sock");
		const file = path.join(dir, "local.json");
		const endpointId = "00000000-0000-4000-8000-000000000001";
		const config = { serverUrl: "http://127.0.0.1:18090", deviceId: "dev", connectionId: "link" };
		const endpoint = { endpointId, revision: 1, name: "Local", models: [{ id: "local" }] };
		await writeFile(file, JSON.stringify({ ...config, socketPath, endpoints: [endpoint] }));
		const server = createServer((req, res) => {
			req.resume();
			req.on("end", () => server.emit("reply", res));
		});
		const lifetime = new AbortController();
		t.after(async () => {
			lifetime.abort();
			server.closeAllConnections();
			server.close();
			await rm(dir, { recursive: true, force: true });
		});
		server.listen(socketPath);
		await once(server, "listening");
		t.mock.method(globalThis, "fetch", async (url) =>
			Response.json(
				url.endsWith("/v1/providers") ? { items: [] } : { ok: true, synced: [{ endpointId, enabled: true }] },
			),
		);
		const sent = [];
		const send = async (message, signal) => {
			await beforeSend?.(message, signal);
			sent.push(message);
		};
		const grants = [{ id: "link", currentDevice: true, deviceId: "dev" }];
		const relay = await openModelRelay(file, config, grants, send, lifetime.signal, lifetime.signal);
		assert.equal(sent[0].type, "provider.relay.ready");
		assert.equal(sent[0].endpoints[0].streamIdle, true);
		return async (streamIdle = true) => {
			sent.length = 0;
			const request = {
				type: "provider.relay.request",
				mode: "device-local",
				protocol: "openai-responses",
				operation: "chat",
				relayId: "test",
				endpointId,
				revision: 1,
				expiresAt: new Date(Date.now() + 119000).toISOString(),
				...(streamIdle ? { streamIdle } : {}),
				body: { model: "local", stream: true, store: false, input: [{ role: "user", content: "hello" }] },
			};
			const pending = relay(request);
			const [res] = await once(server, "reply");
			res.setHeader("content-type", "text/event-stream");
			return {
				res,
				pending,
				sent,
				output: () => sent.map((m) => m.part).join(""),
				cancel: () => relay({ ...request, type: "provider.relay.cancel" }),
			};
		};
	}

	it("preserves fast bursts, exact byte limits and the accepted prefix on premature EOF", async (t) => {
		const start = await fixture(t);
		for (const n of [2046, 2047, 4096]) {
			const { res, pending, sent, output } = await start();
			res.end(delta.repeat(n) + complete);
			await pending;
			assert.equal(output(), delta.repeat(n) + complete + done);
			assert.equal(sent.at(-1).nextSeq, sent.length - 2);
			assert.ok(sent.at(-1).nextSeq < 2048);
			assert.equal(sent.at(-1).error, undefined);
		}
		const frame = (bytes) => delta.replace('"x"', JSON.stringify("x".repeat(bytes - delta.length + 1)));
		const full = frame(65536);
		for (const extra of [0, 1]) {
			const { res, pending, sent, output } = await start();
			res.end(full.repeat(31) + frame(65536 - complete.length - done.length + extra) + complete);
			await pending;
			assert.equal(sent.at(-1).fault, extra ? "total_bytes" : undefined);
			assert.equal(sent.at(-1).error, extra ? "invalid_response" : undefined);
			if (!extra) assert.equal(output().length, 2 * 1024 * 1024);
		}
		for (const [source, fault] of [
			[frame(65537), "frame_bytes"],
			["data: {\n\n", "sse"],
		]) {
			const { res, pending, sent } = await start();
			res.end(source);
			await pending;
			assert.equal(sent.at(-1).fault, fault);
			assert.equal(sent.at(-1).stage, "headless");
		}
		const { res, pending, sent, output } = await start();
		res.end(`${delta.repeat(2)}data: {`);
		await pending;
		assert.equal(output(), delta.repeat(2));
		assert.equal(sent.at(-1).error, "connection_interrupted");
	});

	it("forwards only recognized upstream diagnostics in HTTP or SSE errors", async (t) => {
		const start = await fixture(t);
		for (const fault of ["astra_frame_bytes", "astra_sse", "private"]) {
			const { res, pending, sent } = await start();
			const body = JSON.stringify({ type: "error", error: "invalid_response", fault });
			if (fault === "astra_frame_bytes") res.writeHead(502).end(body);
			else res.end(`data: ${body}\n\n`);
			await pending;
			assert.equal(sent.at(-1).error, "invalid_response");
			assert.equal(sent.at(-1).stage, fault === "private" ? "headless" : "astra");
			assert.equal(sent.at(-1).fault, fault === "private" ? "sse" : fault);
		}
	});

	it("flushes while waiting for input and retires the absolute deadline and part cap only on negotiation", async (t) => {
		const start = await fixture(t);
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const { res, pending, sent, output } = await start();
		res.write(delta.repeat(2));
		await firstChunk(sent);
		assert.equal(output(), delta);
		t.mock.timers.tick(64);
		await cycle();
		assert.equal(output(), delta.repeat(2));
		for (let i = 0; i < 2050; i++) {
			res.write(delta);
			await cycle();
			await cycle();
			t.mock.timers.tick(64);
		}
		res.end(complete);
		await pending;
		assert.equal(output(), delta.repeat(2052) + complete + done);
		assert.ok(sent.at(-1).nextSeq > 2048);
		assert.equal(sent.at(-1).error, undefined);
		for (const idle of [true, false]) {
			const call = await start(idle);
			call.res.write(delta);
			await firstChunk(call.sent);
			t.mock.timers.tick(60_000);
			call.res.write(": keep-alive\n\n");
			await cycle();
			t.mock.timers.tick(idle ? 240_001 : 59_001);
			await call.pending;
			assert.equal(call.sent.at(-1).error, "timeout");
			assert.equal(call.sent.at(-1).fault, idle ? "idle" : undefined);
		}
	});

	it("stops pulling through a blocked write and cancels without sending a late chunk or end", async (t) => {
		const blocked = Promise.withResolvers();
		const start = await fixture(t, async (message, signal) => {
			if (message.seq !== 1) return;
			blocked.resolve();
			await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
		});
		const { res, sent, pending, cancel, output } = await start();
		res.write(delta.repeat(2));
		await blocked.promise;
		res.end(delta + complete);
		await cycle();
		await cancel();
		await pending;
		assert.equal(output(), delta);
		assert.deepEqual(
			sent.map((m) => m.type),
			["provider.relay.head", "provider.relay.chunk"],
		);
	});
});

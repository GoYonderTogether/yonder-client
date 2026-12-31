import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runDaemon, TOOLS_VERSION } from "./daemon.mjs";
import { runFileOperation } from "./files.mjs";
import { openModelRelay } from "./model-relay.mjs";
import { TerminalRunner } from "./terminal.mjs";

describe("@yonder/headless file and terminal operations", () => {
	for (const operation of ["search", "index"]) {
		it(`reports a stop reason only when ${operation} has more matches than the limit`, async (t) => {
			const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-page-"));
			t.after(() => rm(dir, { recursive: true, force: true }));
			const args = operation === "search" ? { query: "match", limit: 2 } : { limit: 2 };
			if (operation === "search") await writeFile(path.join(dir, "other"), "");
			for (const name of ["match1", "match2"]) await writeFile(path.join(dir, name), "");
			const read = () => runFileOperation({ operation, path: dir, args });
			const full = await read();
			assert.equal(full.result.entries.length, 2);
			assert.equal(full.result.truncated, false);
			assert.equal(Object.hasOwn(full.result, "stopReason"), false);
			await writeFile(path.join(dir, "match3"), "");
			const clipped = await read();
			assert.equal(clipped.result.entries.length, 2);
			assert.equal(clipped.result.truncated, true);
			assert.equal(clipped.result.stopReason, "results");
		});
	}

	it("counts terminated lines like native reads and hashes the original bytes on every page", async (t) => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-lines-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const file = path.join(dir, "records.jsonl");
		for (const [source, offset, limit, content, endLine, totalLines, truncated] of [
			["", 1, 2, "", 0, 0, false],
			["\n", 1, 2, "", 1, 1, false],
			["{}\n".repeat(9), 1, 9, Array(9).fill("{}").join("\n"), 9, 9, false],
			["one\ntwo\nthree\n", 2, 2, "two\nthree", 3, 3, false],
			["one\ntwo\nthree", 2, 2, "two\nthree", 3, 3, false],
			["甲\r\n\r\n乙\r\n", 1, 2, "甲\n", 2, 3, true],
			["甲\r\n\r\n乙\r\n", 3, 2, "乙", 3, 3, false],
			["甲\r\n\r\n乙\r\n", 4, 2, "", 3, 3, false],
			["x\n".repeat(401), 1, undefined, Array(400).fill("x").join("\n"), 400, 401, true],
		]) {
			await writeFile(file, source);
			const read = await runFileOperation({ operation: "read", path: file, args: { offset, limit } });
			assert.deepEqual(read.result, {
				kind: "read",
				path: file,
				content,
				truncated,
				startLine: offset,
				endLine,
				totalLines,
				hash: createHash("sha256").update(source).digest("hex"),
			});
		}
	});

	it("advertises v6 and reports file reads and grep hits by line", async (t) => {
		assert.equal(TOOLS_VERSION, 6);
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-v6-"));
		t.after(() => rm(dir, { recursive: true, force: true }));
		const file = path.join(dir, "lines.txt");
		const content = "first\n中文 target\nlast";
		const created = await runFileOperation({ operation: "create", path: file, args: { content } });
		const read = await runFileOperation({ operation: "read", path: file, args: { offset: 2, limit: 1 } });
		assert.deepEqual(read.result, {
			kind: "read",
			path: file,
			content: "中文 target",
			truncated: true,
			startLine: 2,
			endLine: 2,
			totalLines: 3,
			hash: created.result.hash,
		});
		const grep = await runFileOperation({ operation: "grep", path: file, args: { query: "target" } });
		assert.deepEqual(grep.result, {
			kind: "grep",
			path: file,
			matches: [{ path: file, line: 2, text: "中文 target" }],
			truncated: false,
		});
		for (const request of [
			{ operation: "read", args: { byteOffset: 6 } },
			{ operation: "grep", args: { query: "target", output: "files" } },
		]) {
			assert.deepEqual(await runFileOperation({ ...request, path: file }), { ok: false, error: "operation_failed" });
		}
	});

	it("supports create, read, edit, grep, search, list, delete, and restore", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-test-"));
		process.env.YONDER_HEADLESS_DATA = path.join(dir, "data");
		try {
			const file = path.join(dir, "hello.txt");
			const created = await runFileOperation({
				operation: "create",
				path: file,
				args: { content: "line1\nhello world\n" },
			});
			assert.equal(created.ok, true);
			assert.equal(created.result.kind, "create");

			const read1 = await runFileOperation({ operation: "read", path: file });
			assert.equal(read1.ok, true);
			assert.match(read1.result.content, /hello world/);

			const edited = await runFileOperation({
				operation: "edit",
				path: file,
				args: { expectedHash: read1.result.hash, oldString: "world", newString: "yonder" },
			});
			assert.equal(edited.ok, true);
			assert.equal(edited.result.replacements, 1);

			const grepped = await runFileOperation({ operation: "grep", path: dir, args: { query: "yonder" } });
			assert.equal(grepped.ok, true);
			assert.equal(grepped.result.matches.length, 1);

			const listed = await runFileOperation({ operation: "list", path: dir });
			assert.equal(listed.ok, true);
			assert.ok(listed.result.entries.some((e) => e.name === "hello.txt"));

			const del = await runFileOperation({
				operation: "delete",
				path: file,
				args: { expectedHash: edited.result.hash },
			});
			assert.equal(del.ok, true);
			assert.ok(del.result.recoveryId);

			const restored = await runFileOperation({
				operation: "restore",
				path: file,
				args: { recoveryId: del.result.recoveryId },
			});
			assert.equal(restored.ok, true);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("supports foreground shell and background shell_job lifecycle", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "yonder-headless-term-"));
		process.env.YONDER_HEADLESS_DATA = path.join(dir, "data");
		try {
			const runner = new TerminalRunner();
			const res = await runner.run({
				operation: "shell",
				args: { command: "echo yonder-ok", workdir: dir },
			});
			assert.equal(res.ok, true);
			assert.equal(res.result.status, "done");
			assert.equal(res.result.exitCode, 0);
			assert.match(res.result.output, /yonder-ok/);

			const bg = await runner.run({
				operation: "shell",
				args: { command: "echo bg-line && sleep 0.2", workdir: dir, background: true },
			});
			assert.equal(bg.ok, true);
			assert.equal(bg.result.status, "running");
			const jobId = bg.result.jobId;

			const waited = await runner.run({ operation: "shell_job", args: { action: "wait", jobId, timeoutMs: 5000 } });
			assert.equal(waited.ok, true);
			assert.equal(waited.result.running, false);

			const log = await runner.run({ operation: "shell_job", args: { action: "log", jobId, offset: 0 } });
			assert.equal(log.ok, true);
			assert.match(log.result.output, /bg-line/);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("headless capability consent", () => {
	it("login without a choice leaves the existing config untouched", async () => {
		const { execFileSync } = await import("node:child_process");
		const { writeFile, readFile } = await import("node:fs/promises");
		const { fileURLToPath } = await import("node:url");
		const dir = await mkdtemp(path.join(os.tmpdir(), "headless-login-"));
		try {
			const config = path.join(dir, "config.json");
			await writeFile(config, "{}");
			const output = execFileSync(
				process.execPath,
				[fileURLToPath(new URL("./cli.mjs", import.meta.url)), "login", "--server", "http://127.0.0.1:1"],
				{ env: { YONDER_HEADLESS_CONFIG: config }, encoding: "utf8", timeout: 4000 },
			);
			assert.match(output, /--file-tools（文件修改）/);
			assert.equal(await readFile(config, "utf8"), "{}");
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("flags are independent and old configs are bounded by the same live grant and revision", async () => {
		const { loginCapabilities, allowedCommand } = await import("./permissions.mjs");
		assert.equal(loginCapabilities({}), null);
		assert.equal(loginCapabilities({ terminal: "false" }), null);
		const terminal = loginCapabilities({ terminal: true });
		const files = loginCapabilities({ "file-tools": true });
		assert.deepEqual(terminal, { fileTools: false, terminal: true, desktop: false, browser: false });
		assert.deepEqual(files, { ...terminal, fileTools: true, terminal: false });
		const both = loginCapabilities({ "file-tools": true, terminal: true });
		const old = { connectionId: "a", deviceId: "d", revision: 3 };
		const grant = {
			id: "a",
			deviceId: "d",
			revision: 3,
			scope: "device",
			connectorId: "computer-control",
			capabilities: both,
			currentDevice: true,
		};
		const command = {
			...grant,
			connectionId: "a",
			operation: "shell",
			expiresAt: new Date(Date.now() + 60000).toISOString(),
		};
		assert.equal(allowedCommand(old, command, [grant]), true);
		assert.equal(allowedCommand(old, command, []), false);
		assert.equal(allowedCommand(old, command, [{ ...grant, capabilities: files }]), false);
		assert.equal(allowedCommand({ ...old, capabilities: files }, command, [grant]), false);
		assert.equal(allowedCommand({ ...old, capabilities: terminal }, { ...command, operation: "read" }, [grant]), false);
		for (const operation of ["create", "edit", "delete", "restore"]) {
			const read = { ...grant, id: "read", connectorId: "local-files" };
			assert.equal(allowedCommand({ ...old, capabilities: files }, { ...command, operation }, [grant, read]), true);
			assert.equal(allowedCommand(old, { ...command, operation }, [grant]), false);
			assert.equal(allowedCommand(old, { ...command, operation }, [grant, { ...read, scope: "folder" }]), false);
			assert.equal(allowedCommand(old, { ...command, operation }, [grant, { ...read, deviceId: "other" }]), false);
		}
		for (const operation of ["list", "read", "grep", "search", "index"]) {
			for (const config of [old, { ...old, capabilities: files }, { ...old, capabilities: both }]) {
				assert.equal(allowedCommand(config, { ...command, operation }, [grant]), false, operation);
			}
		}
		for (const change of [
			{ connectionId: "other" },
			{ deviceId: "x" },
			{ revision: 1 },
			{ expiresAt: "invalid" },
			{ operation: "unknown" },
			{ capabilities: files },
		]) {
			assert.equal(allowedCommand(old, { ...command, ...change }, [grant]), false);
		}
		for (const change of [{ currentDevice: false }, { deviceId: "x" }, { revision: 2 }, { scope: "folder" }]) {
			assert.equal(allowedCommand(old, command, [{ ...grant, ...change }]), false);
		}
	});
});

describe("headless loopback gateway", () => {
	async function fixture(t) {
		const { createServer } = await import("node:http");
		const { spawn } = await import("node:child_process");
		const { fileURLToPath } = await import("node:url");
		const { readFile } = await import("node:fs/promises");
		const dir = await mkdtemp(path.join(os.tmpdir(), "headless-loopback-"));
		const config = path.join(dir, "login.json");
		const calls = [];
		const mock = { grants: [], refuse: false };
		const server = createServer(async (req, res) => {
			let input = "";
			for await (const part of req) input += part;
			const body = input ? JSON.parse(input) : {};
			const route = `${req.method} ${req.url}`;
			calls.push({ route, body });
			const send = (data, code = 200) => {
				res.writeHead(code, { "content-type": "application/json" });
				res.end(JSON.stringify(data));
			};
			if (route === "POST /v1/auth/refresh") {
				mock.started();
				await mock.gate;
				return send({ accessToken: "late", refreshToken: "rotated" });
			}
			if (route === "POST /v1/auth/code") return send({ sent: true });
			if (route === "POST /v1/auth/password" || route === "POST /v1/auth/sign-in") {
				if (req.headers["x-yonder-client"] !== "shell" || !body.device?.installationId || !body.target)
					return send({}, 400);
				return send({ accessToken: "synthetic", refreshToken: "fixture", me: {} });
			}
			if (req.headers.authorization !== "Bearer synthetic") return send({}, 401);
			if (route === "GET /v1/devices")
				return send({
					items: [
						{ id: "other", current: false },
						{ id: "here", current: true },
					],
				});
			if (route === "GET /v1/connectors") return send({ items: mock.grants });
			if (route === "POST /v1/connectors") {
				if (mock.refuse && body.connectorId === "computer-control") return send({}, 403);
				return send({ ...body, id: `${body.connectorId}-test`, revision: 3, currentDevice: true });
			}
			if (route === "POST /v1/auth/sign-out" || route === "DELETE /v1/connectors/local-files-test")
				return send({ ok: true });
			send({}, 404);
		});
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		t.after(async () => {
			server.close();
			await rm(dir, { recursive: true, force: true });
		});
		const run = (args, lines = []) =>
			new Promise((resolve, reject) => {
				const proc = spawn(
					process.execPath,
					[
						fileURLToPath(new URL("./cli.mjs", import.meta.url)),
						...args,
						"--server",
						`http://127.0.0.1:${server.address().port}`,
						"--name",
						"test",
					],
					{ env: { HOME: dir, YONDER_HEADLESS_CONFIG: config }, timeout: 4000 },
				);
				proc.on("error", reject);
				proc.stdin.on("error", () => {});
				let output = "";
				proc.stdout.on("data", (chunk) => {
					output += chunk;
				});
				proc.stderr.on("data", (chunk) => {
					output += chunk;
				});
				proc.on("close", (code) => resolve({ code, output }));
				proc.stdin.end(`${lines.join("\n")}\n`);
			});
		return {
			mock,
			calls,
			run,
			config: () =>
				readFile(config, "utf8")
					.then(JSON.parse)
					.catch(() => null),
		};
	}

	it("uses password and current device, registers only terminal and signs out", async (t) => {
		const h = await fixture(t);
		const result = await h.run(["login", "--terminal"], ["test-target", "test-secret"]);
		assert.equal(h.calls[0]?.route, "POST /v1/auth/password");
		assert.equal(result.code, 0);
		assert.equal(result.output.includes("test-secret"), false);
		const saved = await h.config();
		assert.equal(saved.deviceId, "here");
		assert.equal(saved.revision, 3);
		assert.deepEqual(saved.capabilities, { terminal: true, fileTools: false, browser: false, desktop: false });
		assert.equal(h.calls.filter((c) => c.route === "POST /v1/connectors").length, 1);
		await h.run(["logout"]);
		assert.equal(h.calls.at(-1).route, "POST /v1/auth/sign-out");
		assert.equal(await h.config(), null);
	});
	it("only sends SMS after consent and requires separate consent for a new read grant", async (t) => {
		const h = await fixture(t);
		await h.run(["login", "--terminal"], ["test-target", "", "NO"]);
		assert.equal(h.calls.length, 0);
		const result = await h.run(["login", "--file-tools", "--read-files"], ["test-target", "", "YES", "000000", "YES"]);
		assert.equal(result.code, 0);
		assert.equal(h.calls[0].route, "POST /v1/auth/code");
		assert.equal(h.calls[0].body.purpose, "sign_in");
		assert.equal(h.calls[1].route, "POST /v1/auth/sign-in");
		assert.equal(h.calls[1].body.agreeTerms, true);
		assert.deepEqual(
			h.calls.filter((c) => c.route === "POST /v1/connectors").map((c) => c.body.connectorId),
			["local-files", "computer-control"],
		);
		assert.equal((await h.config()).capabilities.terminal, false);
	});
	it("does not silently add read access; rolls back only its new grant on failure", async (t) => {
		const h = await fixture(t);
		const flags = ["login", "--file-tools"];
		await h.run(flags, ["test-target", "test-secret"]);
		await h.run([...flags, "--read-files"], ["test-target", "test-secret", "NO"]);
		assert.equal(
			h.calls.some((c) => c.route === "POST /v1/connectors"),
			false,
		);
		h.mock.refuse = true;
		await h.run([...flags, "--read-files"], ["test-target", "test-secret", "YES"]);
		assert.equal(
			h.calls.some((c) => c.route === "DELETE /v1/connectors/local-files-test"),
			true,
		);
		assert.equal(await h.config(), null);
	});
	it("logout wins even if a concurrent status refresh completes later", async (t) => {
		const h = await fixture(t);
		await h.run(["login", "--terminal"], ["test-target", "test-secret"]);
		const started = Promise.withResolvers();
		const gate = Promise.withResolvers();
		h.mock.started = started.resolve;
		h.mock.gate = gate.promise;
		const status = h.run(["status"]);
		await Promise.race([
			started.promise,
			status.then(() => {
				throw new Error("missing refresh");
			}),
		]);
		try {
			await h.run(["logout"]);
		} finally {
			gate.resolve();
		}
		await status;
		assert.equal(await h.config(), null);
	});
	it("never rolls back an existing read grant", async (t) => {
		const h = await fixture(t);
		h.mock.grants = [
			{ id: "prior", deviceId: "here", currentDevice: true, connectorId: "local-files", scope: "device" },
		];
		h.mock.refuse = true;
		await h.run(["login", "--file-tools"], ["test-target", "test-secret"]);
		assert.deepEqual(
			h.calls.filter((c) => c.route === "POST /v1/connectors").map((c) => c.body.connectorId),
			["computer-control"],
		);
		assert.equal(
			h.calls.some((c) => c.route.startsWith("DELETE ")),
			false,
		);
		assert.equal(await h.config(), null);
	});
});

async function daemonFixture(t, { refreshToken, request } = {}) {
	const dir = await mkdtemp(path.join(os.tmpdir(), "headless-reconnect-"));
	const saved = process.env.YONDER_HEADLESS_CONFIG;
	const previousData = process.env.YONDER_HEADLESS_DATA;
	process.env.YONDER_HEADLESS_DATA = dir;
	const listeners = new Map(["SIGINT", "SIGTERM"].map((name) => [name, process.listeners(name)]));
	const sockets = [];
	const grant = {
		id: "link",
		deviceId: "dev",
		revision: 1,
		scope: "device",
		connectorId: "computer-control",
		capabilities: { terminal: true },
		currentDevice: true,
	};
	const OriginalSocket = globalThis.WebSocket;
	t.after(async () => {
		for (const [name, prior] of listeners)
			for (const fn of process.listeners(name)) if (!prior.includes(fn)) process.off(name, fn);
		globalThis.WebSocket = OriginalSocket;
		if (previousData === undefined) delete process.env.YONDER_HEADLESS_DATA;
		else process.env.YONDER_HEADLESS_DATA = previousData;
		if (saved === undefined) delete process.env.YONDER_HEADLESS_CONFIG;
		else process.env.YONDER_HEADLESS_CONFIG = saved;
		await rm(dir, { recursive: true, force: true });
	});
	process.env.YONDER_HEADLESS_CONFIG = path.join(dir, "config.json");
	const config = { accessToken: "fixture", refreshToken, connectionId: grant.id, deviceId: grant.deviceId };
	const replace = (value) => writeFile(process.env.YONDER_HEADLESS_CONFIG, JSON.stringify(value));
	await replace(config);
	globalThis.WebSocket = class {
		static OPEN = 1;
		readyState = 1;
		sent = [];
		handlers = {};
		constructor() {
			sockets.push(this);
		}
		addEventListener(name, handler) {
			this.handlers[name] = handler;
		}
		send(data) {
			this.sent.push(JSON.parse(data).type);
		}
		close() {
			this.readyState = 3;
		}
		message(data) {
			this.handlers.message({ data: JSON.stringify(data) });
		}
	};
	const calls = t.mock.method(TerminalRunner.prototype, "run", async () => ({ ok: true }));
	const receipts = [];
	t.mock.method(globalThis, "fetch", async (url, options) => {
		if (url.endsWith("/v1/connectors")) return Response.json({ items: [grant] });
		if (request) return request(url, options);
		if (url.endsWith("/shell-jobs/finished")) return Response.json({}, { status: 404 });
		receipts.push(url);
		throw new Error("receipt lost");
	});
	t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
	const wait = async (condition) => {
		const deadline = Date.now() + 2000;
		while (!condition() && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
		assert.ok(condition());
	};
	const command = {
		...grant,
		connectionId: grant.id,
		id: "first",
		operation: "shell",
		expiresAt: new Date(Date.now() + 60_000).toISOString(),
	};
	const frame = { type: "connector.command", command };
	t.mock.method(process, "exit", () => {});
	return { config, replace, wait, sockets, calls, receipts, frame };
}

it("sends only the protocol command prefix and bounded output for a completed terminal job", async (t) => {
	const { sockets, calls, frame, wait, receipts, config, replace } = await daemonFixture(t);
	calls.mock.restore();
	const previous = process.env.YONDER_HEADLESS_DATA;
	const dir = path.dirname(process.env.YONDER_HEADLESS_CONFIG);
	process.env.YONDER_HEADLESS_DATA = dir;
	t.after(() => {
		if (previous === undefined) delete process.env.YONDER_HEADLESS_DATA;
		else process.env.YONDER_HEADLESS_DATA = previous;
	});
	const logs = [];
	await runDaemon({ log: (message) => logs.push(message) });
	const ws = sockets[0];
	await ws.handlers.open();
	const events = [];
	ws.send = (data) => events.push(JSON.parse(data));
	const command =
		process.platform === "win32" ? "Write-Output ('a' * 18000 + 'done')" : "printf '%18000s' a; echo done";
	const args = { command: `${command} # ${"界".repeat(90)}`, workdir: dir };
	const send = (id, notify) => ws.message({ ...frame, command: { ...frame.command, id, args: { ...args, notify } } });
	send("silent", false);
	await wait(() => receipts.length === 1);
	send("normal");
	await wait(() => receipts.length === 2 && events.length > 0);
	assert.equal(events.length, 1);
	const [event] = events;
	assert.equal(event.type, "shell.job.finished");
	assert.equal(event.command, [...args.command].slice(0, 80).join(""));
	assert.equal(event.connectionId, frame.command.connectionId);
	assert.equal(event.status, "done");
	assert.equal(event.exitCode, 0);
	assert.ok(event.elapsedMs >= 0);
	assert.ok(Buffer.byteLength(event.outputTail) <= 16_384);
	assert.match(event.outputTail, /done\s*$/);
	assert.equal("outputPath" in event, false);
	ws.send = () => {
		throw new Error("send failed");
	};
	send("send-error");
	await wait(() => receipts.length === 3 && logs.some((line) => line.endsWith("completion unavailable")));
	ws.send = (data) => events.push(JSON.parse(data));

	// Hold the completion's grant check while the local terminal grant is removed.
	let requests = 0;
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	globalThis.fetch.mock.mockImplementation(async (url) => {
		if (!url.endsWith("/v1/connectors")) return Response.json({ ok: true });
		if (++requests === 2) {
			started.resolve();
			await release.promise;
		}
		return Response.json({ items: [{ ...frame.command, id: config.connectionId }] });
	});
	send("revoked");
	await started.promise;
	await replace({ ...config, capabilities: { terminal: false } });
	release.resolve();
	await wait(() => logs.some((line) => line.endsWith("completion withheld")));
	assert.equal(events.length, 1);
});

it("a late token refresh must not restore an older local capability mask", async (t) => {
	const { loadConfig, refreshSession } = await import("./config.mjs");
	const release = Promise.withResolvers();
	const { config, replace } = await daemonFixture(t, {
		refreshToken: "fixture-1",
		request: () => release.promise,
	});
	const pending = refreshSession(config);
	const restricted = { ...config, capabilities: { terminal: false, fileTools: false } };
	await replace(restricted);
	release.resolve(Response.json({ accessToken: "late", refreshToken: "rotated" }));
	await pending;
	const saved = await loadConfig();
	assert.deepEqual(saved.capabilities, restricted.capabilities);
	assert.equal(saved.refreshToken, "rotated");
});

it("never reconnects with stale credentials when a login changes during refresh", async (t) => {
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	const { config, sockets, replace } = await daemonFixture(t, {
		refreshToken: "fixture-1",
		request: async () => {
			started.resolve();
			await release.promise;
			return Response.json({ accessToken: "late", refreshToken: "rotated" });
		},
	});
	const startup = runDaemon({ log() {} });
	await started.promise;
	await replace({ ...config, deviceId: "other", connectionId: "other", refreshToken: "other" });
	release.resolve();
	await startup;
	assert.equal(sockets.length, 0);
	assert.equal(process.exit.mock.callCount(), 1);
});

it("does not submit a completed command after logout", async (t) => {
	const { sockets, calls, frame, wait, receipts } = await daemonFixture(t);
	const gate = Promise.withResolvers();
	calls.mock.mockImplementation(() => gate.promise);
	await runDaemon({ log() {} });
	await sockets[0].handlers.open();
	sockets[0].message(frame);
	await wait(() => calls.mock.callCount() === 1);
	await rm(process.env.YONDER_HEADLESS_CONFIG);
	gate.resolve({ ok: true });
	await wait(() => receipts.length || process.exit.mock.callCount());
	assert.equal(receipts.length, 0);
	assert.equal(process.exit.mock.callCount(), 1);
});

it("concurrent unauthorized receipts reuse the same rotation without re-running work", async (t) => {
	let refreshes = 0;
	let rejected = 0;
	let accepted = 0;
	const bothRejected = Promise.withResolvers();
	const { sockets, calls, wait, frame } = await daemonFixture(t, {
		refreshToken: "fixture-1",
		request: async (url, options) => {
			if (url.endsWith("/v1/auth/refresh")) {
				refreshes++;
				return Response.json({ accessToken: `access-${refreshes}`, refreshToken: `refresh-${refreshes}` });
			}
			if (options.headers.authorization === "Bearer access-1") {
				if (++rejected === 2) bothRejected.resolve();
				await bothRejected.promise;
				return Response.json({}, { status: 401 });
			}
			accepted++;
			return Response.json({});
		},
	});
	await runDaemon({ log() {} });
	await sockets[0].handlers.open();
	sockets[0].message(frame);
	sockets[0].message({ ...frame, command: { ...frame.command, id: "second" } });
	await wait(() => accepted === 2);
	assert.equal(rejected, 2);
	assert.equal(refreshes, 2);
	assert.equal(calls.mock.callCount(), 2);
});

it("recovers a stalled handshake and missing pong without replaying a command after a lost receipt", async (t) => {
	const { sockets, calls, receipts, wait, frame } = await daemonFixture(t);
	const { command } = frame;
	await runDaemon({ log() {} });
	t.mock.timers.tick(8_000);
	assert.equal(sockets[0].readyState, 3);
	t.mock.timers.tick(1_000);
	await wait(() => sockets.length === 2);
	const ws = sockets[1];
	await ws.handlers.open();
	t.mock.timers.tick(25_000);
	assert.deepEqual(ws.sent, ["connector.ready", "ping"]);
	ws.message({ type: "pong" });
	t.mock.timers.tick(8_000);
	assert.equal(ws.readyState, 1);
	ws.message(frame);
	ws.message(frame);
	await wait(() => receipts.length === 1);
	t.mock.timers.tick(17_000);
	t.mock.timers.tick(8_000);
	assert.equal(ws.readyState, 3);
	t.mock.timers.tick(1_000);
	await wait(() => sockets.length === 3);
	const next = sockets[2];
	await next.handlers.open();
	ws.handlers.close({ code: 1006 });
	ws.message({ ...frame, command: { ...command, id: "stale" } });
	next.message(frame);
	next.message({ ...frame, command: { ...command, id: "second" } });
	await wait(() => receipts.length >= 2);
	assert.deepEqual(
		calls.mock.calls.map(({ arguments: [cmd] }) => cmd.id),
		["first", "second"],
	);
	t.mock.timers.tick(25_000);
	assert.deepEqual(next.sent, ["connector.ready", "ping"]);
	assert.equal(sockets.length, 3);
});

it("binds a local Responses service to the signed-in device only, validating revisions and stream completion", {
	skip: process.platform === "win32",
}, async (t) => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "yr-"));
	const socketPath = path.join(dir, "relay.sock");
	const pathName = path.join(dir, "local.json");
	const config = {
		serverUrl: "http://127.0.0.1:18090",
		deviceId: "dev",
		connectionId: "link",
		accessToken: "fixture",
	};
	const grants = [{ id: "link", deviceId: "dev", currentDevice: true }];
	const endpointId = "00000000-0000-4000-8000-000000000001";
	const endpoint = { endpointId, revision: 2, name: "Local", models: [{ id: "permitted" }] };
	await writeFile(
		pathName,
		JSON.stringify({
			serverUrl: config.serverUrl,
			deviceId: config.deviceId,
			socketPath,
			endpoints: [{ ...endpoint, extra: "private" }],
		}),
	);
	const calls = [];
	const server = createServer(async (req, res) => {
		let data = "";
		for await (const part of req) data += part;
		calls.push({ path: req.url, method: req.method, headers: req.headers, body: JSON.parse(data) });
		if (calls.length === 3) return res.writeHead(429).end('{"error":"quota_exhausted"}');
		if (calls.length === 4) return res.writeHead(401).end('{"error":"needs_reauth"}');
		if (calls.length === 5) return server.emit("waiting");
		if (calls.at(-1).body.instructions === "hold") {
			if (calls.length === 19) server.emit("allActive");
			return;
		}
		res.writeHead(200, { "content-type": "text/event-stream" });
		const reason = calls.at(-1).body.instructions;
		if (reason) {
			const terminal = {
				type: "response.incomplete",
				private: "hidden",
				response: {
					status: "incomplete",
					incomplete_details: { reason },
					output: [{ type: "function_call", arguments: "hidden" }],
					usage: { output_tokens: 3000, extra: "hidden" },
				},
			};
			const delta = 'data: {"type":"response.output_text.delta","delta":"你好"}\r\n\r\n';
			return res.end(`${delta.repeat(3000)}data: ${JSON.stringify(terminal)}\n\n`);
		}
		res.write('data: {"type":"response.output_text.delta","delta":"你好"}\r\n\r');
		res.end(calls.length === 1 ? '\ndata: {"type":"response.completed"}\n\n' : "\n");
	});
	t.after(async () => {
		server.closeAllConnections();
		server.close();
		await rm(dir, { recursive: true, force: true });
	});
	server.listen(socketPath);
	await once(server, "listening");
	const sent = [],
		synced = [];
	let items = [{ deviceId: "dev", endpointId: "another" }];
	t.mock.method(globalThis, "fetch", async (url, init) => {
		if (url.endsWith("/v1/providers")) return Response.json({ items });
		assert.equal(url, `${config.serverUrl}/v1/providers/device-sync`);
		assert.equal(init.method, "PUT");
		synced.push(JSON.parse(init.body));
		return Response.json({ ok: true, synced: [{ endpointId, enabled: true }] });
	});
	const lifetime = new AbortController();
	const start = (overrides) =>
		openModelRelay(
			pathName,
			{ ...config, ...overrides },
			grants,
			(m) => sent.push(m),
			lifetime.signal,
			lifetime.signal,
		);
	await assert.rejects(start({ deviceId: "other" }));
	await assert.rejects(start({ serverUrl: "https://other.invalid" }));
	const local = await readFile(pathName, "utf8");
	const remote = "http://127.0.0.1.example.invalid:18090";
	await writeFile(pathName, local.replace(config.serverUrl, remote));
	await assert.rejects(start({ serverUrl: remote }), /invalid_response/);
	await writeFile(pathName, local);
	await assert.rejects(start(), /endpoint_conflict/);
	assert.deepEqual(synced, []);
	items = [{ deviceId: "other", endpointId: "other" }];
	const relay = await start();
	const protocol = "openai-responses";
	assert.deepEqual(synced, [{ deviceId: "dev", endpoints: [{ ...endpoint, protocol }] }]);
	assert.equal(sent[0].type, "provider.relay.ready");
	assert.equal(sent[0].endpoints[0].endpointId, endpointId);
	const body = { model: "permitted", stream: true, store: false, input: [{ role: "user", content: "hello" }] };
	const msg = {
		type: "provider.relay.request",
		mode: "device-local",
		protocol,
		endpointId,
		revision: 2,
		relayId: "one",
		operation: "chat",
		body,
		expiresAt: new Date(Date.now() + 30000).toISOString(),
	};
	for (const [override, expected] of [
		[{ revision: 1 }, "endpoint_unavailable"],
		[{ url: "https://fake.invalid" }, "upstream_rejected"],
		[{ body: { ...body, model: "other" } }, "model_not_found"],
		[{ expiresAt: "invalid" }, "timeout"],
	]) {
		await relay({ ...msg, ...override });
		assert.equal(sent.at(-1).error, expected);
	}
	await relay({ ...msg, operation: "discover", body: undefined });
	assert.equal(sent.at(-2).part, '{"data":[{"id":"permitted"}]}');
	assert.equal(calls.length, 0);
	sent.length = 0;
	await relay(msg);
	assert.equal(calls[0].path, "/v1/responses");
	assert.equal(calls[0].headers["x-yonder-endpoint-id"], endpointId);
	assert.equal(calls[0].headers["x-yonder-revision"], "2");
	assert.equal(calls[0].headers.authorization, undefined);
	assert.deepEqual(calls[0].body, body);
	assert.deepEqual(
		sent.map((e) => e.type.split(".").pop()),
		["head", "chunk", "chunk", "chunk", "end"],
	);
	assert.equal(sent.at(-2).part, "data: [DONE]\n\n");
	assert.equal(sent.at(-1).nextSeq, 3);
	assert.equal(sent.at(-1).error, undefined);
	for (const expected of ["connection_interrupted", "quota_exhausted", "upstream_rejected"]) {
		await relay(msg);
		assert.equal(sent.at(-1).error, expected);
	}
	sent.length = 0;
	const pending = relay(msg);
	await once(server, "waiting");
	await relay(msg);
	await relay({ ...msg, type: "provider.relay.cancel" });
	await pending;
	assert.deepEqual(sent, []);
	await relay({ ...msg, body: { ...body, instructions: "max_output_tokens" } });
	const chunks = sent.filter((e) => e.type === "provider.relay.chunk");
	assert.ok(chunks.length < 2048);
	assert.equal(sent.at(-1).nextSeq, chunks.length);
	assert.equal(sent.at(-1).error, undefined);
	assert.equal(chunks.at(-1).part, "data: [DONE]\n\n");
	for (const [index, { part, seq }] of chunks.entries()) {
		assert.equal(seq, index);
		assert.ok(Buffer.byteLength(part) <= 65536);
		assert.ok(part.endsWith("\n\n"));
		assert.ok(!part.includes("hidden"));
	}
	const events = chunks.slice(0, -1).flatMap(({ part }) =>
		part
			.trim()
			.split("\n\n")
			.map((line) => JSON.parse(line.slice(6))),
	);
	assert.equal(events.length, 3001);
	assert.ok(events.slice(0, -1).every((e) => e.delta === "你好"));
	assert.deepEqual(events.at(-1), {
		type: "response.incomplete",
		response: {
			status: "incomplete",
			incomplete_details: { reason: "max_output_tokens" },
			output: [{ type: "function_call" }],
			usage: { output_tokens: 3000 },
		},
	});
	sent.length = 0;
	await relay({ ...msg, body: { ...body, instructions: "content_filter" } });
	assert.equal(sent.at(-1).error, "upstream_rejected");
	assert.ok(!sent.some((e) => e.part?.includes("[DONE]")));
	sent.length = 0;
	assert.equal(calls.length, 7);
	const batch = Array.from({ length: 12 }, (_, i) => ({
		...msg,
		relayId: `hold_${i}`,
		body: { ...body, instructions: "hold" },
	}));
	const active = batch.map(relay);
	await once(server, "allActive", { signal: AbortSignal.timeout(3000) });
	await relay(msg);
	assert.equal(sent.pop().error, "rate_limited");
	await relay({ ...msg, revision: 99 });
	assert.equal(sent.pop().error, "endpoint_unavailable");
	for (const task of batch) await relay({ ...task, type: "provider.relay.cancel" });
	await Promise.all(active);
	await relay({ ...msg, operation: "discover", body: undefined });
	assert.equal(sent.at(-1).error, undefined);
	sent.length = 0;
	lifetime.abort();
	await relay(msg);
	assert.deepEqual(sent, []);
});

it("completion recovery keeps no second output copy, drops foreign jobs and never confirms a lost exit", async (t) => {
	const { flushCompletions, saveCompletion } = await import("./completions.mjs");
	const { mkdir, readFile, readdir } = await import("node:fs/promises");
	const { config } = await daemonFixture(t);
	const dir = process.env.YONDER_HEADLESS_DATA;
	const jobs = path.join(dir, "jobs");
	await mkdir(jobs);
	const report = {
		jobId: "job_000000000000",
		command: "test",
		status: "done",
		elapsedMs: 1,
		exitCode: 0,
		outputTail: "private output",
	};
	const logfile = path.join(jobs, `${report.jobId}.log`);
	await writeFile(logfile, report.outputTail);
	await saveCompletion(config, report, 1);
	const receipts = path.join(dir, "receipts");
	const [scope] = await readdir(receipts);
	const saved = await readFile(path.join(receipts, scope, report.jobId), "utf8");
	assert.equal(saved.includes(report.outputTail), false);
	assert.equal(saved.includes("accessToken"), false);
	const delivered = [];
	async function flush(ack, owner = config) {
		await flushCompletions(
			owner,
			async (event) => {
				delivered.push(event);
				return ack;
			},
			() => {},
		);
	}
	await flush(false);
	await flush(true);
	await flush(true);
	assert.equal(delivered.length, 2);
	assert.deepEqual(delivered[0], { ...report, revision: 1 });
	assert.deepEqual(delivered[1], delivered[0]);
	await saveCompletion(config, report, 1);
	await writeFile(logfile, "a different private log");
	await flush(true);
	assert.deepEqual(delivered.at(-1), {
		jobId: report.jobId,
		command: "test",
		elapsedMs: 1,
		revision: 1,
		status: "lost",
		outputTail: "",
	});
	await saveCompletion(config, report, 1);
	await rm(logfile);
	await flush(true);
	assert.equal(delivered.at(-1).status, "lost");
	for (const change of [
		{ revision: 2 },
		{ deviceId: "foreign" },
		{ connectionId: "changed" },
		{ serverUrl: "https://example.invalid" },
	]) {
		await saveCompletion(config, report, 1);
		await flush(true, { ...config, ...change });
	}
	assert.equal(delivered.length, 4);
});

it("a spawn failure settles once with an unknown exit", async (t) => {
	const { calls } = await daemonFixture(t);
	calls.mock.restore();
	const reports = [];
	const runner = new TerminalRunner({ onFinished: (event) => reports.push(event) });
	const result = await runner.run({
		operation: "shell",
		args: { command: "echo sample", workdir: path.join(process.env.YONDER_HEADLESS_DATA, "missing") },
	});
	assert.equal(result.ok, false);
	assert.equal(reports.length, 1);
	assert.equal(reports[0].status, "lost");
	assert.equal(reports[0].exitCode, null);
});

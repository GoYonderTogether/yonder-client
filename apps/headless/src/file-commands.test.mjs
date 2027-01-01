import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runDaemon } from "./daemon.mjs";
import { activeReader, allowedCommand } from "./permissions.mjs";

const reader = {
	id: "read",
	revision: 2,
	connectorId: "local-files",
	scope: "device",
	deviceId: "here",
	currentDevice: true,
	status: "online",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
};
const writer = {
	...reader,
	id: "write",
	revision: 3,
	connectorId: "computer-control",
	capabilities: { ...reader.capabilities, fileTools: true },
};
const attachment = {
	id: "att_00000000000000000000000001",
	kind: "file",
	name: "测试.txt",
	mimeType: "text/plain",
	size: Buffer.byteLength("甲\n乙"),
};
const config = {
	serverUrl: "https://example.invalid",
	accessToken: "fixture",
	deviceId: writer.deviceId,
	connectionId: writer.id,
	revision: writer.revision,
	capabilities: writer.capabilities,
	readGrant: { id: reader.id, revision: reader.revision },
};
const command = (id, grant, operation, file) => ({
	...grant,
	id,
	connectionId: grant.id,
	operation,
	path: file,
	expiresAt: new Date(Date.now() + 60_000).toISOString(),
});

async function fixture(t) {
	const dir = await mkdtemp(path.join(os.tmpdir(), "headless-commands-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

test("an existing device grant still requires both read opt-in and confirmation to save a local binding", async (t) => {
	const dir = await fixture(t);
	const mock = `globalThis.fetch = async (url, options) => {
		if(url.endsWith("/v1/auth/password")) return Response.json({accessToken:"fixture",refreshToken:"fixture"});
		if(url.endsWith("/v1/devices")) return Response.json({items:[{current:true,id:"here"}]});
		if(url.endsWith("/v1/connectors")) return Response.json(options.method === "POST" ? ${JSON.stringify(writer)} : {items:[${JSON.stringify(reader)}]});
		return Response.json({});
	}`;
	for (const [name, flags, answer] of [
		["old", [], ""],
		["decline", ["--read-files"], "NO"],
		["read", ["--read-files"], "YES"],
	]) {
		const file = path.join(dir, name);
		const result = spawnSync(
			process.execPath,
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(mock)}`,
				fileURLToPath(new URL("./cli.mjs", import.meta.url)),
				"login",
				"--server",
				config.serverUrl,
				"--file-tools",
				...flags,
			],
			{
				env: { HOME: dir, YONDER_HEADLESS_CONFIG: file },
				input: `fixture\nfixture\n${answer}\n`,
				timeout: 8000,
			},
		);
		if (answer === "NO") {
			assert.notEqual(result.status, 0);
			await assert.rejects(readFile(file), { code: "ENOENT" });
		} else {
			assert.equal(result.status, 0);
			assert.deepEqual(
				JSON.parse(await readFile(file, "utf8")).readGrant,
				answer === "YES" ? config.readGrant : undefined,
			);
		}
	}
});

test("reader and writer stay independent and only an exact live device read grant can return originals", () => {
	const items = [reader, writer];
	const read = command("get", reader, "read");
	const original = command("send", writer, "asset_original");
	assert.equal(allowedCommand(config, read, [reader]), true);
	assert.equal(allowedCommand(config, original, items), true);
	for (const operation of ["list", "grep", "search", "index", "asset_original"])
		assert.equal(allowedCommand(config, { ...read, operation }, [reader]), true);
	for (const operation of ["shell", "create", "edit", "delete", "restore", "file_preview"])
		assert.equal(allowedCommand(config, { ...read, operation }, items), false);
	assert.equal(allowedCommand(config, { ...original, operation: "read" }, items), false);
	assert.equal(allowedCommand(config, original, [reader]), false);
	assert.equal(allowedCommand(config, original, [reader, { ...writer, status: "offline" }]), false);
	for (const change of [
		{ readGrant: undefined },
		{ readGrant: { id: "read", revision: 1 } },
		{ capabilities: undefined },
		{ capabilities: { fileTools: false } },
	]) {
		assert.equal(activeReader({ ...config, ...change }, items), undefined);
		assert.equal(allowedCommand({ ...config, ...change }, original, items), false);
	}
	for (const change of [
		{ id: "elsewhere" },
		{ deviceId: "elsewhere" },
		{ currentDevice: false },
		{ revision: 4 },
		{ scope: "folder" },
		{ status: "offline" },
		{ capabilities: writer.capabilities },
	]) {
		const changed = [{ ...reader, ...change }, writer];
		assert.equal(allowedCommand(config, read, changed), false);
		assert.equal(allowedCommand(config, original, changed), false);
	}
	for (const change of [
		{ connectionId: writer.id },
		{ deviceId: "elsewhere" },
		{ revision: 1 },
		{ scope: "folder" },
		{ expiresAt: "2000-01-01" },
		{ capabilities: writer.capabilities },
	])
		assert.equal(allowedCommand(config, { ...read, ...change }, items), false);
});

async function wait(condition, timeout = 3000) {
	const until = Date.now() + timeout;
	while (!condition() && Date.now() < until) await new Promise((resolve) => setImmediate(resolve));
	assert.ok(condition());
}

async function daemon(t) {
	const dir = await fixture(t);
	const env = { ...process.env };
	const WebSocket = globalThis.WebSocket;
	const listeners = new Map(["SIGINT", "SIGTERM"].map((name) => [name, process.listeners(name)]));
	t.after(() => {
		globalThis.WebSocket = WebSocket;
		for (const [name, original] of listeners)
			for (const listener of process.listeners(name)) if (!original.includes(listener)) process.off(name, listener);
		for (const key of ["YONDER_HEADLESS_DATA", "YONDER_HEADLESS_CONFIG", "YONDER_HEADLESS_MODEL_CONFIG"]) {
			if (env[key] === undefined) delete process.env[key];
			else process.env[key] = env[key];
		}
	});
	process.env.YONDER_HEADLESS_CONFIG = path.join(dir, "config.json");
	process.env.YONDER_HEADLESS_DATA = dir;
	delete process.env.YONDER_HEADLESS_MODEL_CONFIG;
	await writeFile(process.env.YONDER_HEADLESS_CONFIG, JSON.stringify(config));
	const file = path.join(dir, "测试.txt");
	await writeFile(file, "甲\n乙");
	const handlers = {};
	const ready = [];
	globalThis.WebSocket = class {
		static OPEN = 1;
		readyState = 1;
		addEventListener(name, handler) {
			handlers[name] = handler;
		}
		send(raw) {
			ready.push(JSON.parse(raw));
		}
		close() {
			this.readyState = 3;
			handlers.close({ code: 1006 });
		}
	};
	t.mock.method(process, "exit", () => {});
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
	const uploads = [];
	const receipts = [];
	const state = { items: [reader, writer].map((grant) => ({ ...grant, status: "offline" })) };
	t.mock.method(globalThis, "fetch", async (url, options) => {
		if (url.endsWith("/v1/connectors")) {
			await state.beforeCheck?.();
			return Response.json({ items: state.items });
		}
		if (url.endsWith("/attachment")) {
			uploads.push({ url, ...options });
			await state.uploading?.(options.signal);
			options.signal.throwIfAborted();
			return Response.json(state.attachment ?? attachment);
		}
		receipts.push({ url, ...options, body: JSON.parse(options.body) });
		return Response.json({ ok: true });
	});
	await runDaemon({ log() {} });
	await handlers.open();
	state.items = [reader, writer];
	const message = (data) => handlers.message({ data: JSON.stringify(data) });
	const send = (id, grant = reader, operation = "asset_original", overrides = {}) =>
		message({ type: "connector.command", command: { ...command(id, grant, operation, file), ...overrides } });
	return { ready, receipts, uploads, file, state, send, message, handlers };
}

test("announces two versions, pages a read and sends originals only to the issuing command", async (t) => {
	const { ready, receipts, uploads, send } = await daemon(t);
	assert.deepEqual(ready, [
		{
			type: "connector.ready",
			connections: [
				{ id: "write", revision: 3, toolsVersion: 6 },
				{ id: "read", revision: 2, toolsVersion: 3 },
			],
		},
	]);
	send("page", reader, "read", { args: { offset: 2, limit: 1 } });
	await wait(() => receipts.length === 1);
	assert.equal(receipts[0].body.result.content, "乙");
	for (const [i, grant] of [reader, writer].entries()) {
		const id = `deliver/${i}`;
		const overrides = { args: { url: "https://wrong.invalid/" } };
		send(id, grant, "asset_original", overrides);
		send(id, grant);
		await wait(() => receipts.length === i + 2);
		const endpoint = `${config.serverUrl}/v1/connector-commands/${encodeURIComponent(id)}`;
		const upload = uploads[i];
		assert.equal(upload.url, `${endpoint}/attachment`);
		assert.equal(upload.redirect, "error");
		assert.equal(upload.headers.authorization, "Bearer fixture");
		assert.equal(upload.headers["content-type"], undefined);
		const blob = upload.body.get("file");
		assert.equal(blob.name, "测试.txt");
		assert.equal(await blob.text(), "甲\n乙");
		assert.equal(receipts[i + 1].url, `${endpoint}/result`);
		assert.deepEqual(receipts[i + 1].body, {
			ok: true,
			result: { kind: "asset_original", attachment },
		});
	}
	assert.equal(uploads.length, 2);
});

test("an original can reach the inclusive ordinary attachment limit", async (t) => {
	const { send, state, file, receipts, uploads } = await daemon(t);
	const size = 50 * 1024 * 1024;
	await truncate(file, size);
	state.attachment = { ...attachment, size };
	send("max");
	await wait(() => receipts.length === 1, 15000);
	assert.equal(uploads[0].body.get("file").size, size);
	assert.equal(receipts[0].body.result.attachment.size, size);
});

test("no upload for invalid paths, unsupported sizes or a grant changed before transfer", async (t) => {
	const { send, state, file, receipts, uploads } = await daemon(t);
	send("invalid", reader, "asset_original", { path: "../tmp" });
	await wait(() => receipts.length === 1);
	assert.equal(receipts[0].body.error, "path_invalid");
	await truncate(file, 50 * 1024 * 1024 + 1);
	send("large");
	await wait(() => receipts.length === 2);
	assert.equal(receipts[1].body.error, "too_large");
	await truncate(file, 0);
	send("empty");
	await wait(() => receipts.length === 3);
	assert.equal(receipts[2].body.error, "unsupported_file");
	await writeFile(file, "fixture");
	let checks = 0;
	state.beforeCheck = () => {
		if (++checks === 2) state.items = [writer];
	};
	send("revoked", writer);
	await wait(() => receipts.length === 4);
	assert.equal(receipts[3].body.error, "permission_denied");
	assert.equal(uploads.length, 0);
});

test("cancel, changed grants and lost socket abort an active upload without a success receipt", async (t) => {
	const { send, state, uploads, receipts, message, ready, handlers } = await daemon(t);
	state.uploading = (signal) => new Promise((resolve) => signal.addEventListener("abort", resolve));
	send("stop");
	await wait(() => uploads.length === 1);
	message({ type: "connector.command.cancelled", commandId: "stop" });
	assert.equal(uploads[0].signal.aborted, true);
	send("revoke", writer);
	await wait(() => uploads.length === 2);
	state.items = [writer];
	message({ type: "connectors.changed" });
	await wait(() => ready.length === 2);
	assert.deepEqual(ready[1].connections, []);
	assert.equal(uploads[1].signal.aborted, true);
	state.items = [reader, writer];
	message({ type: "connectors.changed" });
	await wait(() => ready.length === 3);
	send("lost");
	await wait(() => uploads.length === 3);
	handlers.close({ code: 1006 });
	assert.equal(uploads[2].signal.aborted, true);
	assert.equal(receipts.length, 0);
});

test("logout during the final grant check prevents all attachment and receipt requests", async (t) => {
	const { send, state, uploads, receipts } = await daemon(t);
	let checks = 0;
	state.beforeCheck = async () => {
		if (++checks === 2) await rm(process.env.YONDER_HEADLESS_CONFIG);
	};
	send("logout");
	await wait(() => process.exit.mock.callCount() === 1);
	assert.equal(uploads.length, 0);
	assert.equal(receipts.length, 0);
});

test("only a read can use the device delivery alias and the receipt preserves the exact path", async (t) => {
	const { send, receipts, file, uploads } = await daemon(t);
	const home = path.dirname(file);
	t.mock.method(os, "homedir", () => home);
	const id = "a".repeat(32);
	const alias = `~/Yonder/${id}/测试.txt`;
	await mkdir(path.join(home, "Yonder", id), { recursive: true });
	await writeFile(path.join(home, alias.slice(2)), "公开样例");
	send("alias", reader, "read", { path: alias });
	await wait(() => receipts.length === 1);
	assert.equal(receipts[0].body.result.content, "公开样例");
	assert.equal(receipts[0].body.result.path, alias);
	const invalid = [
		"~/测试.txt",
		alias.toUpperCase(),
		`${alias}/x`,
		`${alias}:x`,
		`${alias}\\x`,
		`${alias}\u0085`,
		`~/Yonder/${id}/.`,
		`~/Yonder/${id}/..`,
	];
	for (const [i, raw] of invalid.entries()) send(`invalid-${i}`, reader, "read", { path: raw });
	send("original", writer, "asset_original", { path: alias });
	send("write", writer, "create", { path: alias });
	await wait(() => receipts.length === invalid.length + 3);
	for (const receipt of receipts.slice(1)) assert.equal(receipt.body.error, "path_invalid");
	assert.equal(uploads.length, 0);
});

test("no original receipt for a malformed attachment or a file replaced while rechecking the grant", async (t) => {
	const { send, receipts, uploads, state, file } = await daemon(t);
	state.attachment = { ...attachment, id: "wrong" };
	send("bad");
	await wait(() => receipts.length === 1);
	assert.deepEqual(receipts[0].body, { ok: false, error: "operation_failed" });
	state.attachment = attachment;
	let checks = 0;
	state.beforeCheck = async () => {
		if (++checks === 2) await writeFile(file, "different");
	};
	send("changed");
	await wait(() => receipts.length === 2);
	assert.deepEqual(receipts[1].body, { ok: false, error: "conflict" });
	assert.equal(uploads.length, 1);
});

test("a grant revoked before a read receipt cannot disclose file contents", async (t) => {
	const { send, state, receipts } = await daemon(t);
	let checks = 0;
	state.beforeCheck = () => {
		if (++checks === 2) state.items = [writer];
	};
	send("stale", reader, "read");
	await wait(() => receipts.length === 1);
	assert.deepEqual(receipts[0].body, { ok: false, error: "permission_denied" });
});

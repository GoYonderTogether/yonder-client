import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { clearConfig, saveConfig } from "./config.mjs";
import { reportHeadlessLogin } from "./product-events.mjs";

test("reports only a consented interactive login and its grant, with no replay across accounts", async (t) => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "headless-events-"));
	const key = "YONDER_HEADLESS_CONFIG";
	const old = process.env[key];
	process.env[key] = path.join(dir, "synthetic.json");
	t.after(async () => {
		if (old === undefined) delete process.env[key];
		else process.env[key] = old;
		await rm(dir, { recursive: true, force: true });
	});
	const config = { serverUrl: "https://example.invalid", accessToken: "first", deviceName: "hidden" };
	await saveConfig(config);
	let enabled = false;
	let epoch;
	let revoke = false;
	const posts = [];
	t.mock.method(globalThis, "fetch", async (url, init) => {
		assert.equal(init.redirect, "error");
		assert.equal(init.headers.authorization, "Bearer first");
		if (String(url).endsWith("/consent")) return Response.json({ enabled, epoch });
		posts.push(JSON.parse(init.body));
		if (revoke) await clearConfig();
		return Response.json({ ok: true });
	});
	await reportHeadlessLogin("first", config.serverUrl);
	assert.equal(posts.length, 0);
	enabled = true;
	for (epoch of [undefined, "", "invalid", 123]) {
		await reportHeadlessLogin("first", config.serverUrl);
		assert.equal(posts.length, 0);
	}
	epoch = "00000000-0000-4000-8000-000000000001";
	await reportHeadlessLogin("other", config.serverUrl);
	assert.equal(posts.length, 0);
	await reportHeadlessLogin("first", config.serverUrl);
	assert.deepEqual(
		posts.map((p) => [p.action, p.seq]),
		[
			["login", 1],
			["device_grant", 2],
		],
	);
	assert.equal(posts[0].session, posts[1].session);
	assert.match(posts[0].session, /^[a-f0-9-]{14}4[a-f0-9-]{21}$/);
	for (const post of posts)
		assert.deepEqual(Object.keys(post).sort(), ["action", "device", "epoch", "network", "result", "seq", "session"]);
	assert.ok(posts.every((post) => post.epoch === epoch));
	revoke = true;
	await reportHeadlessLogin("first", config.serverUrl);
	assert.equal(posts.length, 3);
	assert.notEqual(posts[0].session, posts[2].session);
	await reportHeadlessLogin("first", config.serverUrl);
	assert.equal(posts.length, 3);
});

test("CLI login completes without waiting indefinitely for optional reporting", { timeout: 6500 }, async (t) => {
	const { createServer } = await import("node:http");
	const { spawn } = await import("node:child_process");
	const { fileURLToPath } = await import("node:url");
	const dir = await mkdtemp(path.join(os.tmpdir(), "headless-events-login-"));
	const events = [];
	let enabled = true;
	const server = createServer(async (req, res) => {
		let text = "";
		for await (const chunk of req) text += chunk;
		const body = text ? JSON.parse(text) : {};
		res.setHeader("content-type", "application/json");
		const reply = (data) => res.end(JSON.stringify(data));
		if (req.url === "/v1/auth/password") return reply({ accessToken: "synthetic", refreshToken: "fixture", me: {} });
		if (req.url === "/v1/devices") return reply({ items: [{ current: true, id: "synthetic" }] });
		if (req.url === "/v1/connectors") return reply({ ...body, id: "synthetic", revision: 1, currentDevice: true });
		if (req.url === "/v1/product-events/consent") {
			if (enabled === null) return;
			return reply({ enabled, epoch: "00000000-0000-4000-8000-000000000002" });
		}
		if (req.url === "/v1/product-events" && req.headers.authorization === "Bearer synthetic") events.push(body);
		reply({ ok: true });
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(async () => {
		server.close();
		server.closeAllConnections();
		await rm(dir, { recursive: true, force: true });
	});
	const url = `http://127.0.0.1:${server.address().port}`;
	for (enabled of [true, false, null]) {
		events.length = 0;
		const child = spawn(
			process.execPath,
			[
				fileURLToPath(new URL("./cli.mjs", import.meta.url)),
				"login",
				"--terminal",
				"--server",
				url,
				"--name",
				"synthetic",
			],
			{ env: { HOME: dir, YONDER_HEADLESS_CONFIG: path.join(dir, `${String(enabled)}.json`) }, timeout: 3000 },
		);
		child.stdin.on("error", () => {});
		child.stdin.end("synthetic\nfixture\n");
		const result = await new Promise((resolve) => child.on("close", resolve));
		assert.equal(result, 0);
		assert.deepEqual(
			events.map((e) => e.action),
			enabled ? ["login", "device_grant"] : [],
		);
	}
});

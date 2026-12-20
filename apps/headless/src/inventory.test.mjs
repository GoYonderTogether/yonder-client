import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

test("inventory CLI only sends explicitly selected monthly totals to the signed-in service", async (t) => {
	const dir = await realpath(await mkdtemp(join(tmpdir(), "yonder-counts-")));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const config = join(dir, "config.json");
	const run = (...args) =>
		promisify(execFile)(
			process.execPath,
			[
				"--permission",
				`--allow-fs-read=${join(import.meta.dirname, "../..")}`,
				`--allow-fs-read=${dir}`,
				`--allow-fs-write=${dir}`,
				join(import.meta.dirname, "cli.mjs"),
				"inventory",
				...args,
			],
			{ env: { HOME: dir, USERPROFILE: dir, YONDER_HEADLESS_CONFIG: config, TZ: "Asia/Shanghai" } },
		);
	for (const folder of ["Notes", "Documents"]) {
		await mkdir(join(dir, folder));
		const file = join(dir, folder, "private-name.md");
		await writeFile(file, "private-body");
		const when = new Date("2025-12-31T23:30:00Z");
		await utimes(file, when, when);
	}
	const selected = ["--sources", "notes,notes,qq"];
	const local = await run(...selected);
	const result = JSON.parse(local.stdout);
	assert.deepEqual(result.months, [{ kind: "note", count: 1, month: "2026-01", deviceId: null }]);
	assert.deepEqual(result.unavailable, ["QQ"]);
	assert.doesNotMatch(local.stdout + local.stderr, /private-/);
	for (const invalid of [
		[],
		["--sources", "unknown"],
		["--clear", "--sync"],
		[...selected, "--clear"],
		[...selected, "--sync", "false"],
	])
		await assert.rejects(run(...invalid));
	const calls = [];
	let redirect = false;
	const server = createServer(async (req, res) => {
		const parts = [];
		for await (const chunk of req) parts.push(chunk);
		const body = Buffer.concat(parts).toString();
		calls.push({ method: req.method, url: req.url, body });
		if (redirect) {
			res.writeHead(307, { location: "/redirected" }).end();
			return;
		}
		if (req.url === "/v1/auth/refresh") res.end(JSON.stringify({ accessToken: "fresh" }));
		else if (req.headers.authorization !== "Bearer fresh") res.writeHead(401).end();
		else res.writeHead(204).end();
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const save = (serverUrl) =>
		writeFile(config, JSON.stringify({ serverUrl, accessToken: "expired", refreshToken: "rotate" }));
	await save("http://example.invalid");
	await assert.rejects(run(...selected, "--sync"), /HTTPS/);
	await save(`http://127.0.0.1:${server.address().port}`);
	await run(...selected);
	assert.equal(calls.length, 0);
	const sync = await run(...selected, "--sync");
	assert.match(sync.stderr, /不上传正文/);
	assert.deepEqual(
		calls.map((c) => [c.method, c.url]),
		[
			["PUT", "/v1/memory/inventory"],
			["POST", "/v1/auth/refresh"],
			["PUT", "/v1/memory/inventory"],
		],
	);
	for (const put of [calls[0], calls[2]]) {
		assert.deepEqual(JSON.parse(put.body), JSON.parse(sync.stdout));
		assert.doesNotMatch(put.body, /private-|rotate|fresh|expired/);
	}
	await run("--clear");
	assert.deepEqual(calls.at(-1), { method: "DELETE", url: "/v1/memory/inventory", body: "" });
	redirect = true;
	await assert.rejects(run(...selected, "--sync"), /盘点请求失败/);
	assert.equal(calls.length, 5);
});

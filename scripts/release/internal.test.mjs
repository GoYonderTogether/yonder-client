import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { internalFiles, verify } from "./internal-verify.mjs";

function plan(target, origin, ...extra) {
	return spawnSync(
		process.execPath,
		[fileURLToPath(new URL("./internal.mjs", import.meta.url)), target, "--plan", ...extra],
		{
			encoding: "utf8",
			env: {
				...process.env,
				VITE_API_BASE: origin,
				VITE_YONDER_ENVIRONMENT: "stable",
				YONDER_MINI_API_BASE: "https://yonder.zethai.cn",
			},
		},
	);
}
test("web and mini plan select the explicit isolated origin and report the local revision", () => {
	for (const target of ["web", "mini"]) {
		const result = plan(target, "https://lab.example.test/");
		assert.equal(result.status, 0, result.stderr);
		const receipt = JSON.parse(result.stdout);
		assert.equal(receipt.origin, "https://lab.example.test");
		assert.equal(receipt.environment, "internal");
		assert.equal(receipt.target, target);
		assert.match(receipt.commit, /^[0-9a-f]{40}$/);
		assert.equal(typeof receipt.dirty, "boolean");
		assert.ok(receipt.version);
	}
});
test("all targets fail closed before dispatch", () => {
	for (const target of ["web", "mini", "macos", "windows", "android", "ios"]) {
		const result = plan(target, "https://yonderbot.net");
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /isolated HTTPS/);
	}
	assert.notEqual(plan("mini", undefined).status, 0);
	assert.notEqual(plan("stable", "https://lab.example.test").status, 0);
	assert.notEqual(plan("web", "https://lab.example.test", "--publish").status, 0);
});

test("mini verification catches changed, missing or extra output, mismatched origin and production app ID", (t) => {
	const folder = mkdtempSync(join(tmpdir(), "internal-mini-"));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	const dist = join(folder, "dist");
	mkdirSync(dist);
	const origin = "https://test.example.org";
	const project = join(dist, "project.config.json");
	writeFileSync(project, JSON.stringify({ appid: "touristappid", miniprogramRoot: "./" }));
	writeFileSync(join(dist, "app.json"), "{}");
	writeFileSync(join(dist, "common.js"), JSON.stringify(origin));
	const files = internalFiles(folder, "mini", origin);
	writeFileSync(
		join(folder, "manifest.json"),
		JSON.stringify({
			target: "mini",
			environment: "internal",
			version: "1",
			commit: "0".repeat(40),
			dirty: true,
			origin,
			files,
		}),
	);
	verify(folder, "mini", origin);
	assert.throws(() => verify(folder, "mini", "https://other.example.org"));
	writeFileSync(join(dist, "extra.js"), "");
	assert.throws(() => verify(folder, "mini", origin));
	rmSync(join(dist, "extra.js"));
	writeFileSync(join(dist, "app.json"), "changed");
	assert.throws(() => verify(folder, "mini", origin));
	rmSync(join(dist, "app.json"));
	assert.throws(() => verify(folder, "mini", origin));
	writeFileSync(join(dist, "app.json"), "{}");
	writeFileSync(project, JSON.stringify({ appid: "real", miniprogramRoot: "./" }));
	assert.throws(() => internalFiles(folder, "mini", origin));
});

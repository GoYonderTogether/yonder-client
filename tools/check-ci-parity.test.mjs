import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { checkCiParity } from "./check-ci-parity.mjs";

const repoRoot = resolve(import.meta.dirname, "..");
const scriptPath = join(import.meta.dirname, "check-ci-parity.mjs");
const roots = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(pkgCheck, ciYml) {
	const root = mkdtempSync(join(tmpdir(), "yonder-ci-parity-"));
	roots.push(root);
	const put = (rel, content) => {
		const full = join(root, rel);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, content);
	};
	put("package.json", JSON.stringify({ scripts: { check: pkgCheck } }));
	put(".github/workflows/ci.yml", ciYml);
	return root;
}

function run(root) {
	return spawnSync(process.execPath, [scriptPath, "--root", root], { encoding: "utf8" });
}

test("passes on current HEAD", () => {
	const res = run(repoRoot);
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stdout, /ci parity check passed/);
});

test("fails when a check script is dropped from ci.yml (reproducing base drift)", () => {
	const root = fixture(
		"node tools/check-entry-imports.mjs && node tools/check-dead-code.mjs && node tools/check-public-boundary.mjs",
		["jobs:", "  linux:", "    steps:", "      - run: node tools/check-entry-imports.mjs"].join("\n"),
	);
	const result = checkCiParity(root);
	assert.equal(result.errors.length, 2);
	assert.match(result.errors[0], /check-dead-code\.mjs.*missing from \.github\/workflows\/ci\.yml/);
	assert.match(result.errors[1], /check-public-boundary\.mjs.*missing from \.github\/workflows\/ci\.yml/);
	const res = run(root);
	assert.equal(res.status, 1);
});

test("fails when ci.yml runs a check script missing from package.json scripts.check", () => {
	const root = fixture(
		"node tools/check-entry-imports.mjs",
		[
			"jobs:",
			"  linux:",
			"    steps:",
			"      - run: node tools/check-entry-imports.mjs",
			"      - run: node tools/check-ui-raw-values.mjs",
		].join("\n"),
	);
	const res = run(root);
	assert.equal(res.status, 1);
	assert.match(res.stderr, /check-ui-raw-values\.mjs.*missing from package\.json scripts\.check/);
});

test("ignores commented lines in ci.yml", () => {
	const root = fixture(
		"node tools/check-dead-code.mjs",
		["jobs:", "  linux:", "    steps:", "      # - run: node tools/check-dead-code.mjs"].join("\n"),
	);
	const res = run(root);
	assert.equal(res.status, 1);
	assert.match(res.stderr, /check-dead-code\.mjs.*missing from \.github\/workflows\/ci\.yml/);
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, test } from "node:test";
import { checkRustKeychainGuards, checkTsKeychainGuards } from "./check-public-boundary.mjs";

const repoRoot = resolve(import.meta.dirname, "..");
const scriptPath = join(import.meta.dirname, "check-public-boundary.mjs");
const roots = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(files) {
	const root = mkdtempSync(join(tmpdir(), "yonder-public-boundary-"));
	roots.push(root);
	for (const [rel, content] of Object.entries(files)) {
		const full = join(root, rel);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, content);
	}
	return root;
}

function run(root) {
	return spawnSync(process.execPath, [scriptPath, "--root", root], { encoding: "utf8" });
}

test("passes on current HEAD", () => {
	const res = run(repoRoot);
	assert.equal(res.status, 0, res.stderr);
	assert.match(res.stdout, /public boundary check passed/);
});

test("detects a missing helper and all six unguarded desktop Keychain entrypoints", () => {
	const after = readFileSync(join(repoRoot, "apps/desktop/src-tauri/src/desktop_credentials.rs"), "utf8");
	// Recreate the regression from before 000aede74 without requiring Git history in shallow CI checkouts.
	const before = after.replaceAll("use_debug_file_store", "disabled_debug_file_store");

	const beforeErrors = checkRustKeychainGuards(before);
	assert.equal(
		beforeErrors.length,
		7,
		`expected missing helper + 6 unguarded functions, got: ${beforeErrors.join("\n")}`,
	);
	assert.match(beforeErrors[0], /missing use_debug_file_store\(\)/);
	const expectedFns = [
		"get_desktop_refresh_token",
		"set_desktop_refresh_token",
		"read_model_key",
		"store_model_key",
		"remove_model_key",
		"chatgpt_encryption_key",
	];
	for (const fn of expectedFns) {
		assert.ok(
			beforeErrors.some((err) => err.includes(`${fn}()`)),
			`expected error for ${fn}(), got: ${beforeErrors.join("\n")}`,
		);
	}

	assert.deepEqual(checkRustKeychainGuards(after), []);
});

test("fails when a Keychain guard runs after the Keychain call in Rust or TS", () => {
	const badRust = [
		"fn use_debug_file_store() -> bool { true }",
		"#[tauri::command]",
		"pub fn read_token() {",
		'    let _ = Entry::new("svc", "acct");',
		"    if use_debug_file_store() { return; }",
		"}",
	].join("\n");
	assert.equal(checkRustKeychainGuards(badRust).length, 1);

	const badTs = [
		"function isDevNoKeychainBuild() { return true; }",
		"export async function createKeychainStorage() {",
		"    const x = createIosSharedKeychainStorage();",
		"    if (isDevNoKeychainBuild()) return x;",
		"}",
	].join("\n");
	assert.equal(checkTsKeychainGuards(badTs).length, 1);
});

test("scans .rs, .mm, and .swift files for forbidden boundary leaks", () => {
	const privatePath = ["Documents", "yonder", "yonder"].join("/");
	for (const ext of ["rs", "mm", "swift"]) {
		const root = fixture({
			[`apps/desktop/sample.${ext}`]: `// leak: ${privatePath}/src/index.ts\n`,
		});
		const res = run(root);
		assert.equal(res.status, 1, `expected failure for .${ext}`);
		assert.match(res.stderr, new RegExp(`private-server-path.*sample\\.${ext}`));
	}
});

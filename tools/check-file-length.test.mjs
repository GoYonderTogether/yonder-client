import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { checkFileLength, countLines } from "./check-file-length.mjs";

const roots = [];

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "yonder-file-length-"));
	roots.push(root);
	mkdirSync(join(root, "apps/web/src"), { recursive: true });
	return root;
}

const fileOf = (lines) => `${Array.from({ length: lines }, (_, index) => `// line ${index + 1}`).join("\n")}\n`;

function run(root, ...args) {
	return execFileSync(process.execPath, [join(import.meta.dirname, "check-file-length.mjs"), "--root", root, ...args], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
}

/** Warnings go to stderr; return stdout and stderr together so a test can see either. */
function runWithOutput(root) {
	const result = spawnSync(process.execPath, [join(import.meta.dirname, "check-file-length.mjs"), "--root", root], {
		encoding: "utf8",
	});
	return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("countLines", () => {
	test("a trailing newline does not add a line", () => {
		expect(countLines("a\nb\n")).toBe(2);
		expect(countLines("a\nb")).toBe(2);
		expect(countLines("")).toBe(0);
	});
});

describe("check-file-length", () => {
	test("passes below the warning threshold", () => {
		const root = fixture();
		writeFileSync(join(root, "apps/web/src/short.ts"), fileOf(799));
		expect(checkFileLength(root)).toEqual({ warnings: [], failures: [] });
		expect(run(root)).toMatch(/file-length check passed/);
	});

	test("warns at 800 lines", () => {
		const root = fixture();
		writeFileSync(join(root, "apps/web/src/long.ts"), fileOf(800));
		expect(checkFileLength(root).warnings).toEqual([{ file: "apps/web/src/long.ts", lines: 800 }]);
		const { status, output } = runWithOutput(root);
		expect(status).toBe(0);
		expect(output).toMatch(/warning: apps\/web\/src\/long\.ts is 800 lines/);
	});

	test("fails at 1200 lines", () => {
		const root = fixture();
		writeFileSync(join(root, "apps/web/src/too-long.ts"), fileOf(1200));
		expect(checkFileLength(root).failures).toEqual([{ file: "apps/web/src/too-long.ts", lines: 1200 }]);
		expect(() => run(root)).toThrow(/too-long\.ts is 1200 lines \(fail at 1200\)/);
	});

	test("supports custom --warn-at and --fail-at flags", () => {
		const root = fixture();
		writeFileSync(join(root, "apps/web/src/custom.ts"), fileOf(20));
		expect(() => run(root, "--warn-at", "10", "--fail-at", "20")).toThrow(/custom\.ts is 20 lines \(fail at 20\)/);
	});

	test("limits architecture.md to 179 lines independently of source thresholds", () => {
		const root = fixture();
		mkdirSync(join(root, "docs"));
		const file = join(root, "docs/architecture.md");
		writeFileSync(join(root, "docs/design.md"), fileOf(900));
		writeFileSync(file, fileOf(179));
		expect(run(root, "--fail-at", "100")).toMatch(/file-length check passed/);
		writeFileSync(file, fileOf(180).trimEnd());
		expect(() => run(root, "--fail-at", "2000")).toThrow(/architecture\.md is 180 lines \(fail at 180\)/);
	});

	test("exempts test files, Rust tests, fixtures, stylesheets, miniprogram archive, and i18n locale dictionaries", () => {
		const root = fixture();
		for (const path of [
			"apps/web/src/feature.test.ts",
			"apps/web/src/feature.test.tsx",
			"tools/helper.test.mjs",
			"apps/web/src/flow.spec.ts",
			"apps/desktop/src-tauri/src/feature_test.rs",
			"apps/desktop/src-tauri/src/feature_tests.rs",
			"apps/web/src/feature.fixtures.tsx",
			"apps/web/src/feature.mock.ts",
			"apps/miniprogram/src/pages/chat/index.tsx",
			"apps/web/src/styles.css",
			"packages/ui/i18n/src/locales/zh-CN.ts",
			"packages/ui/i18n/src/locales/nested/en.ts",
		]) {
			mkdirSync(join(root, path, ".."), { recursive: true });
			writeFileSync(join(root, path), fileOf(1400));
		}
		expect(checkFileLength(root)).toEqual({ warnings: [], failures: [] });

		// Non-locale files under packages/ui/i18n/src/ are still checked.
		writeFileSync(join(root, "packages/ui/i18n/src/index.ts"), fileOf(1200));
		expect(checkFileLength(root).failures).toEqual([{ file: "packages/ui/i18n/src/index.ts", lines: 1200 }]);
	});

	test("skips build output, generated projects and vendored third-party code", () => {
		const root = fixture();
		for (const path of [
			"apps/web/dist/bundle.js",
			"apps/desktop/src-tauri/gen/App.ts",
			"apps/web/node_modules/x.js",
			"packages/ui/components/src/ambient/vendor/shader.tsx",
		]) {
			mkdirSync(join(root, path, ".."), { recursive: true });
			writeFileSync(join(root, path), fileOf(900));
		}
		expect(checkFileLength(root)).toEqual({ warnings: [], failures: [] });
	});
});

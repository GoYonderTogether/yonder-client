#!/usr/bin/env node
// File length: warn at 800 lines, fail at 1200 lines.
//
// Applies to hand-written production source (ts, tsx, mts, cts, js, jsx, mjs, cjs, rs) in
// packages, apps, tools and scripts, exempting test files (*.test.ts, *.test.tsx, *.test.mjs,
// *.spec.ts, *_test.rs, *_tests.rs), test fixtures/mocks (*.fixtures.ts, *.fixtures.tsx, *.mock.ts),
// stylesheets (*.css), paused miniprogram archive (apps/miniprogram/**), and i18n locale
// dictionaries (packages/ui/i18n/src/locales/**).
// Build output, generated platform projects, vendored code and lockfiles are skipped. High-cohesion
// deep modules are preferred over artificial splitting; split only when responsibilities diverge.
//
// Usage: node tools/check-file-length.mjs [--root <dir>] [--warn-at 800] [--fail-at 1200]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const WARN_AT = 800;
export const FAIL_AT = 1200;
const ARCHITECTURE = "docs/architecture.md";
const ARCHITECTURE_FAIL_AT = 180;

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".rs"];
const EXEMPT_SUFFIXES = [
	".test.ts",
	".test.tsx",
	".test.mjs",
	".spec.ts",
	"_test.rs",
	"_tests.rs",
	".fixtures.ts",
	".fixtures.tsx",
	".mock.ts",
];
const EXEMPT_PREFIXES = ["packages/ui/i18n/src/locales/", "apps/miniprogram/"];
const SKIP_DIRECTORIES = new Set(["node_modules", "dist", "gen", "target", ".git", "build", "icons", "vendor"]);
const SCANNED_DIRECTORIES = ["packages", "apps", "tools", "scripts"];

function isExempt(file) {
	return (
		EXEMPT_SUFFIXES.some((suffix) => file.endsWith(suffix)) || EXEMPT_PREFIXES.some((prefix) => file.startsWith(prefix))
	);
}

/** Line count of `text`, where a trailing newline does not add an empty line. */
export function countLines(text) {
	const lines = text.split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines.length;
}

/** Every scannable file below `root`, repo-relative with forward slashes. */
export function scannedFiles(root) {
	const found = [];
	const walk = (current) => {
		for (const entry of readdirSync(current)) {
			const path = join(current, entry);
			if (statSync(path).isDirectory()) {
				if (!SKIP_DIRECTORIES.has(entry)) walk(path);
			} else if (SOURCE_EXTENSIONS.some((extension) => entry.endsWith(extension))) {
				const file = relative(root, path).split(sep).join("/");
				if (!isExempt(file)) found.push(file);
			}
		}
	};
	for (const directory of SCANNED_DIRECTORIES) {
		try {
			walk(join(root, directory));
		} catch {
			// Directory absent: nothing to scan.
		}
	}
	return found.sort();
}

/** `{ warnings, failures }` as `[{ file, lines }]`, longest first. */
export function checkFileLength(root, { warnAt = WARN_AT, failAt = FAIL_AT } = {}) {
	const warnings = [];
	const failures = [];
	if (existsSync(join(root, ARCHITECTURE))) {
		const lines = countLines(readFileSync(join(root, ARCHITECTURE), "utf8"));
		if (lines >= ARCHITECTURE_FAIL_AT) failures.push({ file: ARCHITECTURE, lines });
	}
	for (const file of scannedFiles(root)) {
		const lines = countLines(readFileSync(join(root, file), "utf8"));
		if (lines >= failAt) failures.push({ file, lines });
		else if (lines >= warnAt) warnings.push({ file, lines });
	}
	const longestFirst = (left, right) => right.lines - left.lines;
	return { warnings: warnings.sort(longestFirst), failures: failures.sort(longestFirst) };
}

function main(argv) {
	const flag = (name, fallback) => {
		const index = argv.indexOf(name);
		return index === -1 ? fallback : Number(argv[index + 1]);
	};
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? fileURLToPath(new URL("../", import.meta.url)) : resolve(argv[rootFlag + 1]);
	const warnAt = flag("--warn-at", WARN_AT);
	const failAt = flag("--fail-at", FAIL_AT);
	const { warnings, failures } = checkFileLength(root, { warnAt, failAt });

	for (const { file, lines } of warnings) console.warn(`warning: ${file} is ${lines} lines (warn at ${warnAt})`);
	for (const { file, lines } of failures) {
		const limit = file === ARCHITECTURE ? ARCHITECTURE_FAIL_AT : failAt;
		console.error(`error: ${file} is ${lines} lines (fail at ${limit})`);
	}

	if (failures.length > 0) {
		console.error(`file-length check failed: ${failures.length} file(s) at or above their limits`);
		return 1;
	}
	console.log(`file-length check passed (${warnings.length} warning(s), warn at ${warnAt}, fail at ${failAt})`);
	return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exitCode = main(process.argv.slice(2));
}

#!/usr/bin/env node
// Import fan-out: cap direct static import statements per production file in apps/web/src.
//
// Files exceeding MAX_IMPORTS (30) fail unless grandfathered in tools/import-fanout.baseline.json,
// which ratchets legacy counts downward (never upward). Test files, fixtures, mocks, type
// declarations, and apps/web/src/dev/** are exempt.
//
// Usage: node tools/check-import-fanout.mjs [--root <dir>] [--max 30] [--update]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_IMPORTS = 30;
export const BASELINE_RELATIVE = "tools/import-fanout.baseline.json";

const SOURCE_EXTENSIONS = [".ts", ".tsx"];
const EXEMPT_SUFFIXES = [
	".test.ts",
	".test.tsx",
	".spec.ts",
	".spec.tsx",
	".fixtures.ts",
	".fixtures.tsx",
	".mock.ts",
	".d.ts",
];
const EXEMPT_PREFIXES = ["apps/web/src/dev/"];
const SKIP_DIRECTORIES = new Set(["node_modules", "dist", ".git", "build"]);
const SCANNED_DIRECTORY = "apps/web/src";

const STATIC_IMPORT_RE = /^[ \t]*import(?:\s+type)?(?:\s*[{"'*]|\s+[A-Za-z_$])/gm;

function isExempt(file) {
	return (
		EXEMPT_SUFFIXES.some((suffix) => file.endsWith(suffix)) || EXEMPT_PREFIXES.some((prefix) => file.startsWith(prefix))
	);
}

/** Count top-level static `import` statements in TypeScript/TSX source text. */
export function countStaticImports(text) {
	const withoutBlockComments = text.replace(/\/\*[\s\S]*?\*\//g, "");
	const matches = withoutBlockComments.match(STATIC_IMPORT_RE);
	return matches ? matches.length : 0;
}

/** Every scannable production source file under `apps/web/src`, repo-relative with forward slashes. */
export function scannedFiles(root) {
	const found = [];
	const startDir = join(root, SCANNED_DIRECTORY);
	if (!existsSync(startDir)) return found;
	const walk = (current) => {
		for (const entry of readdirSync(current)) {
			const fullPath = join(current, entry);
			if (statSync(fullPath).isDirectory()) {
				if (!SKIP_DIRECTORIES.has(entry)) walk(fullPath);
			} else if (SOURCE_EXTENSIONS.some((ext) => entry.endsWith(ext))) {
				const file = relative(root, fullPath).split(sep).join("/");
				if (!isExempt(file)) found.push(file);
			}
		}
	};
	walk(startDir);
	return found.sort();
}

export function readBaseline(root) {
	const baselinePath = join(root, BASELINE_RELATIVE);
	if (!existsSync(baselinePath)) return {};
	const parsed = JSON.parse(readFileSync(baselinePath, "utf8"));
	return parsed.files && typeof parsed.files === "object" ? parsed.files : {};
}

export function writeBaseline(root, filesMap) {
	const sorted = {};
	for (const key of Object.keys(filesMap).sort()) {
		sorted[key] = filesMap[key];
	}
	const payload = {
		maxImports: MAX_IMPORTS,
		files: sorted,
	};
	writeFileSync(join(root, BASELINE_RELATIVE), `${JSON.stringify(payload, null, "\t")}\n`, "utf8");
}

/**
 * Evaluate import fan-out against `maxImports` and optional `baseline`.
 * Returns `{ counts, violations, ratchetable }`.
 */
export function checkImportFanout(root, { maxImports = MAX_IMPORTS, baseline = readBaseline(root) } = {}) {
	const counts = {};
	const violations = [];
	const ratchetable = [];

	for (const file of scannedFiles(root)) {
		const count = countStaticImports(readFileSync(join(root, file), "utf8"));
		counts[file] = count;
		const allowed = typeof baseline[file] === "number" ? Math.max(maxImports, baseline[file]) : maxImports;
		if (count > allowed) {
			violations.push({ file, count, allowed });
		} else if (typeof baseline[file] === "number" && count < baseline[file]) {
			ratchetable.push({ file, count, previous: baseline[file] });
		}
	}

	for (const file of Object.keys(baseline)) {
		if (!(file in counts)) {
			ratchetable.push({ file, count: 0, previous: baseline[file] });
		}
	}

	violations.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
	return { counts, violations, ratchetable };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? fileURLToPath(new URL("../", import.meta.url)) : resolve(argv[rootFlag + 1]);
	const maxFlag = argv.indexOf("--max");
	const maxImports = maxFlag === -1 ? MAX_IMPORTS : Number(argv[maxFlag + 1]);
	const update = argv.includes("--update");

	if (update) {
		const { counts } = checkImportFanout(root, { maxImports, baseline: {} });
		const nextBaseline = {};
		for (const [file, count] of Object.entries(counts)) {
			if (count > maxImports) nextBaseline[file] = count;
		}
		writeBaseline(root, nextBaseline);
		console.log(
			`import-fanout baseline updated (${Object.keys(nextBaseline).length} grandfathered file(s), max ${maxImports})`,
		);
		return 0;
	}

	const baseline = readBaseline(root);
	const { counts, violations, ratchetable } = checkImportFanout(root, { maxImports, baseline });

	for (const { file, count, allowed } of violations) {
		console.error(`error: ${file} has ${count} static imports (limit ${allowed})`);
	}

	if (violations.length > 0) {
		console.error(`import-fanout check failed: ${violations.length} file(s) exceed import limit`);
		return 1;
	}

	const grandfathered = Object.keys(baseline).length;
	const ratchetNote =
		ratchetable.length > 0 ? ` (${ratchetable.length} file(s) improved; run with --update to tighten baseline)` : "";
	console.log(
		`import-fanout check passed (${Object.keys(counts).length} file(s) scanned, max ${maxImports}, ${grandfathered} grandfathered)${ratchetNote}`,
	);
	return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exitCode = main(process.argv.slice(2));
}

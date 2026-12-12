#!/usr/bin/env node
// Dead code and unused dependency guardrail.
//
// 1. Reaches all production files via BFS from real entrypoints (static/dynamic imports, exports,
//    require, new URL, HTML scripts, CSS @import, Rust include_str!) and fails on unreachable
//    production files under `packages/` or `apps/`.
// 2. Checks that every dependency in workspace `package.json` `"dependencies"` is referenced by
//    source or config files inside that package (excluding explicit runtime-implicit exceptions).
//
// Usage: node tools/check-dead-code.mjs [--root <dir>]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SCAN_EXTENSIONS = new Set([...CODE_EXTENSIONS, ".json", ".css", ".html", ".rs"]);
const SKIP_DIRECTORIES = new Set(["node_modules", "dist", "gen", "target", ".git", "build", "icons", "vendor"]);
const SCANNED_ROOTS = ["apps", "packages", "scripts", "tools"];

const SPECIFIER_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\1/g;
const NEW_URL_PATTERN = /new\s+URL\(\s*["'](\.[^"'\n]+)["']/g;
const CSS_IMPORT_PATTERN = /@import\s+["']([^"'\n]+)["']/g;
const HTML_SCRIPT_PATTERN = /src=["']([^"'\n]+)["']/g;
const RUST_INCLUDE_PATTERN = /include_(?:str|bytes)!\(\s*"([^"\n]+)"/g;
const PACKAGE_IMPORT_PATTERN =
	/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+|@import\s+)["']([^"'./\n][^"'\n]*)["']/g;
const STATIC_TAURI_IMPORT_PATTERN = /^\s*import(?!\s+type\b)\s+[^;\n]*\bfrom\s+["'](@tauri-apps\/[^"'\n]+)["']/gm;
const STATIC_TAURI_SIDE_EFFECT_PATTERN = /^\s*import\s+["'](@tauri-apps\/[^"'\n]+)["']/gm;

const TEST_OR_FIXTURE_PATTERNS = [
	/\.test\.[cm]?[jt]sx?$/,
	/\.spec\.[cm]?[jt]sx?$/,
	/\.d\.ts$/,
	/(?:^|\/)tests\//,
	/(?:^|\/)vite-env\.d\.ts$/,
	/(?:^|\/)(?:vite|vitest)\.config\.[cm]?[jt]s$/,
	/-fixture\.ts$/,
	/\.fixtures\.[jt]sx?$/,
	/\.mock\.ts$/,
];

/** Paused features from commit `a91a09a5` retained pending explicit removal. */
const PAUSED_PREFIXES = ["apps/miniprogram/"];
const PAUSED_FILES = new Set([
	"apps/web/src/app/reception-library.tsx",
	"apps/web/src/app/reception-library-directory.tsx",
	"apps/web/src/app/reception-library-editor.tsx",
	"apps/web/src/app/reception-library-details.tsx",
	"apps/web/src/app/reception-library-drag.tsx",
	"apps/web/src/app/reception-library-paths.ts",
	"apps/web/src/app/reception-organization.tsx",
	"apps/web/src/app/reception-organization-tree.tsx",
	"apps/web/src/app/reception-setting.tsx",
	"apps/web/src/app/frame-screens/people.tsx",
	"apps/web/src/pages/people/people-list.tsx",
	"apps/web/src/pages/people/people-conversation.tsx",
	"apps/web/src/pages/chat-actions/index.tsx",
	"apps/web/src/pages/chat-actions/add-contacts.tsx",
	"apps/web/src/pages/chat-actions/chat-menu.tsx",
	"apps/web/src/pages/chat-actions/create-group.tsx",
	"apps/web/src/pages/chat-actions/create-bot.tsx",
	"apps/web/src/pages/qr-scanner.tsx",
	"apps/web/src/lib/qr-target.ts",
	"apps/web/src/lib/qr-decoder.ts",
	"apps/web/src/lib/bot-defaults.ts",
]);

/** Dependencies referenced indirectly (Vite polyfills, dynamic resolution, CSS tokens, etc.). */
const RUNTIME_IMPLICIT_DEPS = {
	"apps/desktop/artifact-scripts/package.json": new Set(["playwright"]),
	"apps/web/package.json": new Set(["readable-stream"]),
	"packages/ui/components/package.json": new Set(["@yonder/ui-tokens"]),
};

/** Public workspace package entries consumed by external repos (`yonder`, `yonder-admin`, etc.). */
const SHARED_PACKAGE_ENTRIES = [
	"packages/protocol/src/index.ts",
	"packages/api-client/src/index.ts",
	"packages/ui/tokens/src/index.ts",
	"packages/ui/components/src/index.ts",
	"packages/ui/chat-model/src/index.ts",
	"packages/ui/chat-presentation/src/index.ts",
	"packages/ui/auth-presentation/src/index.ts",
	"packages/ui/features/legal/src/index.ts",
	"packages/ui/i18n/src/index.ts",
	"packages/ui/data/src/index.ts",
	"packages/ui/shell/src/index.ts",
];

const toPosix = (path) => path.split(sep).join("/");

function walkRepoFiles(root) {
	const files = new Set();
	const walk = (current) => {
		let entries;
		try {
			entries = readdirSync(current);
		} catch {
			return;
		}
		for (const entry of entries) {
			const abs = join(current, entry);
			let stat;
			try {
				stat = statSync(abs);
			} catch {
				continue;
			}
			if (stat.isDirectory()) {
				if (!SKIP_DIRECTORIES.has(entry)) walk(abs);
			} else {
				files.add(toPosix(relative(root, abs)));
			}
		}
	};
	for (const top of SCANNED_ROOTS) walk(join(root, top));
	return files;
}

function readPackageMetadata(root, files) {
	const entries = new Map();
	const pkgRoots = new Map();
	const manifests = [];
	for (const file of files) {
		if (!file.endsWith("/package.json") && file !== "package.json") continue;
		let data;
		try {
			data = JSON.parse(readFileSync(join(root, file), "utf8"));
		} catch {
			continue;
		}
		manifests.push({ file, dir: file === "package.json" ? "" : toPosix(dirname(file)), data });
		if (typeof data.name !== "string") continue;
		const dir = file === "package.json" ? "" : toPosix(dirname(file));
		pkgRoots.set(data.name, dir);
		if (typeof data.exports === "string") {
			entries.set(`${data.name}::.`, toPosix(normalize(join(dir, data.exports))));
		} else if (data.exports && typeof data.exports === "object") {
			for (const [subpath, target] of Object.entries(data.exports)) {
				if (typeof target === "string") {
					entries.set(`${data.name}::${subpath}`, toPosix(normalize(join(dir, target))));
				} else if (target && typeof target === "object") {
					for (const val of Object.values(target)) {
						if (typeof val === "string") {
							entries.set(`${data.name}::${subpath}`, toPosix(normalize(join(dir, val))));
							break;
						}
					}
				}
			}
		} else if (typeof data.main === "string") {
			entries.set(`${data.name}::.`, toPosix(normalize(join(dir, data.main))));
		}
	}
	return { entries, pkgRoots, manifests };
}

function resolveSpecifier(fromFile, spec, files, entries, pkgRoots) {
	if (spec.startsWith(".")) {
		const base = toPosix(normalize(join(dirname(fromFile), spec)));
		const candidates = [
			base,
			`${base}.ts`,
			`${base}.tsx`,
			`${base}.js`,
			`${base}.mjs`,
			`${base}.cjs`,
			`${base}/index.ts`,
			`${base}/index.tsx`,
			`${base}/index.js`,
		];
		if (base.endsWith(".js")) candidates.push(`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.tsx`);
		for (const candidate of candidates) {
			if (files.has(candidate)) return candidate;
		}
		return null;
	}
	for (const [key, target] of entries) {
		const sepIdx = key.indexOf("::");
		const name = key.slice(0, sepIdx);
		const subpath = key.slice(sepIdx + 2);
		if (subpath === "." && spec === name && files.has(target)) return target;
		if (subpath.startsWith("./") && spec === `${name}${subpath.slice(1)}` && files.has(target)) return target;
	}
	for (const [name, dir] of pkgRoots) {
		if (spec === name) {
			for (const candidate of [join(dir, "src/index.ts"), join(dir, "src/index.tsx")]) {
				const posix = toPosix(candidate);
				if (files.has(posix)) return posix;
			}
		} else if (spec.startsWith(`${name}/`)) {
			const sub = spec.slice(name.length + 1);
			for (const candidate of [
				join(dir, sub),
				join(dir, "src", sub),
				`${join(dir, sub)}.ts`,
				`${join(dir, sub)}.tsx`,
				`${join(dir, "src", sub)}.ts`,
				`${join(dir, "src", sub)}.tsx`,
			]) {
				const posix = toPosix(candidate);
				if (files.has(posix)) return posix;
			}
		}
	}
	return null;
}

function hasExtension(file, extensions) {
	return extensions.some((ext) => file.endsWith(ext));
}

function isProdCheckTarget(file) {
	if (!file.startsWith("apps/") && !file.startsWith("packages/")) return false;
	if (!hasExtension(file, [...CODE_EXTENSIONS])) return false;
	if (TEST_OR_FIXTURE_PATTERNS.some((pattern) => pattern.test(file))) return false;
	if (PAUSED_FILES.has(file)) return false;
	if (PAUSED_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
	return true;
}

function packageNameFromImport(spec) {
	if (spec.startsWith("node:") || spec.startsWith("virtual:") || spec.startsWith("tauri")) return null;
	if (spec.startsWith("@")) {
		const parts = spec.split("/");
		return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : spec;
	}
	return spec.split("/")[0];
}

/** Check unreachable production files and unused package dependencies under `root`. */
export function checkDeadCode(root) {
	const files = walkRepoFiles(root);
	const { entries, pkgRoots, manifests } = readPackageMetadata(root, files);
	const adjacency = new Map();

	for (const file of files) {
		if (PAUSED_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;
		if (!hasExtension(file, [...SCAN_EXTENSIONS])) continue;
		const text = readFileSync(join(root, file), "utf8");
		const targets = new Set();
		for (const match of text.matchAll(SPECIFIER_PATTERN)) {
			const target = resolveSpecifier(file, match[2], files, entries, pkgRoots);
			if (target) targets.add(target);
		}
		for (const match of text.matchAll(NEW_URL_PATTERN)) {
			const target = resolveSpecifier(file, match[1], files, entries, pkgRoots);
			if (target) targets.add(target);
		}
		if (file.endsWith(".css")) {
			for (const match of text.matchAll(CSS_IMPORT_PATTERN)) {
				const target = resolveSpecifier(file, match[1], files, entries, pkgRoots);
				if (target) targets.add(target);
			}
		}
		if (file.endsWith(".html")) {
			for (const match of text.matchAll(HTML_SCRIPT_PATTERN)) {
				const raw = match[1].startsWith("/") ? `.${match[1]}` : match[1];
				const target = resolveSpecifier(file, raw, files, entries, pkgRoots);
				if (target) targets.add(target);
			}
		}
		if (file.endsWith(".rs")) {
			for (const match of text.matchAll(RUST_INCLUDE_PATTERN)) {
				const target = resolveSpecifier(file, `./${match[1]}`, files, entries, pkgRoots);
				if (target) targets.add(target);
			}
		}
		adjacency.set(file, targets);
	}

	const roots = [
		"apps/web/index.html",
		"apps/web/tray.html",
		"apps/web/src/main.tsx",
		"apps/web/public/push-sw.js",
		"apps/web/public/yonder-sw.js",
		"apps/headless/src/cli.mjs",
		...SHARED_PACKAGE_ENTRIES,
	];
	for (const file of files) {
		if (PAUSED_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;
		if (
			/^apps\/[^/]+\/src\/(?:main|index)\.[cm]?[jt]sx?$/.test(file) ||
			/^apps\/desktop\/artifact-scripts\/[^/]+\.mjs$/.test(file) ||
			/^apps\/desktop\/prepare-[^/]+\.mjs$/.test(file) ||
			(file.startsWith("apps/desktop/src-tauri/src/") && file.endsWith(".rs")) ||
			((file.startsWith("scripts/") || file.startsWith("tools/")) &&
				!TEST_OR_FIXTURE_PATTERNS.some((p) => p.test(file)))
		) {
			roots.push(file);
		}
	}

	const visited = new Set();
	const queue = [];
	for (const entry of roots) {
		if (files.has(entry) && !visited.has(entry)) {
			visited.add(entry);
			queue.push(entry);
		}
	}
	while (queue.length > 0) {
		const current = queue.shift();
		const neighbors = adjacency.get(current);
		if (!neighbors) continue;
		for (const next of neighbors) {
			if (!visited.has(next)) {
				visited.add(next);
				queue.push(next);
			}
		}
	}

	const deadFiles = [];
	for (const file of [...files].sort()) {
		if (isProdCheckTarget(file) && !visited.has(file)) deadFiles.push(file);
	}

	const unusedDeps = [];
	for (const { file, dir, data } of manifests) {
		if (PAUSED_PREFIXES.some((prefix) => file.startsWith(prefix))) continue;
		const deps = Object.keys(data.dependencies ?? {}).filter((dep) => !dep.startsWith("@types/"));
		if (deps.length === 0) continue;
		const prefix = dir ? `${dir}/` : "";
		const used = new Set();
		for (const src of files) {
			if (prefix && !src.startsWith(prefix)) continue;
			if (src === file || !hasExtension(src, [...CODE_EXTENSIONS, ".css", ".json"])) continue;
			const text = readFileSync(join(root, src), "utf8");
			for (const match of text.matchAll(PACKAGE_IMPORT_PATTERN)) {
				const pkg = packageNameFromImport(match[1]);
				if (pkg) used.add(pkg);
			}
		}
		const allowed = RUNTIME_IMPLICIT_DEPS[file];
		for (const dep of deps) {
			if (!used.has(dep) && !allowed?.has(dep)) unusedDeps.push({ manifest: file, dep });
		}
	}

	const staticTauriImports = [];
	for (const file of [...files].sort()) {
		if (!file.startsWith("apps/web/src/") || !hasExtension(file, [...CODE_EXTENSIONS])) continue;
		if (TEST_OR_FIXTURE_PATTERNS.some((pattern) => pattern.test(file))) continue;
		const text = readFileSync(join(root, file), "utf8");
		for (const pattern of [STATIC_TAURI_IMPORT_PATTERN, STATIC_TAURI_SIDE_EFFECT_PATTERN]) {
			for (const match of text.matchAll(pattern)) staticTauriImports.push({ file, specifier: match[1] });
		}
	}

	return { deadFiles, unusedDeps, staticTauriImports };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? fileURLToPath(new URL("../", import.meta.url)) : resolve(argv[rootFlag + 1]);
	const { deadFiles, unusedDeps, staticTauriImports } = checkDeadCode(root);
	for (const file of deadFiles) console.error(`error: unreachable production file ${file}`);
	for (const { manifest, dep } of unusedDeps) console.error(`error: unused dependency "${dep}" in ${manifest}`);
	for (const { file, specifier } of staticTauriImports) {
		console.error(`error: static Tauri runtime import "${specifier}" in ${file} (use dynamic import())`);
	}
	if (deadFiles.length > 0 || unusedDeps.length > 0 || staticTauriImports.length > 0) {
		console.error(
			`dead-code check failed (${deadFiles.length} file(s), ${unusedDeps.length} dep(s), ${staticTauriImports.length} static Tauri import(s))`,
		);
		return 1;
	}
	console.log("dead-code check passed");
	return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	process.exitCode = main(process.argv.slice(2));
}

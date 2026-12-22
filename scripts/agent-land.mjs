#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const CHECKED_EXTENSIONS = new Set([...CODE_EXTENSIONS, ".css"]);
const JS_EXT_SWAP = new Map([
	[".js", [".ts", ".tsx", ".mts", ".cts", ".jsx"]],
	[".jsx", [".tsx", ".ts"]],
	[".mjs", [".mts"]],
	[".cjs", [".cts"]],
]);
const JS_APPEND_EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".json", ".css"];
const JS_INDEX_FILES = ["index.ts", "index.tsx", "index.js", "index.jsx", "index.mjs", "index.cjs", "index.css"];
const SPECIFIER_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\1/g;
const CSS_IMPORT_PATTERN =
	/@import\s+(?:url\(\s*(?:"([^"'\n]+)"|'([^"'\n]+)'|([^\s)"']+))\s*\)|"([^"'\n]+)"|'([^"'\n]+)')/gi;

const USAGE = "Usage: node scripts/agent-land.mjs --files <paths...> --message <msg> [--dry-run] [--no-push]";
const toPosix = (value) => value.split(sep).join("/");

function run(command, args, cwd, { inherit = false, allowNullTrim = true } = {}) {
	const child = spawnSync(command, args, {
		cwd,
		encoding: "utf8",
		stdio: inherit ? "inherit" : ["ignore", "pipe", "pipe"],
	});
	if (child.error) throw child.error;
	if (child.status !== 0) {
		throw new Error(child.stderr?.trim() || `${command} ${args.join(" ")} exited with ${child.signal || child.status}`);
	}
	const out = child.stdout ?? "";
	return allowNullTrim ? out.trim() : out;
}

function git(cwd, ...args) {
	return run("git", ["-C", cwd, ...args], cwd);
}

function gitNullList(cwd, ...args) {
	const out = run("git", ["-C", cwd, ...args], cwd, { allowNullTrim: false });
	return out ? out.split("\0").filter(Boolean) : [];
}

function parseArgs(argv) {
	const files = [];
	let message;
	let dryRun = false;
	let noPush = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--files") {
			let count = 0;
			while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
				files.push(argv[++i]);
				count++;
			}
			if (count === 0) throw new Error(`--files requires at least one path.\n${USAGE}`);
		} else if (arg === "--message" || arg === "-m") {
			if (i + 1 >= argv.length) throw new Error(`--message requires a value.\n${USAGE}`);
			message = argv[++i];
		} else if (arg.startsWith("--message=")) {
			message = arg.slice("--message=".length);
		} else if (arg === "--dry-run") {
			dryRun = true;
		} else if (arg === "--no-push") {
			noPush = true;
		} else {
			throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
		}
	}

	if (files.length === 0) throw new Error(`Missing --files.\n${USAGE}`);
	if (!message?.trim()) throw new Error(`Missing --message.\n${USAGE}`);
	return { files, message, dryRun, noPush };
}

function stripComments(source, isCss) {
	const pattern = isCss
		? /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\/\*[\s\S]*?\*\//g
		: /("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
	return source.replace(pattern, (match, literal) => (literal ? match : " "));
}

function extractRelativeSpecifiers(source, isCss) {
	const cleaned = stripComments(source, isCss);
	const found = [];
	if (isCss) {
		for (const match of cleaned.matchAll(CSS_IMPORT_PATTERN)) {
			const spec = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
			if (spec?.startsWith("./") || spec?.startsWith("../")) found.push(spec);
		}
		return found;
	}
	for (const match of cleaned.matchAll(SPECIFIER_PATTERN)) {
		const spec = match[2];
		if (spec.startsWith("./") || spec.startsWith("../")) found.push(spec);
	}
	return found;
}

function isFile(absPath) {
	return statSync(absPath, { throwIfNoEntry: false })?.isFile() === true;
}

function isInsideRoot(root, absPath) {
	const rel = relative(root, absPath);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function resolveRelativeTarget(root, importerAbs, rawSpecifier, isCss) {
	const specPath = rawSpecifier.split(/[?#]/, 1)[0];
	const base = resolve(dirname(importerAbs), specPath);
	if (!isInsideRoot(root, base)) {
		return { ok: false, reason: "outside-repo", expected: toPosix(relative(root, base)) };
	}

	const candidates = [base];
	if (isCss) {
		candidates.push(`${base}.css`, join(base, "index.css"));
	} else {
		const ext = extname(base);
		const swaps = JS_EXT_SWAP.get(ext);
		if (swaps) {
			const stem = base.slice(0, -ext.length);
			for (const nextExt of swaps) candidates.push(`${stem}${nextExt}`);
		}
		for (const nextExt of JS_APPEND_EXTS) candidates.push(`${base}${nextExt}`);
		for (const indexFile of JS_INDEX_FILES) candidates.push(join(base, indexFile));
	}

	for (const candidate of candidates) {
		if (isInsideRoot(root, candidate) && isFile(candidate)) {
			return { ok: true, resolved: toPosix(relative(root, candidate)) };
		}
	}
	return { ok: false, reason: "missing", expected: toPosix(relative(root, base)) };
}

export function checkImportClosure(root, selectedFiles, trackedInHead) {
	const selectedSet = new Set(selectedFiles);
	const problems = [];

	for (const file of selectedFiles) {
		const ext = extname(file);
		if (!CHECKED_EXTENSIONS.has(ext)) continue;
		const absPath = resolve(root, file);
		if (!existsSync(absPath) || !isFile(absPath)) continue;

		const isCss = ext === ".css";
		const source = readFileSync(absPath, "utf8");
		for (const specifier of extractRelativeSpecifiers(source, isCss)) {
			const result = resolveRelativeTarget(root, absPath, specifier, isCss);
			if (!result.ok) {
				problems.push(
					result.reason === "outside-repo"
						? `import target outside repo: ${result.expected} (imported as "${specifier}" by ${file})`
						: `missing import target: ${result.expected} (imported as "${specifier}" by ${file})`,
				);
				continue;
			}
			if (!selectedSet.has(result.resolved) && !trackedInHead.has(result.resolved)) {
				problems.push(`untracked/unselected import target: ${result.resolved} (imported as "${specifier}" by ${file})`);
			}
		}
	}

	return problems;
}

function normalizeSelectedFiles(repoRoot, invokeCwd, rawFiles) {
	const seen = new Set();
	const normalized = [];
	for (const raw of rawFiles) {
		const abs = resolve(invokeCwd, raw);
		if (!isInsideRoot(repoRoot, abs)) {
			throw new Error(`Path is outside repository: ${raw}`);
		}
		const rel = toPosix(relative(repoRoot, abs));
		if (!seen.has(rel)) {
			seen.add(rel);
			normalized.push(rel);
		}
	}
	return normalized;
}

function requireAttachedBranch(repoRoot) {
	const result = spawnSync("git", ["-C", repoRoot, "symbolic-ref", "--short", "HEAD"], {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	if (result.status !== 0) {
		throw new Error("Refusing detached HEAD; switch to main or a branch before landing");
	}
	return result.stdout.trim();
}

function land(argv) {
	const { files, message, dryRun, noPush } = parseArgs(argv);
	const invokeCwd = process.cwd();
	const repoRoot = git(invokeCwd, "rev-parse", "--show-toplevel");
	const branch = requireAttachedBranch(repoRoot);
	const selectedFiles = normalizeSelectedFiles(repoRoot, invokeCwd, files);
	const selectedSet = new Set(selectedFiles);

	const trackedInHead = new Set(gitNullList(repoRoot, "ls-tree", "-r", "--name-only", "-z", "HEAD"));
	const closureProblems = checkImportClosure(repoRoot, selectedFiles, trackedInHead);
	if (closureProblems.length > 0) {
		throw new Error(`Import-closure preflight failed:\n${closureProblems.map((p) => `  - ${p}`).join("\n")}`);
	}

	if (dryRun) {
		console.log(`agent-land dry-run (${branch}): import-closure OK for ${selectedFiles.length} file(s)`);
		for (const file of selectedFiles) console.log(`  - ${file}`);
		return;
	}

	const stagedBefore = gitNullList(repoRoot, "diff", "--cached", "--name-only", "-z");
	const unrelatedStaged = stagedBefore.filter((file) => !selectedSet.has(file));
	if (unrelatedStaged.length > 0) {
		throw new Error(
			`Unrelated staged files present; unstage them before landing:\n${unrelatedStaged.map((f) => `  - ${f}`).join("\n")}`,
		);
	}

	run("npm", ["run", "check"], repoRoot, { inherit: true });

	run("git", ["-C", repoRoot, "add", "--", ...selectedFiles], repoRoot);
	const stagedAfter = gitNullList(repoRoot, "diff", "--cached", "--name-only", "-z");
	const unexpected = stagedAfter.filter((file) => !selectedSet.has(file));
	if (unexpected.length > 0) {
		throw new Error(`Refusing to commit unexpected staged files: ${unexpected.join(", ")}`);
	}
	if (stagedAfter.length === 0) {
		throw new Error("No changes staged for the selected --files");
	}

	run("git", ["-C", repoRoot, "commit", "-m", message], repoRoot, { inherit: true });
	run("git", ["-C", repoRoot, "pull", "--rebase", "origin", "main"], repoRoot, { inherit: true });
	if (!noPush) {
		const target = branch === "main" ? "main" : "HEAD";
		run("git", ["-C", repoRoot, "push", "origin", target], repoRoot, { inherit: true });
	}
	console.log(`agent-land: landed ${selectedFiles.length} file(s) on ${branch}${noPush ? " (no-push)" : ""}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	try {
		land(process.argv.slice(2));
	} catch (error) {
		console.error(`agent-land: ${error.message}`);
		process.exitCode = 1;
	}
}

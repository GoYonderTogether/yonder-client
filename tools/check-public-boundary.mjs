#!/usr/bin/env node
/**
 * Enforces yonder-client's public GPL-3.0 boundary and debug Keychain guards:
 * - No private server repo paths or production DB URLs in TS/JS/JSON/Rust/ObjC++/Swift files
 * - Every Keychain entrypoint in desktop_credentials.rs checks use_debug_file_store() first
 * - createKeychainStorage() in apps/web/src/lib/keychain.ts checks isDevNoKeychainBuild() first
 *
 * Usage: node tools/check-public-boundary.mjs [--root <dir>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "build", "target", ".next", "gen"]);
const SCANNED_EXT = /\.(ts|tsx|js|mjs|cjs|json|rs|mm|swift)$/;
const RUST_CREDENTIALS_REL = "apps/desktop/src-tauri/src/desktop_credentials.rs";
const TS_KEYCHAIN_REL = "apps/web/src/lib/keychain.ts";
const RUST_KEYCHAIN_CALL_RE = /\b(?:Entry::|model_entry\(|read\(|remove\()/;

const QUICK_MATCH_RE = /Documents\/yonder\/|postgres/i;
const FORBIDDEN_PATTERNS = [
	{ name: "private-server-path", re: /Documents\/yonder\/yonder(?![-a-z])/ },
	{ name: "private-admin-path", re: /Documents\/yonder\/yonder-admin/ },
	{ name: "postgres-prod-url", re: /postgres(?:ql)?:\/\/[^/\s'"]+@(?!(?:localhost|127\.0\.0\.1|postgres|db)\b)/i },
];

function walk(dir, out = []) {
	if (!fs.existsSync(dir)) return out;
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) walk(full, out);
		else if (SCANNED_EXT.test(entry.name)) out.push(full);
	}
	return out;
}

function findMatchingBrace(source, openIndex) {
	let depth = 0;
	for (let i = openIndex; i < source.length; i++) {
		const ch = source[i];
		const next = source[i + 1];
		if (ch === "/" && next === "/") {
			while (i < source.length && source[i] !== "\n") i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			i += 2;
			while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i++;
			i++;
			continue;
		}
		if (ch === '"') {
			i++;
			while (i < source.length && source[i] !== '"') {
				if (source[i] === "\\") i++;
				i++;
			}
			continue;
		}
		if (ch === "'" && source[i + 2] === "'") {
			i += 2;
			continue;
		}
		if (ch === "{") depth++;
		else if (ch === "}") {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

function parseRustFunctions(source) {
	const fns = [];
	const fnRe = /(?:(#\[tauri::command\]\s*))?(?:(pub(?:\([^)]*\))?)\s+)?(?:async\s+)?fn\s+(\w+)\s*\(/g;
	for (let match = fnRe.exec(source); match !== null; match = fnRe.exec(source)) {
		const isCommand = Boolean(match[1]);
		const isPub = Boolean(match[2]);
		const name = match[3];
		const openBrace = source.indexOf("{", match.index);
		if (openBrace === -1) continue;
		// Skip nested braces/blocks inside other functions by checking indentation/preceding line context.
		const beforeLine = source.slice(source.lastIndexOf("\n", match.index) + 1, match.index);
		if (beforeLine.trim().length > 0 && !beforeLine.trim().startsWith("#[")) continue;
		const closeBrace = findMatchingBrace(source, openBrace);
		if (closeBrace === -1) continue;
		const attrWindow = source.slice(Math.max(0, match.index - 80), match.index);
		const hasCommandAttr = isCommand || /#\[tauri::command\]\s*$/.test(attrWindow);
		fns.push({
			name,
			isEntrypoint: isPub || hasCommandAttr,
			body: source.slice(openBrace + 1, closeBrace),
		});
		fnRe.lastIndex = closeBrace + 1;
	}
	return fns;
}

export function checkRustKeychainGuards(source, rel = RUST_CREDENTIALS_REL) {
	const errors = [];
	if (!/\bfn\s+use_debug_file_store\s*\(/.test(source)) {
		errors.push(`[keychain-guard] ${rel} is missing use_debug_file_store()`);
	}
	for (const fn of parseRustFunctions(source)) {
		if (!fn.isEntrypoint) continue;
		const callMatch = RUST_KEYCHAIN_CALL_RE.exec(fn.body);
		if (!callMatch) continue;
		const guardMatch = /\bif\s+use_debug_file_store\s*\(\s*\)/.exec(fn.body);
		if (!guardMatch || guardMatch.index > callMatch.index) {
			errors.push(
				`[keychain-guard] ${rel}: ${fn.name}() accesses Keychain without checking use_debug_file_store() first`,
			);
		}
	}
	return errors;
}

export function checkTsKeychainGuards(source, rel = TS_KEYCHAIN_REL) {
	const errors = [];
	if (!/\bfunction\s+isDevNoKeychainBuild\s*\(/.test(source)) {
		errors.push(`[keychain-guard] ${rel} is missing isDevNoKeychainBuild()`);
	}
	const match = /export\s+(?:async\s+)?function\s+createKeychainStorage\s*\(/.exec(source);
	if (!match) {
		errors.push(`[keychain-guard] ${rel} is missing createKeychainStorage()`);
		return errors;
	}
	const openBrace = source.indexOf("{", match.index);
	const closeBrace = openBrace === -1 ? -1 : findMatchingBrace(source, openBrace);
	if (openBrace === -1 || closeBrace === -1) {
		errors.push(`[keychain-guard] ${rel}: could not parse createKeychainStorage()`);
		return errors;
	}
	const body = source.slice(openBrace + 1, closeBrace);
	const guardMatch = /\bif\s*\(\s*isDevNoKeychainBuild\s*\(\s*\)\s*\)/.exec(body);
	const keychainCall = /\b(?:createIosSharedKeychainStorage\s*\(|invoke\s*[<(])/.exec(body);
	if (!guardMatch || (keychainCall && guardMatch.index > keychainCall.index)) {
		errors.push(
			`[keychain-guard] ${rel}: createKeychainStorage() must check isDevNoKeychainBuild() before Keychain access`,
		);
	}
	return errors;
}

export function checkPublicBoundary(root) {
	const files = [...walk(path.join(root, "apps")), ...walk(path.join(root, "packages"))];
	const errors = [];

	for (const fp of files) {
		const rel = path.relative(root, fp).replaceAll("\\", "/");
		if (/\.(test|spec)\.(ts|tsx|mjs)$/.test(rel)) continue;
		const content = fs.readFileSync(fp, "utf8");
		if (!QUICK_MATCH_RE.test(content)) continue;
		for (const { name, re } of FORBIDDEN_PATTERNS) {
			if (re.test(content)) {
				errors.push(`[${name}] ${rel} matched forbidden pattern ${re}`);
			}
		}
	}

	const rustPath = path.join(root, RUST_CREDENTIALS_REL);
	if (fs.existsSync(rustPath)) {
		errors.push(...checkRustKeychainGuards(fs.readFileSync(rustPath, "utf8")));
	}

	const tsPath = path.join(root, TS_KEYCHAIN_REL);
	if (fs.existsSync(tsPath)) {
		errors.push(...checkTsKeychainGuards(fs.readFileSync(tsPath, "utf8")));
	}

	return { files, errors };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root =
		rootFlag === -1
			? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
			: path.resolve(argv[rootFlag + 1]);
	const { files, errors } = checkPublicBoundary(root);

	if (errors.length > 0) {
		console.error(`FAIL (${errors.length}):`);
		for (const e of errors) console.error(`  - ${e}`);
		return 1;
	}

	console.log(`OK: yonder-client public boundary check passed across ${files.length} files.`);
	return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

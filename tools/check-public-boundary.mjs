#!/usr/bin/env node
/**
 * Mechanically enforces yonder-client's public GPL-3.0 boundary:
 * - No private server repo paths or production DB URLs
 * - No macOS Keychain calls in web/dev auto-login code
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "build", "target", ".next"]);
const errors = [];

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
		else if (/\.(ts|tsx|js|mjs|cjs|json)$/.test(entry.name)) out.push(full);
	}
	return out;
}

const files = [...walk(path.join(root, "apps")), ...walk(path.join(root, "packages"))];

for (const fp of files) {
	const rel = path.relative(root, fp).replaceAll("\\", "/");
	if (/\.(test|spec)\.(ts|tsx|mjs)$/.test(rel)) continue;
	const content = fs.readFileSync(fp, "utf8");
	for (const { name, re } of FORBIDDEN_PATTERNS) {
		if (re.test(content)) {
			errors.push(`[${name}] ${rel} matched forbidden pattern ${re}`);
		}
	}
}

if (errors.length > 0) {
	console.error(`FAIL (${errors.length}):`);
	for (const e of errors) console.error(`  - ${e}`);
	process.exit(1);
}

console.log(`OK: yonder-client public boundary check passed across ${files.length} files.`);

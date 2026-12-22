#!/usr/bin/env node
/**
 * Enforces parity between `tools/check-*.mjs` scripts invoked by `package.json` `scripts.check`
 * and `.github/workflows/ci.yml`.
 *
 * Usage: node tools/check-ci-parity.mjs [--root <dir>]
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CHECK_SCRIPT_RE = /\bnode\s+(tools\/check-[\w-]+\.mjs)\b/g;

function extractChecks(text) {
	const found = new Set();
	for (const match of text.matchAll(CHECK_SCRIPT_RE)) found.add(match[1]);
	return [...found].sort();
}

function stripYamlComments(text) {
	return text
		.split(/\r?\n/)
		.filter((line) => !line.trimStart().startsWith("#"))
		.join("\n");
}

export function checkCiParity(root) {
	const pkgPath = join(root, "package.json");
	const ciPath = join(root, ".github/workflows/ci.yml");
	const errors = [];

	if (!existsSync(pkgPath)) return { localChecks: [], ciChecks: [], errors: ["missing package.json"] };
	if (!existsSync(ciPath)) return { localChecks: [], ciChecks: [], errors: ["missing .github/workflows/ci.yml"] };

	const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
	const checkScript = typeof pkg.scripts?.check === "string" ? pkg.scripts.check : "";
	const ciText = stripYamlComments(readFileSync(ciPath, "utf8"));

	const localChecks = extractChecks(checkScript);
	const ciChecks = extractChecks(ciText);
	const localSet = new Set(localChecks);
	const ciSet = new Set(ciChecks);

	for (const script of localChecks) {
		if (!ciSet.has(script)) {
			errors.push(`${script} is in package.json scripts.check but missing from .github/workflows/ci.yml`);
		}
	}
	for (const script of ciChecks) {
		if (!localSet.has(script)) {
			errors.push(`${script} is in .github/workflows/ci.yml but missing from package.json scripts.check`);
		}
	}
	if (localChecks.length === 0) {
		errors.push("package.json scripts.check invokes no tools/check-*.mjs scripts");
	}

	return { localChecks, ciChecks, errors };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? resolve(fileURLToPath(new URL("../", import.meta.url))) : resolve(argv[rootFlag + 1]);
	const { localChecks, errors } = checkCiParity(root);

	if (errors.length > 0) {
		console.error(`FAIL (${errors.length}):`);
		for (const err of errors) console.error(`  - ${err}`);
		return 1;
	}

	console.log(`OK: ci parity check passed (${localChecks.length} check script(s)).`);
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

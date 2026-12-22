#!/usr/bin/env node
/**
 * Verifies `docs/architecture.md` stays synchronized with workspace packages declared in `package.json`:
 *   1. Every workspace path in `package.json` `workspaces` appears in `docs/architecture.md`.
 *   2. Every `packages/...` or `apps/...` workspace path listed in the architecture map code block
 *      exists in `package.json` `workspaces` (zero stale package entries).
 *
 * Usage: node tools/check-architecture-map.mjs [--root <dir>]
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARCH_DOC = "docs/architecture.md";
const MAP_PATH_RE = /\b((?:apps|packages)\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)\b/g;

function extractMapCodeBlockPaths(markdown) {
	const found = new Set();
	// Only inspect fenced ```text blocks (the architecture package map diagram) so prose mentions
	// like `apps/miniprogram` (standalone Taro shell) or `apps/web/src/features/*` are not misread.
	for (const block of markdown.matchAll(/```text\r?\n([\s\S]*?)```/g)) {
		for (const match of block[1].matchAll(MAP_PATH_RE)) {
			const p = match[1];
			// Ignore deeper source paths like apps/web/src/features
			if (p.includes("/src")) continue;
			found.add(p);
		}
	}
	return [...found].sort();
}

export function checkArchitectureMap(root) {
	const pkgPath = join(root, "package.json");
	const docPath = join(root, ARCH_DOC);
	const errors = [];

	if (!existsSync(pkgPath)) return { workspaces: [], errors: ["missing package.json"] };
	if (!existsSync(docPath)) return { workspaces: [], errors: [`missing ${ARCH_DOC}`] };

	const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
	const workspaces = Array.isArray(pkg.workspaces) ? [...pkg.workspaces].sort() : [];
	const wsSet = new Set(workspaces);
	const doc = readFileSync(docPath, "utf8");

	for (const ws of workspaces) {
		if (!doc.includes(ws)) {
			errors.push(`workspace "${ws}" in package.json is missing from ${ARCH_DOC}`);
		}
	}

	const mappedPaths = extractMapCodeBlockPaths(doc);
	for (const p of mappedPaths) {
		if (!wsSet.has(p)) {
			errors.push(`${ARCH_DOC} map lists "${p}" which is not in package.json workspaces`);
		}
	}

	return { workspaces, mappedPaths, errors };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? resolve(fileURLToPath(new URL("../", import.meta.url))) : resolve(argv[rootFlag + 1]);
	const { workspaces, errors } = checkArchitectureMap(root);
	if (errors.length > 0) {
		console.error(`architecture-map check failed (${errors.length}):`);
		for (const err of errors) console.error(`  - ${err}`);
		return 1;
	}
	console.log(`OK: architecture-map check passed (${workspaces.length} workspace(s)).`);
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

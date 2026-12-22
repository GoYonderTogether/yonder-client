#!/usr/bin/env node
/**
 * Reciprocal protocol drift check for yonder-client.
 * When the sibling `../yonder` server checkout exists (or `YONDER_SERVER_DIR` is set),
 * verifies `packages/protocol/src` matches the server copy so client protocol edits
 * are synced to `yonder` via `cd ../yonder && npm run sync:shared`.
 * Skips with a warning in standalone GPL clones and CI where `../yonder` is absent.
 *
 * Usage: node tools/check-sibling-protocol.mjs [--root <dir>]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SHARED_DIR = "packages/protocol/src";

export function resolveServerRoot(root, env = process.env) {
	const override = env.YONDER_SERVER_DIR?.trim();
	return {
		serverRoot: override ? resolve(override) : resolve(root, "../yonder"),
		label: override || "../yonder",
	};
}

function readTree(baseDir) {
	const files = {};
	if (!existsSync(baseDir)) return files;
	for (const entry of readdirSync(baseDir, { recursive: true, withFileTypes: true })) {
		if (entry.isDirectory()) continue;
		if (entry.name === ".DS_Store") continue;
		const fullPath = join(entry.parentPath, entry.name);
		if (!entry.isFile()) continue;
		const rel = relative(baseDir, fullPath).split(sep).join("/");
		files[rel] = readFileSync(fullPath);
	}
	return files;
}

export function checkSiblingProtocol(root, env = process.env) {
	const { serverRoot, label } = resolveServerRoot(root, env);
	const serverProtocolDir = join(serverRoot, SHARED_DIR);
	if (!existsSync(serverProtocolDir)) {
		return { missing: true, label, count: 0, files: [] };
	}
	const clientProtocolDir = join(root, SHARED_DIR);
	const clientFiles = readTree(clientProtocolDir);
	const serverFiles = readTree(serverProtocolDir);
	const allNames = new Set([...Object.keys(clientFiles), ...Object.keys(serverFiles)]);
	const files = [...allNames]
		.filter((name) => {
			const a = clientFiles[name];
			const b = serverFiles[name];
			return a === undefined || b === undefined || !a.equals(b);
		})
		.map((name) => `${SHARED_DIR}/${name}`)
		.sort();
	return { missing: false, label, count: Object.keys(clientFiles).length, files };
}

function main(argv) {
	const rootFlag = argv.indexOf("--root");
	const root = rootFlag === -1 ? resolve(fileURLToPath(new URL("../", import.meta.url))) : resolve(argv[rootFlag + 1]);
	const { missing, label, count, files } = checkSiblingProtocol(root);
	if (missing) {
		console.warn(`warning: ${label}/${SHARED_DIR} not found; skipping the sibling-protocol check`);
		return 0;
	}
	if (files.length > 0) {
		console.error(`sibling-protocol check failed (${files.length} differing file(s) vs ${label}/${SHARED_DIR}):`);
		for (const file of files) console.error(`  ${file}`);
		console.error("Run: cd ../yonder && npm run sync:shared");
		return 1;
	}
	console.log(`OK: sibling-protocol check passed (${count} file(s)).`);
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

#!/usr/bin/env node
// Build a standalone @yonder/headless dist/ tree by copying the reachable module
// graph from apps/headless/src/cli.mjs and apps/asset-local/, rewriting relative
// specifiers so the packed tarball runs without the source monorepo.
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";

const repoRoot = resolve(import.meta.dirname, "..");
const headlessDir = join(repoRoot, "apps/headless");
const srcDir = join(headlessDir, "src");
const assetLocalDir = join(repoRoot, "apps/asset-local");
const distDir = join(headlessDir, "dist");
const entryFile = join(srcDir, "cli.mjs");

const RELATIVE_IMPORT_RE = /\b(from\s+|import\s*\(\s*|import\s+)(["'])(\.{1,2}\/[^"'\n]+)\2/g;
const SPECIFIER_RE = /\b(?:from\s+|import\s*\(\s*|import\s+)(["'])([^"'\n]+)\1/g;
const toPosix = (p) => p.split(sep).join("/");

function isInside(file, root) {
	const rel = relative(root, file);
	return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
}

function destFor(sourceFile) {
	if (isInside(sourceFile, srcDir)) return join(distDir, relative(srcDir, sourceFile));
	if (isInside(sourceFile, assetLocalDir)) return join(distDir, "asset-local", relative(assetLocalDir, sourceFile));
	throw new Error(`Module outside allowed build roots: ${toPosix(relative(repoRoot, sourceFile))}`);
}

function toImportSpecifier(fromFile, targetFile) {
	const rel = toPosix(relative(dirname(fromFile), targetFile));
	return rel.startsWith(".") ? rel : `./${rel}`;
}

async function collectAndTransform() {
	const outputs = new Map();
	const queue = [entryFile];
	const seen = new Set();

	while (queue.length > 0) {
		const current = queue.shift();
		if (seen.has(current)) continue;
		seen.add(current);

		const source = await readFile(current, "utf8");
		for (const match of source.matchAll(SPECIFIER_RE)) {
			const spec = match[2];
			if (!spec.startsWith(".") && !spec.startsWith("node:")) {
				throw new Error(`Unexpected non-builtin dependency "${spec}" in ${toPosix(relative(repoRoot, current))}`);
			}
		}

		const targetFile = destFor(current);
		const transformed = source.replaceAll(RELATIVE_IMPORT_RE, (full, prefix, quote, spec) => {
			const resolved = resolve(dirname(current), spec);
			if (!resolved.endsWith(".mjs")) {
				throw new Error(`Expected .mjs module import "${spec}" in ${toPosix(relative(repoRoot, current))}`);
			}
			const resolvedDest = destFor(resolved);
			queue.push(resolved);
			const rewritten = toImportSpecifier(targetFile, resolvedDest);
			return rewritten === spec ? full : `${prefix}${quote}${rewritten}${quote}`;
		});

		outputs.set(targetFile, { current, content: transformed });
	}

	return outputs;
}

function verifyOutputs(outputs) {
	const knownFiles = new Set(outputs.keys());
	for (const [outFile, { content }] of outputs) {
		for (const match of content.matchAll(RELATIVE_IMPORT_RE)) {
			const resolved = resolve(dirname(outFile), match[3]);
			if (!isInside(resolved, distDir) || !knownFiles.has(resolved)) {
				throw new Error(`Broken output import "${match[3]}" in ${toPosix(relative(repoRoot, outFile))}`);
			}
		}
	}
}

const outputs = await collectAndTransform();
verifyOutputs(outputs);

await rm(distDir, { recursive: true, force: true });
for (const [outFile, { content }] of outputs) {
	await mkdir(dirname(outFile), { recursive: true });
	await writeFile(outFile, content, "utf8");
}
await chmod(join(distDir, "cli.mjs"), 0o755);

console.log(`Built ${outputs.size} modules into ${toPosix(relative(repoRoot, distDir))}/`);

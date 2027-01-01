import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dataDir } from "./config.mjs";

const MAX_READ_BYTES = 65_536;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "target"]);

function resolvePath(rawPath) {
	if (!rawPath || rawPath === "~") return os.homedir();
	if (rawPath.startsWith("~/")) return path.join(os.homedir(), rawPath.slice(2));
	return path.resolve(rawPath);
}

function sha256(buf) {
	return createHash("sha256").update(buf).digest("hex");
}

function detectBinary(buf) {
	const sample = buf.subarray(0, Math.min(buf.length, 8192));
	if (sample.includes(0)) return "unknown";
	return null;
}

function globToRegex(glob) {
	const escaped = glob
		.replace(/[.+^${}()|[\]\\]/g, "\\$&")
		.replace(/\*\*/g, "__GLOBSTAR__")
		.replace(/\*/g, "[^/]*")
		.replace(/\?/g, "[^/]")
		.replace(/__GLOBSTAR__/g, ".*");
	return new RegExp(`^${escaped}$`);
}

async function walkFiles(root, { includeHidden = false, includeIgnored = false, maxEntries = 2000 } = {}) {
	const out = [];
	async function visit(dir) {
		if (out.length >= maxEntries) return;
		let entries;
		try {
			entries = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= maxEntries) return;
			if (!includeHidden && entry.name.startsWith(".")) continue;
			if (!includeIgnored && entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				out.push({ path: full, type: "directory" });
				await visit(full);
			} else if (entry.isFile()) {
				out.push({ path: full, type: "file" });
			}
		}
	}
	await visit(root);
	return out;
}

export async function runFileOperation(command) {
	const target = resolvePath(command.path);
	const args = command.args || {};

	switch (command.operation) {
		case "list": {
			const entries = await readdir(target, { withFileTypes: true });
			const mapped = entries
				.filter((e) => e.isFile() || e.isDirectory())
				.map((e) => ({ name: e.name, type: e.isDirectory() ? "directory" : "file" }))
				.sort((a, b) => a.name.localeCompare(b.name));
			const truncated = mapped.length > 500;
			return { ok: true, result: { kind: "list", path: target, entries: mapped.slice(0, 500), truncated } };
		}

		case "read": {
			if (args.byteOffset !== undefined) return { ok: false, error: "operation_failed" };
			const buf = await readFile(target);
			const fileType = detectBinary(buf);
			if (fileType) return { ok: false, error: "binary_file", size: buf.length, fileType };
			const hash = sha256(buf);
			const text = buf.toString("utf8");
			const lines = text.split("\n");
			// A final LF terminates the preceding line. Keep all other blank lines.
			if (lines.at(-1) === "") lines.pop();
			const startLine = Math.max(1, args.offset || 1);
			const limit = Math.min(2000, Math.max(1, args.limit || 400));
			const selected = [];
			let bytes = 0;
			let endLine = startLine - 1;
			let truncated = false;
			for (let i = startLine - 1; i < Math.min(lines.length, startLine - 1 + limit); i++) {
				const line = lines[i].replace(/\r$/, "");
				const add = Buffer.byteLength(line, "utf8") + (selected.length ? 1 : 0);
				if (bytes + add > MAX_READ_BYTES) {
					truncated = true;
					break;
				}
				selected.push(line);
				bytes += add;
				endLine = i + 1;
			}
			if (endLine < lines.length) truncated = true;
			return {
				ok: true,
				result: {
					kind: "read",
					path: target,
					content: selected.join("\n"),
					truncated,
					startLine,
					endLine,
					totalLines: lines.length,
					hash,
				},
			};
		}

		case "search":
		case "index": {
			const limit = Math.min(500, Math.max(1, args.limit || 200));
			const entries = await walkFiles(target, {
				includeHidden: Boolean(args.includeHidden),
				includeIgnored: Boolean(args.includeIgnored),
				maxEntries: 4000,
			});
			const query = (args.query || "").toLowerCase();
			const globRe = args.glob ? globToRegex(args.glob) : null;
			const filtered = entries.filter((e) => {
				const rel = path.relative(target, e.path);
				if (query && !rel.toLowerCase().includes(query)) return false;
				if (globRe && !globRe.test(rel) && !globRe.test(path.basename(e.path))) return false;
				return true;
			});
			const truncated = filtered.length > limit;
			return {
				ok: true,
				result: {
					kind: command.operation,
					path: target,
					entries: filtered.slice(0, limit),
					truncated,
					...(truncated ? { stopReason: "results" } : {}),
				},
			};
		}

		case "grep": {
			// Never return matching text for a files-only request.
			if (args.output === "files") return { ok: false, error: "operation_failed" };
			const query = args.query || "";
			if (!query) return { ok: false, error: "invalid_pattern" };
			let re;
			try {
				const src = args.literal ? query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : query;
				re = new RegExp(src, args.caseSensitive ? "" : "i");
			} catch {
				return { ok: false, error: "invalid_pattern" };
			}
			const limit = Math.min(200, Math.max(1, args.limit || 100));
			const globRe = args.glob ? globToRegex(args.glob) : null;
			const info = await stat(target);
			const files = info.isFile()
				? [{ path: target, type: "file" }]
				: (await walkFiles(target, { includeHidden: Boolean(args.includeHidden) })).filter((e) => e.type === "file");
			const matches = [];
			let truncated = false;
			for (const f of files) {
				const rel = info.isFile() ? path.basename(f.path) : path.relative(target, f.path);
				if (globRe && !globRe.test(rel) && !globRe.test(path.basename(f.path))) continue;
				let buf;
				try {
					buf = await readFile(f.path);
				} catch {
					continue;
				}
				if (detectBinary(buf)) continue;
				const lines = buf.toString("utf8").split("\n");
				for (let i = 0; i < lines.length; i++) {
					if (!re.test(lines[i])) continue;
					if (matches.length >= limit) {
						truncated = true;
						break;
					}
					matches.push({ path: f.path, line: i + 1, text: lines[i].slice(0, 500) });
				}
				if (truncated) break;
			}
			return {
				ok: true,
				result: {
					kind: "grep",
					path: target,
					matches,
					truncated,
				},
			};
		}

		case "create": {
			await mkdir(path.dirname(target), { recursive: true });
			const buf = Buffer.from(args.content ?? "", "utf8");
			try {
				await writeFile(target, buf, { flag: "wx" });
			} catch (error) {
				if (error.code === "EEXIST" || error.code === "EISDIR") return { ok: false, error: "already_exists" };
				throw error;
			}
			return { ok: true, result: { kind: "create", path: target, hash: sha256(buf) } };
		}

		case "edit": {
			const buf = await readFile(target);
			const currentHash = sha256(buf);
			if (args.expectedHash && args.expectedHash !== currentHash) return { ok: false, error: "conflict" };
			let nextText;
			let replacements;
			if (args.oldString !== undefined) {
				const text = buf.toString("utf8");
				const parts = text.split(args.oldString);
				if (parts.length === 1) return { ok: false, error: "no_match" };
				if (!args.replaceAll && parts.length > 2) return { ok: false, error: "multiple_matches" };
				replacements = parts.length - 1;
				nextText = parts.join(args.newString ?? "");
			} else {
				nextText = args.content ?? "";
			}
			const nextBuf = Buffer.from(nextText, "utf8");
			await writeFile(target, nextBuf);
			return {
				ok: true,
				result: { kind: "edit", path: target, hash: sha256(nextBuf), ...(replacements ? { replacements } : {}) },
			};
		}

		case "delete": {
			const buf = await readFile(target);
			if (args.expectedHash && args.expectedHash !== sha256(buf)) return { ok: false, error: "conflict" };
			const recoveryId = randomBytes(8).toString("hex");
			const trashRoot = path.join(dataDir(), "trash", recoveryId);
			await mkdir(trashRoot, { recursive: true });
			await writeFile(path.join(trashRoot, "meta.json"), JSON.stringify({ path: target }));
			await rename(target, path.join(trashRoot, "payload"));
			return { ok: true, result: { kind: "delete", path: target, recoveryId } };
		}

		case "restore": {
			const recoveryId = args.recoveryId;
			if (!recoveryId || !/^[a-f0-9]+$/.test(recoveryId)) return { ok: false, error: "not_found" };
			const trashRoot = path.join(dataDir(), "trash", recoveryId);
			const meta = JSON.parse(await readFile(path.join(trashRoot, "meta.json"), "utf8"));
			await mkdir(path.dirname(meta.path), { recursive: true });
			await rename(path.join(trashRoot, "payload"), meta.path);
			const buf = await readFile(meta.path);
			return { ok: true, result: { kind: "restore", path: meta.path, hash: sha256(buf) } };
		}

		default:
			return { ok: false, error: "operation_failed" };
	}
}

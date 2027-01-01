import { createHash, randomBytes } from "node:crypto";
import { lstatSync, renameSync } from "node:fs";
import { link, lstat, mkdir, opendir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { parentPort, Worker, workerData } from "node:worker_threads";
import { dataDir } from "./config.mjs";
import { editFile } from "./file-edit.mjs";
import { readRegular, sameFile } from "./regular-file.mjs";

const MAX_READ_BYTES = 65_536;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "target"]);

function resolvePath(rawPath) {
	if (!rawPath || rawPath === "~") return os.homedir();
	if (rawPath.startsWith("~/")) return path.join(os.homedir(), rawPath.slice(2));
	// Receipts must echo the exact absolute command path, including trailing separators.
	return path.isAbsolute(rawPath) ? rawPath : path.resolve(rawPath);
}

function sha256(buf) {
	return createHash("sha256").update(buf).digest("hex");
}

// V3 has line pagination but no byte-range resume. Bound input as for native edits.
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_SCAN_BYTES = 256 * 1024 * 1024;
const MAX_RESULT_BYTES = 128 * 1024;
const cancelled = { ok: false, error: "cancelled" };
const unsupported = { ok: false, error: "unsupported_file" };

function detectBinary(buf) {
	const head = buf.toString("latin1", 0, 16);
	if (head.startsWith("SQLite format 3\0")) return "sqlite";
	if (head.startsWith("%PDF-")) return "pdf";
	if (head.startsWith("PK\x03\x04")) return "zip";
	if (head.startsWith("\x1f\x8b")) return "gzip";
	if (head.startsWith("\x89PNG\r\n\x1a\n")) return "png";
	if (head.startsWith("\xff\xd8\xff")) return "jpeg";
	if (/^GIF8[79]a/.test(head)) return "gif";
	return buf.includes(0) ? "unknown" : null;
}

async function readPage(requestedPath, args, signal) {
	if (args.byteOffset !== undefined) return { ok: false, error: "operation_failed" };
	const target = resolvePath(requestedPath);
	// The daemon only accepts this alias for an imported file. Neither directory may redirect it.
	if (requestedPath.startsWith("~/Yonder/")) {
		const folder = path.dirname(target);
		if (!(await lstat(path.dirname(folder))).isDirectory() || !(await lstat(folder)).isDirectory()) return unsupported;
	}
	const file = await readRegular(target, MAX_FILE_BYTES, signal);
	if (!file.ok) return file;
	const buf = file.bytes;
	const fileType = detectBinary(buf);
	if (fileType) return { ok: false, error: "binary_file", size: buf.length, fileType };
	const startLine = Math.max(1, args.offset || 1);
	const limit = Math.min(2000, Math.max(1, args.limit || 400));
	const selected = [];
	let bytes = 0;
	let totalLines = 0;
	let full = false;
	// Count on the raw snapshot without allocating an array for every line in the file.
	for (let from = 0, end = 0; from < buf.length; end++) {
		if (end && end % 1_048_576 === 0) {
			await setImmediate();
			if (signal?.aborted) return cancelled;
		}
		if (end < buf.length && buf[end] !== 10) continue;
		if (++totalLines >= startLine && !full && selected.length < limit) {
			const to = end > from && buf[end - 1] === 13 ? end - 1 : end;
			const line = to - from > MAX_READ_BYTES ? undefined : buf.toString("utf8", from, to);
			const add = line === undefined ? Infinity : Buffer.byteLength(line) + Number(selected.length > 0);
			if (bytes + add > MAX_READ_BYTES) {
				if (!selected.length) return { ok: false, error: "line_too_long" };
				full = true;
			} else {
				selected.push(line);
				bytes += add;
			}
		}
		from = end + 1;
	}
	const endLine = startLine + selected.length - 1;
	return {
		ok: true,
		result: {
			kind: "read",
			path: requestedPath,
			content: selected.join("\n"),
			truncated: endLine < totalLines,
			startLine,
			endLine,
			totalLines,
			hash: sha256(buf),
		},
	};
}

async function walkFiles(root, args, limit, signal) {
	const entries = [];
	const dirs = [root];
	let visited = 0;
	for (const dir of dirs) {
		try {
			// A trailing slash would otherwise make lstat follow a directory symlink.
			if (!(await lstat(path.resolve(dir))).isDirectory()) {
				if (dir === root) return unsupported;
				continue;
			}
			for await (const entry of await opendir(dir)) {
				if (signal?.aborted) return cancelled;
				if (++visited > limit) return { ok: true, entries, stopReason: "budget" };
				if (!entry.isFile() && !entry.isDirectory()) continue;
				if (!args.includeHidden && entry.name.startsWith(".")) continue;
				if (!args.includeIgnored && entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
				const full = path.join(dir, entry.name);
				entries.push({ path: full, type: entry.isDirectory() ? "directory" : "file" });
				if (entry.isDirectory()) dirs.push(full);
			}
		} catch (error) {
			if (dir === root) throw error;
		}
	}
	return { ok: true, entries };
}

function matchesGlob(root, file, glob) {
	return !glob || path.matchesGlob(path.relative(root, file), glob) || path.matchesGlob(path.basename(file), glob);
}

async function grep(target, args) {
	const query = args.query;
	if (!query || [...query].length > 500 || query.includes("\0")) return { ok: false, error: "invalid_pattern" };
	let re;
	try {
		const src = args.literal ? query.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&") : query;
		re = new RegExp(src, args.caseSensitive ? "" : "i");
	} catch {
		return { ok: false, error: "invalid_pattern" };
	}
	const limit = Math.min(200, Math.max(1, args.limit || 100));
	const single = (await lstat(target)).isFile();
	const scan = single ? { ok: true, entries: [{ path: target, type: "file" }] } : await walkFiles(target, args, 2000);
	if (!scan.ok) return scan;
	const matches = [];
	let remaining = MAX_SCAN_BYTES;
	let payload = 0;
	let stopReason = scan.stopReason;
	files: for (const entry of scan.entries) {
		if (entry.type !== "file" || !matchesGlob(target, entry.path, args.glob)) continue;
		const file = await readRegular(entry.path, Math.min(MAX_FILE_BYTES, remaining));
		if (!file.ok) {
			if (single) return file;
			stopReason = "budget";
			continue;
		}
		const buf = file.bytes;
		remaining -= buf.length;
		if (detectBinary(buf)) continue;
		let line = 0;
		for (let from = 0; from < buf.length; ) {
			const lf = buf.indexOf(10, from);
			const end = lf === -1 ? buf.length : lf;
			const text = buf.toString("utf8", from, end);
			from = end + 1;
			line++;
			if (!re.test(text)) continue;
			if (matches.length === limit) {
				stopReason = "results";
				break files;
			}
			// Only the first 600 UTF-16 units can contribute to the 300-character receipt.
			const hit = { path: entry.path, line, text: [...text.slice(0, 600)].slice(0, 300).join("") };
			payload += Buffer.byteLength(JSON.stringify(hit)) + 1;
			if (payload > MAX_RESULT_BYTES) {
				stopReason = "budget";
				break files;
			}
			matches.push(hit);
		}
	}
	return {
		ok: true,
		result: {
			kind: "grep",
			path: target,
			matches,
			truncated: !!stopReason,
			...(stopReason ? { stopReason } : {}),
		},
	};
}

// A user pattern can keep RegExp.test busy even after the command is cancelled.
// Run a whole search in one disposable worker so the daemon can keep heartbeating.
if (workerData?.headlessGrep) parentPort.postMessage(await grep(workerData.target, workerData.args));

async function runGrep(target, args, expiresAt, signal) {
	if (args.output === "files") return { ok: false, error: "operation_failed" };
	const remaining = expiresAt ? Date.parse(expiresAt) - Date.now() : 15_000;
	if (!(remaining > 0)) return cancelled;
	const worker = new Worker(new URL(import.meta.url), {
		workerData: { headlessGrep: true, target, args },
		execArgv: [],
		env: {},
	});
	const controller = AbortSignal.timeout(Math.min(15_000, remaining));
	const stop = () => worker.terminate();
	controller.addEventListener("abort", stop);
	signal?.addEventListener("abort", stop);
	try {
		return await new Promise((resolve, reject) => {
			worker.once("message", resolve);
			worker.once("error", reject);
			worker.once("exit", () => resolve(signal?.aborted ? cancelled : { ok: false, error: "timeout" }));
		});
	} finally {
		controller.removeEventListener("abort", stop);
		signal?.removeEventListener("abort", stop);
	}
}

export async function runFileOperation(command, signal) {
	const args = command.args || {};
	if (signal?.aborted) return cancelled;
	if (command.operation === "read") return readPage(command.path, args, signal);
	const target = resolvePath(command.path);

	switch (command.operation) {
		case "list": {
			if (!(await lstat(path.resolve(target))).isDirectory()) return unsupported;
			const entries = [];
			let truncated = false;
			for await (const entry of await opendir(target)) {
				if (signal?.aborted) return cancelled;
				if (!entry.isFile() && !entry.isDirectory()) continue;
				if (entry.name.length > 255 || entry.name.includes("\\")) {
					truncated = true;
					continue;
				}
				if (entries.length === 200) {
					truncated = true;
					break;
				}
				entries.push({ name: entry.name, type: entry.isDirectory() ? "directory" : "file" });
			}
			entries.sort((a, b) => a.name.localeCompare(b.name));
			return { ok: true, result: { kind: "list", path: target, entries, truncated } };
		}
		case "search":
		case "index": {
			const limit = Math.min(200, Math.max(1, args.limit || 200));
			const scan = await walkFiles(target, args, 4000, signal);
			if (!scan.ok) return scan;
			const query = (args.query || "").toLowerCase();
			const entries = [];
			let stopReason = scan.stopReason;
			let payload = 0;
			for (const entry of scan.entries) {
				if (query && !path.basename(entry.path).toLowerCase().includes(query)) continue;
				if (!matchesGlob(target, entry.path, args.glob)) continue;
				payload += Buffer.byteLength(JSON.stringify(entry)) + 1;
				if (entries.length === limit || payload > MAX_RESULT_BYTES) {
					stopReason = entries.length === limit ? "results" : "budget";
					break;
				}
				entries.push(entry);
			}
			return {
				ok: true,
				result: {
					kind: command.operation,
					path: target,
					entries,
					truncated: !!stopReason,
					...(stopReason ? { stopReason } : {}),
				},
			};
		}
		case "grep":
			return runGrep(target, args, command.expiresAt, signal);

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

		case "edit":
			return editFile(target, args, command.expiresAt);

		case "delete": {
			const file = await readRegular(target, MAX_FILE_BYTES, signal);
			if (!file.ok) return file;
			if (args.expectedHash !== sha256(file.bytes)) return { ok: false, error: "conflict" };
			const recoveryId = randomBytes(8).toString("hex");
			const trashRoot = path.join(dataDir(), "trash", recoveryId);
			await mkdir(trashRoot, { recursive: true });
			await writeFile(path.join(trashRoot, "meta.json"), JSON.stringify({ path: target }));
			if (signal?.aborted || Date.parse(command.expiresAt) <= Date.now()) return cancelled;
			// No event-loop turn between checking the version and moving it to trash.
			if (!sameFile(file.stat, lstatSync(target))) return { ok: false, error: "conflict" };
			renameSync(target, path.join(trashRoot, "payload"));
			return { ok: true, result: { kind: "delete", path: target, recoveryId } };
		}

		case "restore": {
			const recoveryId = args.recoveryId;
			if (!recoveryId || !/^[a-f0-9]+$/.test(recoveryId)) return { ok: false, error: "not_found" };
			const trashRoot = path.join(dataDir(), "trash", recoveryId);
			const metadata = await readRegular(path.join(trashRoot, "meta.json"), MAX_READ_BYTES, signal);
			if (!metadata.ok) return metadata;
			const { path: destination } = JSON.parse(metadata.bytes.toString("utf8"));
			const payload = path.join(trashRoot, "payload");
			const file = await readRegular(payload, MAX_FILE_BYTES, signal);
			if (!file.ok) return file;
			await mkdir(path.dirname(destination), { recursive: true });
			if (signal?.aborted || Date.parse(command.expiresAt) <= Date.now()) return cancelled;
			// link is exclusive: an occupied destination leaves the original recoverable.
			try {
				await link(payload, destination);
			} catch (error) {
				if (error.code === "EEXIST") return { ok: false, error: "already_exists" };
				throw error;
			}
			await unlink(payload);
			return { ok: true, result: { kind: "restore", path: destination, hash: sha256(file.bytes) } };
		}

		default:
			return { ok: false, error: "operation_failed" };
	}
}

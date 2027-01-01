import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

export function sameFile(a, b) {
	return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

// Keep the snapshot bounded even if the file grows. Opening a FIFO must not block the daemon.
export async function readRegular(path, maxBytes, signal) {
	const changed = { ok: false, error: "conflict" };
	try {
		signal?.throwIfAborted();
		const info = await lstat(path);
		if (!info.isFile()) return { ok: false, error: "unsupported_file" };
		if (info.size > maxBytes) return { ok: false, error: "too_large" };
		const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const stat = await file.stat();
			if (!stat.isFile() || !sameFile(info, stat)) return changed;
			const bytes = Buffer.alloc(stat.size);
			for (let offset = 0; offset < bytes.length; ) {
				signal?.throwIfAborted();
				const { bytesRead } = await file.read(bytes, offset, Math.min(512 * 1024, bytes.length - offset));
				if (!bytesRead) return changed;
				offset += bytesRead;
			}
			if (
				(await file.read(Buffer.alloc(1))).bytesRead ||
				!sameFile(stat, await file.stat()) ||
				!sameFile(stat, await lstat(path))
			)
				return changed;
			signal?.throwIfAborted();
			return { ok: true, bytes, stat };
		} finally {
			await file.close();
		}
	} catch (error) {
		if (signal?.aborted) return { ok: false, error: "cancelled" };
		if (error.code === "ENOENT") return { ok: false, error: "not_found" };
		if (error.code === "EACCES" || error.code === "EPERM") return { ok: false, error: "permission_denied" };
		if (error.code === "ELOOP") return { ok: false, error: "unsupported_file" };
		return { ok: false, error: "read_failed" };
	}
}

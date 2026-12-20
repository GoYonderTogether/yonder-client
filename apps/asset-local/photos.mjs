// An already installed PhotoKit companion owns the user's OS grant. Do not
// request a new permission, inspect a Photos database or fetch any resources.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const app = join(homedir(), "Applications", "TimelinePhotos.app");
const folder = join(homedir(), "Library/Caches/dev.yonder.timelinelab.photos");

async function invoke(args, signal) {
	const id = randomUUID().toUpperCase();
	const path = join(folder, id);
	await mkdir(path, { mode: 0o700 });
	try {
		await run("/usr/bin/open", ["-g", "-n", "-W", app, "--args", "--request", id, ...args], { signal, timeout: 90000 });
		const output = JSON.parse(await readFile(join(path, "response"), "utf8"));
		if (!output.ok) throw new Error("PhotoKit unavailable");
		return output;
	} finally {
		await rm(path, { force: true, recursive: true });
	}
}
const day = (t) => new Date(t).toISOString().slice(0, 10);

export async function photos({ emit, onProgress, signal }) {
	if (process.platform !== "darwin" || !(await lstat(app).catch(() => null))?.isDirectory())
		return { status: "unavailable", note: "需要已安装并授权的 Mac 照片连接器" };
	await run("/usr/bin/codesign", ["--verify", "--strict", '-R=identifier "dev.yonder.timelinelab.photos"', app], {
		signal,
	});
	await mkdir(folder, { recursive: true, mode: 0o700 });
	const root = await lstat(folder);
	if (!root.isDirectory() || root.uid !== process.getuid() || root.mode & 0o077)
		throw new Error("Invalid PhotoKit directory");
	const { authorization } = await invoke(["status"], signal);
	if (!["authorized", "limited"].includes(authorization))
		return { status: "denied", note: "请在系统设置中授权照片连接器" };
	const query = (a, b, limit) => invoke(["inventory", day(a), day(b), String(limit)], signal);
	const first = Date.parse("0001-01-01T00:00:00Z");
	const end = Date.parse("9999-12-31T00:00:00Z");
	const { count } = await query(first, end, 0);
	let seen = 0,
		partial = authorization === "limited";

	let before = end;
	while (seen < count && before > first) {
		signal?.throwIfAborted();
		const { items = [], count: n, authorization: scope } = await query(first, before, 1000);
		if (scope !== authorization) throw new Error("PhotoKit permission changed");
		if (!items.length) {
			partial = true;
			break;
		}
		// Newest first. Include the boundary day on the next page to avoid
		// silently skipping assets with the same day or timestamp.
		const boundary = n > items.length ? items.at(-1).date.slice(0, 10) : null;
		const saturated = boundary && items[0].date.startsWith(boundary);
		if (saturated) partial = true;
		for (const item of items) {
			if (boundary && !saturated && item.date.startsWith(boundary)) continue;
			const kind = item.type === "video" ? "视频" : item.mediaSubtypes & 4 ? "截图" : "照片";
			const date = new Date(item.date);
			if (!Number.isFinite(+date)) {
				partial = true;
				continue;
			}
			emit(item.id, kind, date, 0, `${kind} · ${item.width}×${item.height}${item.favorite ? " · 已收藏" : ""}`);
			seen++;
		}
		onProgress(`系统相册 · 已整理 ${seen} / ${count}`);
		if (!boundary) break;
		const next = Date.parse(`${boundary}T00:00:00Z`) + (saturated ? 0 : 86400000);
		if (!(next < before)) {
			partial = true;
			break;
		}
		before = next;
	}
	return {
		status: partial || seen !== count ? "partial" : "ready",
		note: `系统图库可见且有日期的非隐藏项目 ${seen}/${count} · 不下载原件，不计图库容量${authorization === "limited" ? " · 仅部分授权" : ""}`,
	};
}

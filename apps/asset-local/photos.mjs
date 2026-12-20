// An already installed PhotoKit companion owns the user's OS grant. Do not
// request a new permission, inspect a Photos database or fetch any original or cloud resources.
import { execFile } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// Area tokens only relate rows inside this local inventory. A process restart
// rotates the secret; do not retain the key or return the grid coordinates.
const areaKey = randomBytes(32);
function coarseArea(coordinate) {
	if (!Array.isArray(coordinate)) return;
	const [lat, lon, accuracy] = coordinate;
	if (
		![lat, lon, accuracy].every(Number.isFinite) ||
		Math.abs(lat) > 90 ||
		Math.abs(lon) > 180 ||
		accuracy < 0 ||
		accuracy > 4000
	)
		return;
	// 28 strips/degree (~4 km). Use the center of the strip for its longitude
	// scale, so every point in that strip uses identical cell boundaries.
	const band = Math.min(180 * 28 - 1, Math.floor((lat + 90) * 28));
	const middle = (((band + 0.5) / 28 - 90) * Math.PI) / 180;
	const cells = Math.max(1, Math.round(360 * 28 * Math.cos(middle)));
	const cell = Math.floor(((lon + 180) / 360) * cells) % cells;
	return createHmac("sha256", areaKey).update(`${band}:${cell}`).digest("hex").slice(0, 16);
}
export function photoMetadata(date, item) {
	const photo = { minute: date.getHours() * 60 + date.getMinutes() };
	if (typeof item.favorite === "boolean") photo.favorite = item.favorite;
	const area = coarseArea(item.coordinate);
	if (area) photo.area = area;
	return photo;
}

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

async function permission(signal) {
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
	return { authorization };
}

export async function photos({ emit, onProgress, signal }) {
	const grant = await permission(signal);
	if (!grant.authorization) return grant;
	const { authorization } = grant;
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
			emit(
				item.id,
				kind,
				date,
				0,
				`${kind} · ${item.width}×${item.height}${item.favorite ? " · 已收藏" : ""}`,
				undefined,
				photoMetadata(date, item),
			);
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

// PhotoKit's thumbnail response has no screenshot flag. Query the same day
// without thumbnails first, then request only the required prefix and intersect
// by asset identity again. The companion never downloads missing resources.
export async function selectPreviews(date, ids, readPage) {
	if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < "0001-01-01" || date >= "9999-12-31")
		return [];
	const start = Date.parse(`${date}T00:00:00Z`);
	if (!Number.isFinite(start) || day(start) !== date) return [];
	if (!Array.isArray(ids) || ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length) return [];
	if (!Array.from(ids).every((id) => typeof id === "string" && /^[0-9a-f]{64}$/.test(id))) return [];
	const end = day(start + 86400000);
	const inventory = await readPage("inventory", date, end, 200);
	const approved = new Map();
	let limit = 0;
	for (const [i, item] of inventory.slice(0, 200).entries()) {
		if (
			typeof item.id !== "string" ||
			!item.id ||
			item.type !== "image" ||
			!Number.isInteger(item.mediaSubtypes) ||
			item.mediaSubtypes & 4 ||
			!item.date?.startsWith(`${date}T`)
		)
			continue;
		const id = createHash("sha256").update(`photos:${item.id}`).digest("hex");
		if (ids.includes(id)) {
			approved.set(item.id, id);
			limit = i + 1;
		}
	}
	if (!limit) return [];
	const images = await readPage("thumbs", date, end, limit);
	const result = new Map();
	for (const { id: raw, type, date: iso, jpeg } of images) {
		const id = approved.get(raw);
		if (
			!id ||
			type !== "image" ||
			!iso?.startsWith(`${date}T`) ||
			typeof jpeg !== "string" ||
			jpeg.length > 262144 ||
			!jpeg.startsWith("/9j/")
		)
			continue;
		const decoded = Buffer.from(jpeg, "base64");
		if (decoded.length < 4 || decoded.at(-2) !== 255 || decoded.at(-1) !== 217 || decoded.toString("base64") !== jpeg)
			continue;
		result.set(id, { id, jpeg });
	}
	return ids.map((id) => result.get(id)).filter(Boolean);
}
export async function photoPreviews(date, ids, signal) {
	try {
		let grant;
		return await selectPreviews(date, ids, async (op, from, to, limit) => {
			signal?.throwIfAborted();
			grant ??= await permission(signal);
			if (!grant.authorization) return [];
			const page = await invoke([op, from, to, String(limit)], signal);
			if (page.authorization !== grant.authorization) return [];
			return page.items ?? [];
		});
	} catch {
		return [];
	}
}

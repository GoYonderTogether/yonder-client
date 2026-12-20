import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { clean, documents, notes, recordings, resolveDocumentRoot } from "./catalog.mjs";
import { photos } from "./photos.mjs";
import { ai } from "./turns.mjs";

export const sources = [
	{ id: "photos", label: "系统相册" },
	{ id: "documents", label: "工作文件" },
	{ id: "notes", label: "Notes 笔记" },
	{ id: "ai", label: "AI 对话" },
	{ id: "recordings", label: "录音" },
	{ id: "wechat", label: "微信 · 本人文字" },
	{ id: "qq", label: "QQ · 本人文字" },
];
const limit = 2000000;
async function wechat({ emit, signal }) {
	const proc = spawn(join(homedir(), ".local/bin/wechat-context"), ["owner-text", "--limit", String(limit)], {
		signal,
		stdio: ["ignore", "pipe", "ignore"],
		timeout: 120000,
	});
	const done = new Promise((resolve) => {
		proc.once("error", () => resolve(false));
		proc.once("close", (code) => resolve(code === 0));
	});
	let n = 0;
	try {
		for await (const line of createInterface({ input: proc.stdout, crlfDelay: Infinity })) {
			const row = JSON.parse(line);
			if (!Number.isFinite(row.timestamp) || !row.id) throw new Error("invalid timestamp");
			const text = clean(row.text);
			emit(String(row.id), "微信", new Date(row.timestamp * 1000), 0, "微信 · 本人发送", text);
			n++;
		}
		if (!(await done)) return { status: n ? "partial" : "unavailable", note: "本机微信归档未提供本人文本查询或未完成" };
		return {
			status: n >= limit ? "partial" : "ready",
			note: `仅本机已归档的本人纯文字，过滤敏感摘录，不含他人消息${n >= limit ? " · 已达到上限" : ""}`,
		};
	} finally {
		if (proc.exitCode === null) proc.kill();
	}
}
const handlers = {
	photos,
	documents,
	notes,
	recordings,
	ai,
	wechat,
	qq: async () => ({ status: "unavailable", note: "没有可用的本人消息只读归档接口，未读取 QQ" }),
};
export async function applications() {
	const dirs = ["/Applications", join(homedir(), "Applications"), "/System/Applications"];
	const names = new Set();
	for (const dir of dirs) {
		const list = await readdir(dir).catch(() => []);
		for (const name of list) if (name.endsWith(".app")) names.add(name.slice(0, -4));
	}
	return names;
}
export async function scan(ids, { onProgress = () => {}, onSource = () => {}, onItem, signal, documentRoot } = {}) {
	if (!Array.isArray(ids) || ids.some((id) => !sources.some((x) => x.id === id))) throw new Error("未知来源");
	const selected = sources.filter((s) => ids.includes(s.id));
	signal?.throwIfAborted();
	const scoped = documentRoot !== undefined;
	let scopedRoot;
	if (scoped) {
		if (selected.length !== 1 || selected[0].id !== "documents") throw new Error("指定目录仅限工作文件来源");
		scopedRoot = await resolveDocumentRoot(documentRoot);
		signal?.throwIfAborted();
	} else if (selected.length) {
		const apps = await applications();
		onProgress(`本机检测到 ${apps.size} 个应用，仅检查已选来源`);
	}
	const seen = new Set();
	for (const { id, label } of selected) {
		signal?.throwIfAborted();
		onProgress(`正在整理${label}`);
		let skipped = 0;
		function emit(key, kind, dt, bytes, title, text, photo) {
			signal?.throwIfAborted();
			if (!Number.isFinite(dt?.getTime()) || dt.getFullYear() < 1 || dt.getFullYear() > 9999) {
				skipped++;
				return;
			}
			const hash = createHash("sha256").update(`${id}:${key}`).digest("hex");
			if (seen.has(hash)) return;
			seen.add(hash);
			// Retain a local lookup hint even when the projected date is day-only.
			const localTime = dt.toTimeString().slice(0, 8);
			const display = id === "photos" || id === "wechat" || id === "ai" ? `${title} · ${localTime}` : title;
			onItem({
				id: hash,
				source: id,
				kind,
				title: display,
				date: dt.toISOString(),
				bytes,
				...(text ? { text } : {}),
				...(id === "photos" && photo ? { photo } : {}),
			});
		}
		let result;
		try {
			result = await handlers[id]({
				emit,
				onProgress,
				signal,
				...(scoped ? { documentRoot: scopedRoot.path } : {}),
			});
		} catch {
			result = { status: "error", note: "该来源未能完成，请检查授权及连接器状态" };
		}
		signal?.throwIfAborted();
		if (skipped && result.status === "ready") result.status = "partial";
		if (skipped) result.note += ` · 缺失有效日期 ${skipped} 条`;
		onSource({ id, ...result });
	}
}

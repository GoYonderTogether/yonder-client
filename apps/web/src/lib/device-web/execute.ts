import type { DeviceWebReadInput, DeviceWebReadResult } from "@yonder/protocol";
import { clean, type Get, type Page, type Read, safeSource, search } from "./pages.ts";
import { visit } from "./sources.ts";

type FileInfo = { id: string } & NonNullable<Extract<DeviceWebReadResult, { ok: true }>["file"]>;
export type DownloadCache = Map<string, { expires: number; file: FileInfo }>;
type Context = { downloads?: DownloadCache; owner: string; requestId: string; transform: boolean; signal: AbortSignal };
const failures = new Set([
	"invalid_input",
	"search_empty",
	"search_unavailable",
	"page_unreadable",
	"media_unavailable",
	"no_public_comments",
	"unsupported",
	"network_error",
	"address_forbidden",
	"cancelled",
	"timeout",
	"too_large",
	"conversion_failed",
	"file_unavailable",
	"busy",
]);
export async function webNative<T>(cmd: string, args: Record<string, unknown>) {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`plugin:yonder-web-media|${cmd}`, args);
}
function excerpt(raw: string) {
	const text = clean(raw);
	const content = text.slice(0, 10000);
	return { content, truncated: text.length > content.length };
}
function validate(req: Read) {
	const { url, action, imageIndex, subtitleLanguage, commentPage, startSeconds: start, endSeconds: end } = req;
	if (
		typeof url !== "string" ||
		url.length > 8192 ||
		!["read", "comments", "image", "video", "audio", "clip", "frame", "subtitles"].includes(action)
	)
		throw Error("invalid_input");
	if (
		(req.save !== undefined && (!["subtitles", "frame", "image"].includes(action) || typeof req.save !== "boolean")) ||
		[start, end].some((n) => n !== undefined && (!Number.isFinite(n) || n < 0 || n > 86400)) ||
		(end !== undefined && end <= (start ?? 0)) ||
		(action === "clip" && (end === undefined || end - (start ?? 0) > 600)) ||
		(imageIndex !== undefined && (!Number.isSafeInteger(imageIndex) || imageIndex < 1)) ||
		(commentPage !== undefined && (!Number.isSafeInteger(commentPage) || commentPage < 1 || commentPage > 100)) ||
		(subtitleLanguage !== undefined &&
			(typeof subtitleLanguage !== "string" || !/^[a-zA-Z0-9_-]{1,32}$/.test(subtitleLanguage)))
	)
		throw Error("invalid_input");
	const link = safeSource(url.replace(/^http:/i, "https:"));
	if (!link) throw Error("address_forbidden");
	return link;
}
function direct(url: string): Page | undefined {
	const target = new URL(url);
	const ext = target.pathname.split(".").at(-1)?.toLowerCase() ?? "";
	const page: Page = { title: target.hostname, text: "", captions: [], images: [] };
	if (["mp4", "mov", "m4v", "webm"].includes(ext)) page.video = url;
	else if (["m4a", "mp3", "wav", "ogg", "aac", "flac"].includes(ext)) page.audio = url;
	else if (["jpg", "png", "jpeg", "webp", "heic"].includes(ext)) page.images = [url];
	else if (["srt", "vtt"].includes(ext)) page.captions = [{ url, preferred: true, lang: "" }];
	else return;
	return page;
}
export async function executeWeb(input: DeviceWebReadInput, ctx: Context): Promise<DeviceWebReadResult> {
	const { owner, requestId, signal, transform } = ctx;
	const invoke = <T>(command: string, params: Record<string, unknown>) => {
		signal.throwIfAborted();
		return webNative<T>(command, { owner, requestId, ...params });
	};
	const get: Get = (url) =>
		invoke("fetch_public", {
			url,
			kind: "text",
			...(new URL(url).hostname.endsWith(".bilibili.com") && { referer: "https://www.bilibili.com/" }),
		});
	try {
		if (!input || typeof input !== "object") throw Error("invalid_input");
		if (input.action === "search") return await search(input, get);
		const url = validate(input);
		const { action, startSeconds, endSeconds, subtitleLanguage } = input;
		const page = direct(url) ?? (await visit({ ...input, url }, get));
		const site = new URL(url).hostname;
		const base = { ok: true as const, title: clean(page.title).slice(0, 180), site };
		if (action === "comments") {
			if (!page.text.trim() || !page.comments) throw Error("no_public_comments");
			return {
				...base,
				...excerpt(page.text),
				commentPage: input.commentPage ?? 1,
				...(page.next && { nextCommentPage: page.next }),
			};
		}
		const actions: string[] = [];
		if (page.comments) actions.push("comments");
		if (page.images.length) actions.push("image");
		if (page.video) actions.push("video", ...(transform ? ["clip", "frame"] : []));
		if (page.audio || (page.video && transform)) actions.push("audio");
		if (page.captions.length) actions.push("subtitles");
		if (action === "read") {
			if (!page.text.trim() && !actions.length) throw Error("page_unreadable");
			return {
				...base,
				...excerpt(page.text),
				availableActions: actions,
				imageCount: page.images.length,
				hasSubtitles: !!page.captions.length,
				subtitleLanguages: page.captions
					.map((t) => t.lang)
					.filter((lang) => /^[a-z0-9_-]{1,32}$/i.test(lang))
					.slice(0, 32),
				...(page.duration !== undefined && { durationSeconds: page.duration }),
			};
		}
		const caption = subtitleLanguage
			? page.captions.find((c) => c.lang.toLowerCase() === subtitleLanguage.toLowerCase())
			: (page.captions.find((c) => c.preferred) ?? page.captions[0]);
		const source =
			action === "image"
				? page.images[(input.imageIndex ?? 1) - 1]
				: action === "subtitles"
					? caption?.url
					: action === "audio"
						? (page.audio ?? page.video)
						: page.video;
		if (!source || !actions.includes(action)) throw Error("media_unavailable");
		const key = JSON.stringify([
			url,
			action === "image"
				? (input.imageIndex ?? 1)
				: action === "subtitles"
					? (caption?.lang ?? "default")
					: action === "audio" && page.audio
						? "audio"
						: "video",
		]);
		const downloads = ctx.downloads;
		if (downloads) for (const [id, cached] of downloads) if (cached.expires < Date.now()) downloads.delete(id);
		const hit = downloads?.get(key);
		const raw =
			hit?.file ??
			(await invoke<FileInfo>("fetch_public", {
				url: source,
				kind: "file",
				...(new URL(source).hostname.includes(".bilivideo.") && { referer: "https://www.bilibili.com/" }),
			}));
		if (downloads && !hit && !signal.aborted) {
			if (downloads.size >= 12) downloads.delete(downloads.keys().next().value ?? "");
			downloads.set(key, { expires: Date.now() + 120000, file: raw });
		}
		const file = await invoke<FileInfo & { text?: string; ocr?: "recognized" | "empty" | "unavailable" }>(
			"process_media",
			{
				id: raw.id,
				action,
				startSeconds,
				endSeconds,
			},
		);
		if (action === "subtitles") {
			if (!file.text?.trim()) throw Error("media_unavailable");
			if (!input.save) return { ...base, ...excerpt(file.text) };
		}
		let evidence = file.text ?? "";
		if (action === "image" || action === "frame") {
			evidence =
				file.ocr === "recognized" && file.text?.trim()
					? `本机识别文字：\n${file.text}`
					: file.ocr === "empty"
						? "本机文字识别未检测到文字。"
						: "本机文字识别不可用。";
			if (input.save === false) return { ...base, ...excerpt(evidence) };
		}
		const { name } = await invoke<{ name: string }>("export_media", { id: file.id });
		signal.throwIfAborted();
		if (typeof name !== "string" || !name || /[\\/\r\n]/.test(name)) throw Error("file_unavailable");
		return {
			...base,
			...excerpt(evidence),
			file: { name, mimeType: file.mimeType, size: file.size },
		};
	} catch (error) {
		const code = error instanceof Error ? error.message : String(error);
		return { ok: false, code: signal.aborted ? "cancelled" : failures.has(code) ? code : "page_unreadable" };
	}
}

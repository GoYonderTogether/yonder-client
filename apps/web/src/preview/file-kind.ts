import { fileType, isTextAttachment } from "@yonder/chat-model";

export interface PreviewFile {
	name: string;
	mimeType: string;
	blob: Blob;
	id?: string;
	/** Live thumbnail for the full-screen transition, never persisted. */
	origin?: HTMLElement;
}
export type PreviewKind =
	| "image"
	| "pdf"
	| "docx"
	| "doc"
	| "markdown"
	| "text"
	| "audio"
	| "video"
	| "spreadsheet"
	| "archive"
	| "unsupported";

export function previewKind(file: Pick<PreviewFile, "name" | "mimeType">): PreviewKind {
	const name = file.name.toLowerCase();
	const mime = (file.mimeType.split(";", 1)[0] ?? "").trim().toLowerCase();
	// Both TypeScript and MPEG-TS may arrive as video/mp2t. TextPreview probes packet boundaries.
	if (name.endsWith(".ts")) return "text";
	const category = fileType(name, mime);
	switch (category) {
		case "markdown":
		case "pdf":
		case "audio":
		case "video":
			return category;
		case "image":
			return mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|svg|ico)$/.test(name)
				? "image"
				: "unsupported";
		case "word":
			if (name.endsWith(".docx") || mime.includes("wordprocessingml")) return "docx";
			if (name.endsWith(".doc") || mime === "application/msword") return "doc";
			return "unsupported";
		case "spreadsheet":
			return /\.(xlsx|csv|tsv)$/.test(name) ||
				/^(text\/(csv|tab-separated-values)|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet)$/.test(
					mime,
				)
				? "spreadsheet"
				: "unsupported";
		case "archive":
			return /\.(zip|jar)$/.test(name) || (!name.includes(".") && mime === "application/zip")
				? "archive"
				: "unsupported";
		case "code":
		case "text":
		case "script":
		case "subtitle":
		case "diff":
		case "config":
		case "data":
			return "text";
		default:
			return isTextAttachment(name, mime) ? "text" : "unsupported";
	}
}

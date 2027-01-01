import type { Attachment } from "@yonder/protocol";
import type { TFunction } from "i18next";
import { documentPreview, sharedPlainText } from "../message-preview.ts";
import type { PersonalRecord } from "./records-api.ts";

/** Keep actual list items together instead of the report's introductory paragraph. */
export function planHighlights(text: string) {
	const highlights: string[] = [];
	let code = false;
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*(?:```|~~~)/.test(line)) {
			code = !code;
			continue;
		}
		if (code) continue;
		const item = /^\s*(?:[-*+•]|\d+[.)、])\s+(.+)$/.exec(line)?.[1];
		if (!item) continue;
		const plain = documentPreview(item).trim();
		if (!plain || highlights.includes(plain) || /^https?:\/\/\S+$/.test(plain)) continue;
		highlights.push(plain);
		if (highlights.length === 2) break;
	}
	return highlights;
}

/** Notes often get their first sentence as an automatic title. Show it only once. */
export function recordPreview(r: PersonalRecord, t: TFunction) {
	const title = recordTitle(r, t).trim();
	const text = r.text?.trim();
	if (!text && title === r.url) return { title: t("recall.website") };
	if (!text && title === r.attachments[0]?.name) return { title: t("records.attachment") };
	if (!text || r.kind === "recording" || r.kind === "photo") return { title };
	if (r.schedule) {
		const items = planHighlights(text);
		if (items.length) return { title, items };
	}
	const note = r.kind === "note";
	const first = text.split("\n", 1)[0]?.trim() || "";
	const heading = first.replace(/^#{1,6}\s+/, "");
	if (heading === title && heading !== first) return { title, body: sharedPlainText(text.slice(first.length)) };
	const repeated = text.startsWith(title.replace(/…$/, "")) || title.startsWith(first);
	if (repeated && (first.length > 36 || /https?:\/\//i.test(first))) {
		return { title: t(`recall.kind.${r.kind}`), body: note ? text : sharedPlainText(text) };
	}
	const body = repeated ? text.slice(first.length).trim() : text;
	return { title: repeated ? first : title, body: note ? body : sharedPlainText(body) };
}

// voiceFiles emits 16 kHz mono PCM WAVs. Other uploaded audio keeps its file reader.
export function isVoiceClip(file: Attachment) {
	return file.name === "voice.wav" && file.size > 44 && /^audio\/(?:x-)?wav(?:;|$)/i.test(file.mimeType);
}

export function recordTitle(record: PersonalRecord, t: TFunction) {
	if (record.kind === "note" && !record.text && record.attachments[0] && isVoiceClip(record.attachments[0]))
		return t("records.voice");
	const images = record.attachments.filter((a) => a.kind === "image");
	if (
		record.kind === "photo" ||
		(!record.text?.trim() && images.length > 0 && images.length === record.attachments.length)
	)
		return images.length ? t("memory.photoCount", { count: images.length }) : t("recall.kind.photo");
	return record.title || record.place || t(`recall.kind.${record.kind}`);
}

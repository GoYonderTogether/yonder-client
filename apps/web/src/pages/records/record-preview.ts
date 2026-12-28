import type { Attachment } from "@yonder/protocol";
import type { TFunction } from "i18next";
import { documentPreview } from "../message-preview.ts";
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

export function pinPreview(r: PersonalRecord) {
	if (!r.text || r.kind === "recording" || r.text === r.title) return {};
	if (r.schedule) {
		const items = planHighlights(r.text);
		if (items.length) return { items };
	}
	const text = (r.text.startsWith(r.title) ? r.text.slice(r.title.length) : r.text).trim();
	return { paragraph: documentPreview(text.slice(0, 1600)) };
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

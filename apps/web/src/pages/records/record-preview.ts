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

export function recordTitle(record: PersonalRecord, t: TFunction) {
	const images = record.attachments.filter((a) => a.kind === "image");
	if (
		record.kind === "photo" ||
		(!record.text?.trim() && images.length > 0 && images.length === record.attachments.length)
	)
		return images.length ? t("memory.photoCount", { count: images.length }) : t("recall.kind.photo");
	return record.title || record.place || t(`recall.kind.${record.kind}`);
}

import type { PersonalRecord } from "@yonder/protocol";

/** Keep the exact source for display. A note indexes its first safe web link in Files. */
export function recordLinks(body: string) {
	const links: { start: number; end: number; href: string; label: string }[] = [];
	const pattern = /(?:\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(https?:\/\/[^\s<>"，。！？；、」》）】”]+)/giu;
	for (const match of body.matchAll(pattern)) {
		const href =
			match[2] ?? match[3]?.replace(/[,.!?:;]+$/u, "").replace(/\)$/, (tail) => (match[3]?.includes("(") ? tail : ""));
		if (!href || !URL.canParse(href)) continue;
		const url = new URL(href);
		if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) continue;
		links.push({
			start: match.index,
			end: match.index + (match[2] ? match[0].length : href.length),
			href,
			label: match[1] || href,
		});
	}
	return links;
}

export function embeddedUrl(record: PersonalRecord) {
	if (record.kind !== "note" || !record.url || !record.text) return false;
	return recordLinks(record.text).some((link) => link.href === record.url);
}

/** Older notes kept a standalone URL outside the editable body. Show it exactly once. */
export function editableNote(record?: PersonalRecord) {
	const body = record?.text ?? "";
	return !record?.url || embeddedUrl(record) ? body : [body, record.url].filter(Boolean).join("\n");
}

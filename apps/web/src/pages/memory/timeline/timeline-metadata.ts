import type { MemoryBlock, MemoryEntry } from "@yonder/protocol";
import { isMediaTag } from "../memoir/memoir-data.ts";

const metadata = /^\s*(主线|天气|城市)\s*[:：]\s*(.*?)\s*$/u;

function values(entry: MemoryEntry, key: string) {
	return entry.tags.flatMap((tag) => {
		const match = metadata.exec(tag);
		return match?.[1] === key && match[2] ? [match[2]] : [];
	});
}

export function storyNames(entry: MemoryEntry) {
	return [...new Set(values(entry, "主线"))];
}

export function visibleTags(entry: MemoryEntry) {
	return entry.tags.filter((tag) => !metadata.test(tag) && !isMediaTag(tag));
}

/** Show a day-level label only when its sources agree. Never use another day's location. */
export function dayContext(blocks: MemoryBlock[]) {
	const areas = new Set<string>();
	const weather = new Set<string>();
	for (const block of blocks) {
		const area = block.type === "stay" && block.stay.area?.trim();
		if (area) areas.add(area);
		const entries = block.type === "entry" ? [block.entry] : [block.stay.entry, ...block.stay.entries];
		for (const entry of entries) {
			if (!entry || entry.visibility === "secret") continue;
			for (const tag of values(entry, "天气")) weather.add(tag);
			for (const tag of values(entry, "城市")) areas.add(tag);
		}
	}
	return {
		area: areas.size === 1 ? [...areas][0] : undefined,
		weather: weather.size === 1 ? [...weather][0] : undefined,
	};
}

/** Only presentation changes. The original source and quoted payload stay intact. */
export function quoteText(value: string) {
	let text = value.trim();
	while (/^(?:「[\s\S]*」|“[\s\S]*”|"[\s\S]*"|『[\s\S]*』)$/u.test(text)) text = text.slice(1, -1).trim();
	return `“${text}”`;
}

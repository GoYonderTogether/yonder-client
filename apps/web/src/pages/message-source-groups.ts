import { runSources } from "@yonder/chat-model";
import { BRANDS, type BrandId, type Run } from "@yonder/protocol";

import type { CachedMessage } from "@yonder/ui-data";

export type SourceMessages = ReadonlyMap<string, Pick<CachedMessage, "conversationId" | "channelSource" | "createdAt">>;
export type MemorySource = NonNullable<NonNullable<Run["activity"]>[number]["memorySources"]>[number];
type WebSource = ReturnType<typeof runSources>[number];
export type SourceKind = BrandId | "web" | "recording" | "message" | "memory";

export function sourceHost(url: string) {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

// Only delivery metadata and explicit source directories identify an app.
function memoryKind(source: MemorySource, channel?: BrandId): Exclude<SourceKind, "web"> {
	if (channel) return channel;
	const folder = source.path?.match(/^\/sources\/([^/]+)(?:\/|$)/)?.[1];
	switch (folder) {
		case "recordings":
			return "recording";
		case "voice-memos":
			return "apple-voice-memos";
		case "photos":
			return "apple-photos";
		case "calendar":
			return "apple-calendar";
		default:
			return BRANDS.find((b) => b.id === folder)?.id ?? (source.messageId ? "message" : "memory");
	}
}

export type SourceEntry =
	| { key: string; kind: "web"; source: WebSource }
	| { key: string; kind: Exclude<SourceKind, "web">; source: MemorySource; createdAt: string | undefined };

export function messageSourceGroups(
	run: Run | null | undefined,
	messages?: SourceMessages,
	includeWeb?: (url: string) => boolean,
) {
	const groups = new Map<SourceKind, SourceEntry[]>();
	const seen = new Set<string>();
	function add(entry: SourceEntry) {
		if (seen.has(entry.key)) return;
		seen.add(entry.key);
		const rows = groups.get(entry.kind);
		if (rows) rows.push(entry);
		else groups.set(entry.kind, [entry]);
	}
	for (const source of runSources(run)) {
		if (includeWeb && !includeWeb(source.url)) continue;
		add({ kind: "web", key: JSON.stringify([source.url, source.title, source.site]), source });
	}
	for (const action of run?.activity ?? []) {
		for (const source of action.memorySources ?? []) {
			const key = source.factId ?? source.path ?? source.messageId;
			if (!key) continue;
			const cached = source.messageId ? messages?.get(source.messageId) : undefined;
			const original = cached && cached.conversationId === source.conversationId ? cached : undefined;
			add({ key, kind: memoryKind(source, original?.channelSource), source, createdAt: original?.createdAt });
		}
	}
	return { groups: [...groups], count: seen.size };
}

// One icon represents one citation. Further entries from that app or website
// contribute to +N, just like sources that do not fit into the three slots.
export function representativeSources(groups: [SourceKind, SourceEntry[]][]) {
	const brands: SourceEntry[] = [];
	const sites = new Map<string, SourceEntry>();
	const other: SourceEntry[] = [];
	for (const [kind, entries] of groups) {
		const first = entries[0];
		if (!first) continue;
		if (kind === "web") {
			for (const entry of entries) {
				if (entry.kind !== "web") continue;
				const host = sourceHost(entry.source.url);
				if (!sites.has(host)) sites.set(host, entry);
				if (sites.size === 3) break;
			}
		} else if (kind === "message" || kind === "memory" || kind === "recording") other.push(first);
		else brands.push(first);
	}
	const web = [...sites.values()];
	if (web.length && brands.length) return [...brands.slice(0, 2), ...web, ...other].slice(0, 3);
	return [...brands, ...web, ...other].slice(0, 3);
}

import { runSources } from "@yonder/chat-model";
import { BRANDS, type BrandId, type Run } from "@yonder/protocol";

import type { CachedMessage } from "@yonder/ui-data";

export type SourceMessages = ReadonlyMap<string, Pick<CachedMessage, "conversationId" | "channelSource" | "createdAt">>;
export type MemorySource = NonNullable<NonNullable<Run["activity"]>[number]["memorySources"]>[number];
type WebSource = ReturnType<typeof runSources>[number];
export type SourceKind = BrandId | `record:${string}` | "web" | "recording" | "message" | "memory";
export type SourceFreshness = "fresh" | "recent" | "aging" | "stale";

export interface SourceTimeBucket {
	label: string;
	tier: SourceFreshness;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MIN_VALID_TS = Date.UTC(2020, 0, 1);
const MAX_VALID_TS = Date.UTC(2100, 0, 1);

export function sourceHost(url: string) {
	try {
		return new URL(url).host;
	} catch {
		return "";
	}
}

function decodeUlidTimestamp(id: string | undefined): number | undefined {
	if (!id) return undefined;
	const match = /^[a-z]+_([0-7][0-9A-HJKMNP-TV-Z]{9})[0-9A-HJKMNP-TV-Z]{16}$/iu.exec(id.trim());
	if (!match?.[1]) return undefined;
	let ms = 0;
	for (const ch of match[1].toUpperCase()) {
		const idx = CROCKFORD.indexOf(ch);
		if (idx < 0) return undefined;
		ms = ms * 32 + idx;
	}
	return ms >= MIN_VALID_TS && ms <= MAX_VALID_TS ? ms : undefined;
}

function parsePathDate(path: string | undefined): number | undefined {
	if (!path) return undefined;
	const match =
		/(?:^|\/)(\d{4})-(\d{2})\/(\d{2})(?:[-_/\s.]|$)/u.exec(path) ??
		/(?:^|\/)(\d{4})-(\d{2})-(\d{2})(?:[-_/\s.]|$)/u.exec(path);
	if (!match) return undefined;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
	const date = new Date(year, month - 1, day, 12, 0, 0);
	if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
	const ms = date.getTime();
	return ms >= MIN_VALID_TS && ms <= MAX_VALID_TS ? ms : undefined;
}

export function sourceTimestamp(
	source: MemorySource,
	createdAt?: string,
): { timestampMs: number; dateOnly: boolean } | undefined {
	if (createdAt) {
		const parsed = Date.parse(createdAt);
		if (Number.isFinite(parsed)) return { timestampMs: parsed, dateOnly: false };
	}
	const pathMs = parsePathDate(source.path);
	if (pathMs !== undefined) return { timestampMs: pathMs, dateOnly: true };
	const ulidMs = decodeUlidTimestamp(source.messageId);
	if (ulidMs !== undefined) return { timestampMs: ulidMs, dateOnly: false };
	return undefined;
}

export function sourceTimeBucket(timestampMs: number, nowMs: number, locale: string): SourceTimeBucket {
	const now = new Date(nowMs);
	const target = new Date(timestampMs);
	const startNow = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	const startTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
	const diffDays = Math.round((startNow - startTarget) / 86_400_000);
	const isZh = locale.toLowerCase().startsWith("zh");

	if (diffDays <= 0) return { label: isZh ? "今天" : "Today", tier: "fresh" };
	if (diffDays === 1) return { label: isZh ? "昨天" : "Yesterday", tier: "fresh" };
	if (diffDays <= 13) return { label: isZh ? `${diffDays}天前` : `${diffDays}d ago`, tier: "recent" };
	if (diffDays <= 29) {
		const weeks = Math.max(2, Math.floor(diffDays / 7));
		return { label: isZh ? `${weeks}周前` : `${weeks}w ago`, tier: "aging" };
	}
	const months = Math.max(1, Math.floor(diffDays / 30));
	const age =
		months >= 12
			? isZh
				? `${Math.floor(months / 12)}年前`
				: `${Math.floor(months / 12)}y ago`
			: isZh
				? `${months}个月前`
				: `${months}mo ago`;
	return { label: age, tier: "stale" };
}

// Only delivery metadata and explicit source directories identify an app.
function memoryKind(source: MemorySource, channel?: BrandId): Exclude<SourceKind, "web"> {
	if (source.eventId && source.brand) return BRANDS.find((b) => b.id === source.brand)?.id ?? `record:${source.brand}`;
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
	| {
			key: string;
			kind: Exclude<SourceKind, "web">;
			source: MemorySource;
			createdAt: string | undefined;
			timestampMs: number | undefined;
			dateOnly: boolean;
	  };

export function messageSourceGroups(run: Run | null | undefined, messages?: SourceMessages, shared = false) {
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
		add({ kind: "web", key: JSON.stringify([source.url, source.title, source.site]), source });
	}
	for (const action of run?.activity ?? []) {
		for (const source of action.memorySources ?? []) {
			if (source.eventId && shared) continue;
			const key = source.eventId ?? source.factId ?? source.path ?? source.messageId;
			if (!key) continue;
			const cached = source.messageId ? messages?.get(source.messageId) : undefined;
			const original = cached && cached.conversationId === source.conversationId ? cached : undefined;
			if (shared && (!original || source.path)) continue;
			const ts = sourceTimestamp(source, source.eventId ? source.occurredAt : original?.createdAt);
			add({
				key,
				kind: memoryKind(source, original?.channelSource),
				source,
				createdAt: original?.createdAt,
				timestampMs: ts?.timestampMs,
				dateOnly: ts?.dateOnly ?? false,
			});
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

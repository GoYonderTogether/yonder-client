import type { MemoryFileContent } from "@yonder/protocol";

export type MemoirCategory = "work" | "people" | "life" | "growth" | "travel";
export interface MemoirPhoto {
	entry: string;
	attachment: string;
}
export interface MemoirChange {
	date: string;
	entry: string;
	quote: string;
	fromOwner?: boolean | null;
	sourceRef: string;
	sourceUrl?: string;
	sender?: string;
	group?: boolean;
}
export interface MemoirTheme {
	type: "memoir-theme";
	path: string;
	period: string;
	patternId: string;
	version: number;
	category: MemoirCategory;
	title: string;
	body: string;
	first: string;
	last: string;
	count: number;
	occurrences: { date: string; entry: string }[];
	changes: MemoirChange[];
	compare?: { before: string[]; after: string[] };
	photos: MemoirPhoto[];
	open?: string;
}
export interface MemoirEvent {
	themeIds: string[];
	ordinals?: Record<string, number>;
	hasNewFacts: boolean;
	category?: MemoirCategory;
	quote?: { fromOwner?: boolean | null; sourceUrl?: string; sender?: string; group?: boolean };
}
export interface MemoirPeriod {
	type: "memoir-period";
	period: string;
	title: string;
	subtitle: string;
	body: string;
	themes: string[];
	facts: { value: number | string; label: string; theme: string }[];
	moments: { entry: string; title: string; date: string; place?: string; line: string; cover?: MemoirPhoto | null }[];
	events: Record<string, MemoirEvent>;
	eventFiles?: string[];
}
export const MEMOIR_PREFIX = "/notes/memoir/";
export const CATEGORIES: MemoirCategory[] = ["work", "people", "life", "growth", "travel"];
const isDate = (v: unknown): v is string =>
	typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(v) && Number.isFinite(Date.parse(v));
const isText = (v: unknown): v is string => typeof v === "string";
const isPhoto = (v: unknown): v is MemoirPhoto =>
	!!v && typeof v === "object" && isText((v as MemoirPhoto).entry) && isText((v as MemoirPhoto).attachment);
export function memoirMetadata(content: string): Record<string, unknown> | null {
	try {
		const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
		const d: unknown = JSON.parse(header?.[1] ?? content);
		if (!d || typeof d !== "object" || Array.isArray(d)) return null;
		return { ...d, ...(header ? { body: content.slice(header[0].length).trim() } : {}) };
	} catch {
		return null;
	}
}
export function memoirEvents(value: unknown): Record<string, MemoirEvent> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value).filter(
			([, m]) => m && Array.isArray(m.themeIds) && m.themeIds.every(isText) && typeof m.hasNewFacts === "boolean",
		),
	);
}
export function parseMemoir(
	file: Pick<MemoryFileContent, "path" | "content">,
	d: Record<string, unknown> | null = memoirMetadata(file.content),
): MemoirTheme | MemoirPeriod | null {
	try {
		if (!d || typeof d !== "object" || Array.isArray(d)) return null;
		if (typeof d.title !== "string" || typeof d.period !== "string") return null;
		if (
			d.type === "memoir-period" &&
			Array.isArray(d.themes) &&
			d.themes.every((p) => typeof p === "string" && p.startsWith(MEMOIR_PREFIX))
		) {
			if (
				!isText(d.subtitle) ||
				!Array.isArray(d.facts) ||
				d.facts.length > 3 ||
				!d.facts.every(
					(f) => f && (typeof f.value === "number" || isText(f.value)) && isText(f.label) && isText(f.theme),
				) ||
				!Array.isArray(d.moments) ||
				d.moments.length > 3 ||
				!d.moments.every(
					(m) =>
						m &&
						isText(m.entry) &&
						isText(m.title) &&
						isDate(m.date) &&
						isText(m.line) &&
						(m.place == null || isText(m.place)) &&
						(m.cover == null || isPhoto(m.cover)),
				)
			)
				return null;
			if (
				d.eventFiles !== undefined &&
				(!Array.isArray(d.eventFiles) || !d.eventFiles.every((p) => isText(p) && p.startsWith(MEMOIR_PREFIX)))
			)
				return null;
			return {
				...d,
				body: typeof d.body === "string" ? d.body : "",
				events: memoirEvents(d.events),
			} as unknown as MemoirPeriod;
		}
		if (
			d.type !== "memoir-theme" ||
			!isDate(d.first) ||
			!isDate(d.last) ||
			(d.first as string) > (d.last as string) ||
			!CATEGORIES.includes(d.category as MemoirCategory) ||
			typeof d.patternId !== "string" ||
			!Number.isInteger(d.count) ||
			(d.count as number) < 3 ||
			!Array.isArray(d.occurrences) ||
			d.occurrences.length !== d.count ||
			!Array.isArray(d.changes) ||
			d.changes.length > 3 ||
			!Array.isArray(d.photos) ||
			d.photos.length > 3 ||
			typeof d.body !== "string"
		)
			return null;
		if (
			!d.occurrences.every((x) => x && typeof x.entry === "string" && isDate(x.date)) ||
			!d.changes.every(
				(x) =>
					x &&
					typeof x.entry === "string" &&
					typeof x.quote === "string" &&
					typeof x.sourceRef === "string" &&
					isDate(x.date) &&
					(x.fromOwner == null || typeof x.fromOwner === "boolean") &&
					(x.sourceUrl === undefined || (isText(x.sourceUrl) && /^https?:\/\//u.test(x.sourceUrl))),
			)
		)
			return null;
		if (!d.photos.every(isPhoto) || (d.open != null && !isText(d.open))) return null;
		return { ...d, path: file.path } as unknown as MemoirTheme;
	} catch {
		return null;
	}
}
export const memoirThemeAnchor = (id: string) => `memoir-theme-${id}`;
export function isMediaTag(tag: string) {
	return /^(微信|微信群|发图|相册|截图|拍照|照片|朋友圈|录音|wechat|screenshot|photo|moments)$/iu.test(tag.trim());
}

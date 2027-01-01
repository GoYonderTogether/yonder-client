import type { Storage } from "@yonder/ui-data";
import { BOT_VISITS, locate, MAIN_CONVERSATION, type SidePage } from "@yonder/ui-shell";
import { parsePath } from "react-router";
import { CHAT_BOT_PAGE_TITLE, type ChatBotPage } from "./chat-bot-settings.tsx";

export type SideEntry =
	| { kind: "bot-status"; id: string; conversationId: string }
	| { kind: "bot"; id: string; conversationId?: string | undefined }
	| { kind: "bot-page"; id: string; page: ChatBotPage }
	| {
			kind: "member";
			handle: string;
			title?: string | undefined;
			conversationId?: string | undefined;
			onReturn?: (() => void) | undefined;
	  }
	| { kind: "group"; conversationId: string }
	| { kind: "recording" }
	| { kind: "ai" }
	| { kind: "page"; page: SidePage };

export function entryKey(entry: SideEntry): string {
	switch (entry.kind) {
		case "bot-status":
			return `bot-status:${entry.id}`;
		case "bot":
			return `bot:${entry.id}`;
		case "bot-page":
			return `bot:${entry.id}:${entry.page}`;
		case "member":
			return `member:${entry.handle.trim().toLowerCase()}`;
		case "group":
			return `group:${entry.conversationId}`;
		case "recording":
			return "recording:live";
		case "ai":
			return "ai-panel";
		case "page":
			return entry.page.key;
	}
}

export type DetailEntry = { key: string; value: SideEntry; opener: HTMLElement | null };
export type DetailTab = {
	key: string;
	entries: readonly DetailEntry[];
	settings: boolean;
	onReturn: (() => void) | undefined;
};
export type DetailState = { tabs: readonly DetailTab[]; active: string | null; expanded: boolean };
export const emptyDetail: DetailState = { tabs: [], active: null, expanded: false };

export function detailScope(path: string, primary: string | undefined): string {
	const { pathname, search } = parsePath(path);
	const route = locate(pathname ?? "");
	if (!route) return JSON.stringify(["route", path]);
	const [first, second] = route.detail;
	if (route.tab === "ai") {
		const chat = first === BOT_VISITS ? (second ?? BOT_VISITS) : (first ?? primary ?? MAIN_CONVERSATION);
		// A focused item has its own details, just like a dedicated /tasks conversation.
		const focus = first !== BOT_VISITS && new URLSearchParams(search).get("focus");
		return JSON.stringify(focus ? [route.tab, chat, focus] : [route.tab, chat]);
	}
	if (route.tab === "memory" && !first) return JSON.stringify([route.tab, "timeline"]);
	return JSON.stringify(route.tab ? [route.tab, ...route.detail] : ["settings"]);
}

export function withoutDetailTabs(state: DetailState, keys: readonly string[]): DetailState {
	const tabs = state.tabs.filter((tab) => !keys.includes(tab.key));
	if (tabs.length === state.tabs.length) return state;
	const index = state.tabs.findIndex((tab) => tab.key === state.active);
	const active =
		state.active && keys.includes(state.active) ? tabs[Math.min(index, tabs.length - 1)]?.key : state.active;
	return { tabs, active: active ?? null, expanded: tabs.length > 0 && state.expanded };
}

type StoredEntry = Exclude<SideEntry, { kind: "page" } | { kind: "recording" } | { kind: "ai" }>;

function storedEntry(raw: unknown): StoredEntry | null {
	if (!raw || typeof raw !== "object") return null;
	const entry = raw as Record<string, unknown>;
	const conversationId = typeof entry.conversationId === "string" ? entry.conversationId : undefined;
	switch (entry.kind) {
		case "bot-status":
			return typeof entry.id === "string" && conversationId
				? { kind: "bot-status", id: entry.id, conversationId }
				: null;
		case "bot":
			return typeof entry.id === "string" ? { kind: "bot", id: entry.id, conversationId } : null;
		case "bot-page":
			return typeof entry.id === "string" &&
				typeof entry.page === "string" &&
				Object.hasOwn(CHAT_BOT_PAGE_TITLE, entry.page)
				? { kind: "bot-page", id: entry.id, page: entry.page as ChatBotPage }
				: null;
		case "member":
			return typeof entry.handle === "string"
				? {
						kind: "member",
						handle: entry.handle,
						title: typeof entry.title === "string" ? entry.title : undefined,
						conversationId,
					}
				: null;
		case "group":
			return conversationId ? { kind: "group", conversationId } : null;
		default:
			return null;
	}
}

export function loadDetailTabs(storage: Storage, key: string): DetailState {
	try {
		const raw = JSON.parse(storage.get(key) ?? "null");
		if (!Array.isArray(raw?.tabs)) return emptyDetail;
		const tabs: DetailTab[] = [];
		for (const tab of raw.tabs) {
			if (!Array.isArray(tab?.entries)) continue;
			const entries: DetailEntry[] = [];
			for (const rawEntry of tab.entries) {
				const value = storedEntry(rawEntry);
				if (!value) break;
				entries.push({ key: entryKey(value), value, opener: null });
			}
			const tabKey = entries[0]?.key;
			if (tabKey && !tabs.some((candidate) => candidate.key === tabKey))
				tabs.push({ key: tabKey, entries, settings: tab.settings === true, onReturn: undefined });
		}
		const active = tabs.find((tab) => tab.key === raw.active)?.key ?? null;
		return { tabs, active: active ?? tabs[0]?.key ?? null, expanded: active !== null && raw.expanded === true };
	} catch {
		return emptyDetail;
	}
}

export function saveDetailTabs(storage: Storage, key: string, state: DetailState) {
	const tabs = state.tabs.flatMap((tab) => {
		const entries: StoredEntry[] = [];
		for (const { value } of tab.entries) {
			const serialized = storedEntry(value);
			if (!serialized) break;
			entries.push(serialized);
		}
		return entries.length ? [{ settings: tab.settings, entries }] : [];
	});
	if (tabs.length) storage.set(key, JSON.stringify({ tabs, active: state.active, expanded: state.expanded }));
	else storage.remove(key);
}

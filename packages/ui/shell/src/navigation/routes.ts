/** The three layers and the shared tab registry (11-布局和页面层级, third edition). */
export type Layer = "tab" | "detail" | "overlay";

/** The phone dock has no tasks tab: tasks are a page entered from the left sidebar. */
export const MOBILE_TABS = ["ai", "memory", "ideas", "people"] as const;
export const TABS = ["ai", "memory", "ideas", "tasks", "people"] as const;
export type TabId = (typeof TABS)[number];

export interface TabSpec {
	id: TabId;
	path: string;
	hasList: boolean;
	composer: boolean;
}

export const TAB_SPECS: Record<TabId, TabSpec> = {
	ai: { id: "ai", path: "/ai", hasList: false, composer: true },
	memory: { id: "memory", path: "/memory", hasList: true, composer: true },
	ideas: { id: "ideas", path: "/ideas", hasList: true, composer: true },
	tasks: { id: "tasks", path: "/tasks", hasList: true, composer: true },
	people: { id: "people", path: "/people", hasList: true, composer: false },
};

/** The pinned conversation with the person's Bot. */
export const MAIN_CONVERSATION = "main";
export const BOT_VISITS = "visits";
export const BOT_VISITS_PATH = `/ai/${BOT_VISITS}`;

export interface RouteEntry {
	path: string;
	layer: Layer;
	tab?: TabId;
	public?: boolean;
}

export const ROUTES: readonly RouteEntry[] = [
	{ path: "/sign-in", layer: "tab", public: true },
	{ path: "/terms", layer: "tab", public: true },
	{ path: "/privacy", layer: "tab", public: true },
	{ path: "/pricing", layer: "tab", public: true },
	{ path: "/setup/:step", layer: "tab" },
	{ path: "/ai", layer: "tab", tab: "ai" },
	{ path: BOT_VISITS_PATH, layer: "detail", tab: "ai" },
	{ path: `${BOT_VISITS_PATH}/:conversationId`, layer: "detail", tab: "ai" },
	{ path: "/ai/:conversationId", layer: "tab", tab: "ai" },
	{ path: "/memory", layer: "tab", tab: "memory" },
	/** Private AI profile, the whole timeline, a file group, or one encoded file path. */
	{ path: "/memory/about", layer: "detail", tab: "memory" },
	{ path: "/memory/timeline", layer: "detail", tab: "memory" },
	{ path: "/memory/g/:group", layer: "detail", tab: "memory" },
	{ path: "/memory/files/:path", layer: "detail", tab: "memory" },
	{ path: "/ideas", layer: "tab", tab: "ideas" },
	{ path: "/tasks", layer: "tab", tab: "tasks" },
	{ path: "/tasks/scheduled", layer: "tab", tab: "tasks" },
	{ path: "/tasks/:taskId", layer: "detail", tab: "tasks" },
	{ path: "/people", layer: "tab", tab: "people" },
	{ path: "/people/contacts", layer: "tab", tab: "people" },
	{ path: "/people/contacts/profile/:handle", layer: "detail", tab: "people" },
	{ path: "/people/contacts/requests", layer: "detail", tab: "people" },
	{ path: "/people/contacts/requests/:requestId", layer: "detail", tab: "people" },
	{ path: "/people/:conversationId", layer: "detail", tab: "people" },
	{ path: "/me", layer: "detail" },
	{ path: "/me/:section", layer: "detail" },
	{ path: "/me/:section/:page", layer: "detail" },
	{ path: "/me/bots/:botId/:page", layer: "detail" },
];

export function tabPath(tab: TabId): string {
	return TAB_SPECS[tab].path;
}

export function isTab(value: string): value is TabId {
	return (TABS as readonly string[]).includes(value);
}

/**
 * 「我」 is a detail outside the tabs; segment paths stay associated with their tab. The people tab
 * has two segments: `/people` (chats) and `/people/contacts`; the requests list, a profile or a request sits
 * under the contacts segment, so its detail is `["contacts", "requests"]` or `["contacts", "profile", handle]`.
 */
export function locate(pathname: string): { tab: TabId | null; detail: string[] } | null {
	const [first, ...rest] = pathname.split("/").filter(Boolean);
	if (!first || (first !== "me" && !isTab(first))) return null;
	const detail = rest.map(decodeURIComponent);
	if (first === "people" && detail[0] === "contacts") {
		const [, section, id] = detail;
		if (detail.length === 1) return { tab: "people", detail };
		if (detail.length === 2 && section === "requests") return { tab: "people", detail };
		if (detail.length !== 3 || (section !== "profile" && section !== "requests") || !id) return null;
	}
	return { tab: first === "me" ? null : first, detail };
}

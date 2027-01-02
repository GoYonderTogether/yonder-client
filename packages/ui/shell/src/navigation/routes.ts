/** The three layers and the shared tab registry (11-布局和页面层级, third edition). */
export type Layer = "tab" | "detail" | "overlay";

export const PEOPLE_ENABLED = true;
const primaryTabs = ["ai", "memory", "tasks"] as const;
export type TabId = (typeof primaryTabs)[number] | "people";
export type TabLabels = Record<(typeof primaryTabs)[number], string> & { people?: string };
export const TABS: readonly TabId[] = PEOPLE_ENABLED ? [...primaryTabs, "people"] : primaryTabs;
export const MOBILE_TABS = TABS;

export interface TabSpec {
	id: TabId;
	path: string;
	hasList: boolean;
	composer: boolean;
}

export const TAB_SPECS: Record<TabId, TabSpec> = {
	ai: { id: "ai", path: "/ai", hasList: false, composer: true },
	memory: { id: "memory", path: "/memory", hasList: true, composer: true },
	people: { id: "people", path: "/people", hasList: true, composer: true },
	tasks: { id: "tasks", path: "/tasks", hasList: true, composer: true },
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
	{ path: "/memory/people/:entityId", layer: "detail", tab: "memory" },
	{ path: "/tasks", layer: "tab", tab: "tasks" },
	{ path: "/tasks/scheduled", layer: "tab", tab: "tasks" },
	{ path: "/tasks/:taskId", layer: "detail", tab: "tasks" },
	...(PEOPLE_ENABLED
		? ([
				{ path: "/people", layer: "tab", tab: "people" },
				{ path: "/people/contacts", layer: "tab", tab: "people" },
				{ path: "/people/contacts/chat/:conversationId", layer: "detail", tab: "people" },
				{ path: "/people/contacts/profile/:handle", layer: "detail", tab: "people" },
				{ path: "/people/contacts/requests", layer: "detail", tab: "people" },
				{ path: "/people/contacts/requests/:id", layer: "detail", tab: "people" },
				...["/people", "/people/contacts"].flatMap((root) =>
					["group", "group/add", "group/add/invite", "group/add/scan", "add", "add/invite", "add/scan"].map(
						(step) => ({ path: `${root}/${step}`, layer: "detail", tab: "people" }) as const,
					),
				),
				{ path: "/people/:conversationId", layer: "detail", tab: "people" },
			] as const)
		: []),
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

/** 「我」 is a detail outside the tabs; segment paths stay associated with their tab. */
export function locate(pathname: string): { tab: TabId | null; detail: string[] } | null {
	const [first, ...rest] = pathname.split("/").filter(Boolean);
	if (!first || (first !== "me" && !isTab(first))) return null;
	const detail = rest.map(decodeURIComponent);
	if (first === "tasks" && detail[0] === "scheduled") return { tab: "tasks", detail: [] };
	return { tab: first === "me" ? null : first, detail };
}

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { ApiError, createMemoryStorage, keys } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { type SidePage, SidePanelProvider } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { useSideStack } from "../app/side-panel.tsx";
import { useDetailTabs } from "../app/use-detail-tabs.ts";
import MeetingEntry from "./meeting-entry.tsx";
import { MeetingPeople } from "./meeting-people.tsx";

const storage = createMemoryStorage();
const people = [
	{
		id: "person",
		name: "陈老师",
		entries: [{ id: "event", date: "2026-12-21", title: "确定地点" }],
	},
];
const meetingPersonEntries = vi.fn(async () => ({ items: [{ id: "old", date: "2026-11-12", title: "以前的会面" }] }));
const event = {
	id: "event",
	title: "确定地点",
	at: "2026-12-21T09:00:00Z",
	body: "改在西门见。",
	deletable: false,
	people: [],
	sources: [],
	materials: [],
	media: [],
	links: [{ entryId: "later", date: "2026-12-22", label: "次日会面" }],
};
const later = {
	...event,
	id: "later",
	title: "次日会面",
	at: "2026-12-22T09:00:00Z",
	body: "在西门碰面。",
	links: [],
};
const remove = vi.fn((_id: string, options: { onSuccess: () => void }) => options.onSuccess());
let owner: string | undefined;
const memoryEntry = vi.fn(async (id: string) => (id === event.id ? event : later));
const memoryDays = vi.fn(async () => ({
	items: [
		{ date: "2026-12-22", blocks: [] },
		{ date: "2026-12-21", blocks: [{ type: "stay", stay: { entries: [event, later] } }] },
	],
}));
vi.mock("./memory/memory-navigation.ts", () => ({ useSourceNavigation: () => ({ target: vi.fn() }) }));
const query = { data: { relatedPeople: people }, isFetchedAfterMount: true, isError: false };
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useData: () => ({ storage }),
	useMeeting: () => query,
	usePerson: () => (owner ? { id: owner } : undefined),
	useEntityProfile: () => ({ data: undefined }),
	useMemoryActions: () => ({ remove: { mutate: remove } }),
	useApi: () => ({ memoryDays, memoryEntry, meetingPersonEntries }),
}));

function setup() {
	owner = "owner";
	memoryEntry.mockClear();
	memoryDays.mockClear();
	const back = vi.fn();
	const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: false } } });
	const pages: SidePage[] = [];
	const i18n = createI18n("zh-CN");
	const pane = (children: ReactNode) => (
		<MemoryRouter>
			<QueryClientProvider client={client}>
				<I18nextProvider i18n={i18n}>
					<SidePanelProvider value={{ push: (page) => pages.push(page), back, open: vi.fn(), close: vi.fn() }}>
						{children}
					</SidePanelProvider>
				</I18nextProvider>
			</QueryClientProvider>
		</MemoryRouter>
	);
	query.data.relatedPeople = people;
	query.isFetchedAfterMount = true;
	query.isError = false;
	return { pane, pages, i18n, client, back };
}
test("omits inaccessible people and rechecks access after the recording panel unmounts", () => {
	const { pane, pages, i18n } = setup();
	const empty = { id: "empty", name: "梁老师", entries: [] };
	const view = render(pane(<MeetingPeople id="meeting" people={[empty]} />));
	expect(screen.queryByText("相关人物")).not.toBeInTheDocument();
	view.rerender(pane(<MeetingPeople id="meeting" people={[empty, ...people]} />));
	expect(screen.queryByRole("button", { name: "梁老师" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "陈老师" }));
	expect(pages[0]?.title).not.toContain("陈老师");
	query.isFetchedAfterMount = false;
	view.rerender(pane(pages[0]?.content));
	expect(screen.queryByText("确定地点")).not.toBeInTheDocument();
	query.isFetchedAfterMount = true;
	view.rerender(pane(pages[0]?.content));
	expect(screen.getByText("确定地点")).toBeInTheDocument();
	query.data.relatedPeople = [{ ...empty, id: "person" }];
	view.rerender(pane(pages[0]?.content));
	expect(screen.getByRole("status")).toHaveTextContent(i18n.t("chat.quoteUnavailable"));
	expect(screen.queryByText("确定地点")).not.toBeInTheDocument();
});
test("opens a person and their precise entry as children, and drops stale data after access loss", async () => {
	const { pane, pages } = setup();
	const view = render(pane(<MeetingPeople id="meeting" people={people} />));
	expect(screen.getByText("相关人物")).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "陈老师" }));
	view.rerender(pane(pages[0]?.content));
	fireEvent.click(screen.getByRole("button", { name: /确定地点/ }));
	view.rerender(pane(pages[1]?.content));
	expect(pages[1]?.title).not.toContain("确定地点");
	const body = await screen.findByText("改在西门见。");
	const article = body.closest("article");
	const footer = body.closest(".memory-drawer-body")?.querySelector("aside");
	expect(article).toBeVisible();
	expect(article?.nextElementSibling).toBe(footer);
	expect(footer?.querySelector("time")).toHaveAttribute("datetime", "2026-12-21T09:00:00Z");
	expect(memoryEntry).toHaveBeenCalledWith(
		"event",
		{ meetingId: "meeting", personId: "person" },
		expect.any(AbortSignal),
	);
	expect(memoryDays).not.toHaveBeenCalled();
	query.isError = true;
	view.rerender(pane(pages[0]?.content));
	expect(screen.queryByText("确定地点")).not.toBeInTheDocument();
});

test("follows a next-day link when its target is grouped under the previous day's card", async () => {
	const { pane, pages } = setup();
	const view = render(pane(<MeetingPeople id="meeting" people={people} />));
	fireEvent.click(screen.getByRole("button", { name: "陈老师" }));
	view.rerender(pane(pages[0]?.content));
	fireEvent.click(screen.getByRole("button", { name: /确定地点/ }));
	view.rerender(pane(pages[1]?.content));
	fireEvent.click(await screen.findByRole("button", { name: /次日会面/ }));
	view.rerender(pane(pages[2]?.content));
	expect(pages[2]?.title).not.toContain("次日会面");
	expect(await screen.findByText("在西门碰面。")).toBeVisible();
	expect(memoryEntry).toHaveBeenLastCalledWith("later", undefined, expect.any(AbortSignal));
	expect(memoryDays).not.toHaveBeenCalled();
});

test("rechecks even a warm entry and never falls back to an ordinary link after revocation", async () => {
	const { pane, i18n, client } = setup();
	const source = { meetingId: "meeting", personId: "person" };
	const page = <MeetingEntry id={event.id} source={source} />;
	client.setQueryData(keys.memory.entry("owner", event.id), later);
	const view = render(pane(page));
	expect(await screen.findByText(event.body)).toBeVisible();
	expect(client.getQueryData(keys.memory.entry("owner", event.id, source))).toEqual(event);
	expect(client.getQueryData(keys.memory.entry("owner", event.id))).toEqual(later);
	view.rerender(pane(null));
	memoryEntry.mockRejectedValueOnce(new ApiError({ status: 404, code: "not_found", message: "missing" }));
	view.rerender(pane(page));
	expect(screen.queryByText(event.title)).toBeNull();
	expect(screen.queryByText(event.body)).toBeNull();
	expect(await screen.findByText(i18n.t("chat.quoteUnavailable"))).toBeVisible();
	expect(memoryEntry).toHaveBeenCalledTimes(2);
	expect(memoryEntry).toHaveBeenLastCalledWith(event.id, source, expect.any(AbortSignal));
	expect(memoryDays).not.toHaveBeenCalled();
});

test("switching owner or failing a refresh removes the previous heading and body", async () => {
	const { pane, client } = setup();
	const page = <MeetingEntry id={event.id} />;
	const view = render(pane(page));
	expect(await screen.findByText(event.body)).toBeVisible();
	owner = "other";
	memoryEntry.mockRejectedValueOnce(new Error("connection interrupted"));
	view.rerender(pane(<MeetingEntry id={event.id} />));
	expect(screen.queryByText(event.title)).toBeNull();
	expect(screen.queryByText(event.body)).toBeNull();
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent("操作没有完成，请重试。");
	expect(alert).not.toHaveTextContent("connection interrupted");
	expect(screen.getByRole("button", { name: "重试" })).toBeEnabled();
	expect(client.getQueryState(keys.memory.entry("other", event.id))?.status).toBe("error");
	owner = undefined;
	view.rerender(pane(<MeetingEntry id={event.id} />));
	expect(screen.queryByRole("alert")).toBeNull();
	expect(memoryEntry).toHaveBeenCalledTimes(2);
	expect(memoryDays).not.toHaveBeenCalled();
});

test("the drawer retains deletion confirmation and returns on success", async () => {
	const { pane, i18n, back } = setup();
	memoryEntry.mockResolvedValueOnce({ ...event, deletable: true });
	render(pane(<MeetingEntry id={event.id} />));
	fireEvent.click(await screen.findByRole("button", { name: i18n.t("app.more") }));
	fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("memory.delete") }));
	expect(back).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: i18n.t("memory.deleteConfirm") }));
	expect(remove).toHaveBeenCalledWith(event.id, expect.any(Object));
	expect(back).toHaveBeenCalledOnce();
});

function RecordingTab() {
	const layers = useDetailTabs(true, owner, "/tasks", false, undefined);
	const { side } = useSideStack({
		layers,
		personId: owner,
		settings: false,
		readingComposer: false,
		currentConversation: undefined,
		history: null,
		defaultBot: undefined,
		contacts: undefined,
		recordingCover: false,
		onRecordingCollapse: async () => true,
		botStatusMode: "manual",
		onBotDeleted: vi.fn(),
		onLeftGroup: vi.fn(),
	});
	const key = "meeting:meeting";
	return (
		<>
			<button
				type="button"
				onClick={() =>
					layers.controls.open({
						key,
						title: "录音",
						content: <MeetingPeople id="meeting" people={people} />,
					})
				}
			>
				打开
			</button>
			<button type="button" onClick={side.onCollapse}>
				收起
			</button>
			<button type="button" onClick={() => side.onActivate(key)}>
				展开
			</button>
			{side.tabs[0]?.pages.map((page) => (
				<div key={page.key}>{page.content}</div>
			))}
		</>
	);
}

test("a collapsed recording tab drops the mounted detail and rechecks it on expansion", async () => {
	const { pane, i18n } = setup();
	render(pane(<RecordingTab />));
	fireEvent.click(screen.getByText("打开"));
	fireEvent.click(screen.getByText("陈老师"));
	fireEvent.click(screen.getByText(event.title));
	expect(await screen.findByText(event.body)).toBeVisible();
	fireEvent.click(screen.getByText("收起"));
	expect(screen.queryByText(event.body)).toBeNull();
	expect(screen.queryByText(event.title)).toBeNull();
	memoryEntry.mockRejectedValueOnce(new ApiError({ status: 403, code: "forbidden", message: "forbidden" }));
	fireEvent.click(screen.getByText("展开"));
	expect(await screen.findByText(i18n.t("chat.quoteUnavailable"))).toBeVisible();
	expect(screen.queryByText(event.title)).toBeNull();
	expect(memoryEntry).toHaveBeenCalledTimes(2);
});

test("more fetches older evidence for this person and recording only", async () => {
	const { pane, pages } = setup();
	const many = [
		{
			id: "person",
			name: "陈老师",
			entries: Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: `地点${i}`, date: "2026-12-20" })),
		},
	];
	query.data.relatedPeople = many;
	const view = render(pane(<MeetingPeople id="meeting" people={many} />));
	fireEvent.click(screen.getByRole("button", { name: "陈老师" }));
	view.rerender(pane(pages[0]?.content));
	expect(screen.queryByText("地点8")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "更多" }));
	expect(await screen.findByText("以前的会面")).toBeVisible();
	expect(meetingPersonEntries).toHaveBeenCalledWith("meeting", "person", 8);
	expect(screen.queryByRole("button", { name: "更多" })).toBeNull();
	view.rerender(pane(null));
	view.rerender(pane(pages[0]?.content));
	expect(screen.queryByText("以前的会面")).toBeNull();
	expect(meetingPersonEntries).toHaveBeenCalledTimes(1);
});

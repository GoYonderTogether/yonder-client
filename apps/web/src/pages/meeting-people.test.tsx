// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { type SidePage, SidePanelProvider } from "@yonder/ui-shell";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { MeetingPeople } from "./meeting-people.tsx";

const people = [
	{
		id: "person",
		name: "陈老师",
		entries: [{ id: "event", date: "2026-12-21", title: "确定地点" }],
	},
];
const meetingPersonEntries = vi.fn(async () => ({ items: [{ id: "old", date: "2026-11-12", title: "以前的会面" }] }));
const memoryDays = vi.fn(async () => ({
	items: [
		{
			date: "2026-12-21",
			blocks: [
				{
					type: "stay",
					stay: {
						entries: [
							{
								id: "event",
								title: "确定地点",
								at: "2026-12-21T09:00:00Z",
								body: "改在西门见。",
								people: [],
								sources: [],
								materials: [],
								media: [],
								links: [],
							},
						],
					},
				},
			],
		},
	],
}));
vi.mock("./memory/memory-navigation.ts", () => ({ useSourceNavigation: () => ({ target: vi.fn() }) }));
const query = { data: { relatedPeople: people }, isFetchedAfterMount: true, isError: false };
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useMeeting: () => query,
	usePerson: () => ({ id: "owner" }),
	useMemoryActions: () => ({ remove: {} }),
	useApi: () => ({ memoryDays, meetingPersonEntries }),
}));

function setup() {
	const client = new QueryClient();
	const pages: SidePage[] = [];
	const i18n = createI18n("zh-CN");
	const pane = (children: ReactNode) => (
		<MemoryRouter>
			<QueryClientProvider client={client}>
				<I18nextProvider i18n={i18n}>
					<SidePanelProvider value={{ push: (page) => pages.push(page), back: vi.fn(), open: vi.fn(), close: vi.fn() }}>
						{children}
					</SidePanelProvider>
				</I18nextProvider>
			</QueryClientProvider>
		</MemoryRouter>
	);
	query.data.relatedPeople = people;
	query.isFetchedAfterMount = true;
	query.isError = false;
	return { pane, pages, i18n };
}
test("omits inaccessible people and rechecks access after the recording panel unmounts", () => {
	const { pane, pages, i18n } = setup();
	const empty = { id: "empty", name: "梁老师", entries: [] };
	const view = render(pane(<MeetingPeople id="meeting" people={[empty]} />));
	expect(screen.queryByText("相关人物")).not.toBeInTheDocument();
	view.rerender(pane(<MeetingPeople id="meeting" people={[empty, ...people]} />));
	expect(screen.queryByRole("button", { name: "梁老师" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "陈老师" }));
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
	const body = await screen.findByText("改在西门见。");
	const article = body.closest("article");
	const footer = body.closest(".memory-drawer-body")?.querySelector("aside");
	expect(article).toBeVisible();
	expect(article?.nextElementSibling).toBe(footer);
	expect(footer?.querySelector("time")).toHaveAttribute("datetime", "2026-12-21T09:00:00Z");
	expect(memoryDays).toHaveBeenCalledWith("2026-12-22", undefined, { spans: true });
	query.isError = true;
	view.rerender(pane(pages[0]?.content));
	expect(screen.queryByText("确定地点")).not.toBeInTheDocument();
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
});

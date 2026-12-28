// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { MemoryDay, MemoryEntry, MemorySource } from "@yonder/protocol";
import { ApiError, createMemoryStorage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { SidePanelProvider } from "@yonder/ui-shell";
import { createContext, useContext } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useSideStack } from "../../app/side-panel.tsx";
import { useDetailTabs } from "../../app/use-detail-tabs.ts";
import { BasicMemoryTimeline as MemoryTimeline } from "./memory-timeline.tsx";
import { day, entry, older, today, yesterday } from "./memory-timeline-fixture.ts";
import { storyVisual } from "./timeline/story-icon.tsx";

// Photo bytes come from the authorized attachment cache; this test only checks layout and behaviour.
vi.mock("../../preview/use-attachment-blob.ts", () => ({
	useAttachmentBlob: () => ({
		blob: undefined,
		load: async () => undefined,
		loadCached: async () => undefined,
		loading: false,
		error: false,
		cacheError: false,
	}),
}));
const data = vi.hoisted(() => ({
	query: null as unknown,
	next: vi.fn(),
	refetch: vi.fn(),
	remove: vi.fn(),
	answer: vi.fn(),
	file: null as unknown,
	state: { isPending: false, error: null as Error | null, variables: undefined as string | undefined },
}));
vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	const mutation = (run: (value: string) => void) => () => ({
		mutate: (value: string) => {
			data.state.variables = value;
			run(value);
		},
		isPending: data.state.isPending,
		error: data.state.error,
		variables: data.state.variables,
	});
	return {
		...actual,
		useMemoryDays: () => useContext(LiveDays) ?? data.query,
		useMeeting: () => ({
			isFetchedAfterMount: true,
			data: { id: "session", segments: [{ index: 0, durationMs: 2000 }], batches: [] },
		}),
		usePerson: () => ({ id: "reader" }),
		useApi: () => ({}),
		useData: () => ({ storage }),
		useMemoryFile: () => data.file,
		useMemoryActions: () => ({ remove: mutation(data.remove)(), answer: answerMutation() }),
		useConversations: () => ({ data: { items: [{ id: "c-primary", isPrimary: true }] } }),
		useBot: () => ({ id: "bot-1" }),
	};
});
const LiveDays = createContext<unknown>(null);
const storage = createMemoryStorage();
const answerMutation = () => ({
	mutate: (input: { id: string; answer: { optionId?: string; text?: string } }) => data.answer(input),
	isPending: false,
	isError: false,
	variables: undefined as { id: string; answer: object } | undefined,
});
const pages = (items: MemoryDay[], extra: object = {}) => ({
	data: { pages: [{ items, nextCursor: null }] },
	isError: false,
	isSuccess: true,
	isPending: false,
	error: null,
	hasNextPage: false,
	isFetchingNextPage: false,
	isFetchNextPageError: false,
	fetchNextPage: data.next,
	refetch: data.refetch,
	...extra,
});
let path = "";
function Where() {
	const location = useLocation();
	path = location.pathname;
	return null;
}
function show() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={["/memory"]}>
				<div data-shell-frame>
					<div data-frame-scroll>
						<MemoryTimeline />
						<Where />
					</div>
				</div>
			</MemoryRouter>
		</I18nextProvider>,
	);
}
beforeEach(() => {
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	vi.useFakeTimers({ now: new Date(2026, 10, 16, 15, 40) });
	Element.prototype.scrollIntoView = vi.fn();
	data.query = pages([today, yesterday, older]);
	data.remove.mockReset();
	data.answer.mockReset();
	data.file = { data: undefined, isPending: true, error: null, refetch: vi.fn() };
	data.state = { isPending: false, error: null, variables: undefined };
	path = "";
});
afterEach(() => vi.useRealTimers());

// Keep the shell's actual tab and React node mounted through each query update.
function OpenTimeline({ id, multiple }: { id: string; multiple: boolean }) {
	const layers = useDetailTabs(multiple, "reader", "/memory/timeline", false, undefined);
	const { side } = useSideStack({
		layers,
		personId: "reader",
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
	return (
		<SidePanelProvider value={layers.controls}>
			<MemoryTimeline initialEntry={id} />
			{side.tabs.map((tab) =>
				tab.pages.map((page) => (
					<aside key={page.key} data-testid={page.key}>
						<h1>{page.title}</h1>
						{page.content}
					</aside>
				)),
			)}
		</SidePanelProvider>
	);
}
function openPanel(item: MemoryEntry, multiple = true) {
	const i18n = createI18n("en");
	const view = (query: unknown) => (
		<I18nextProvider i18n={i18n}>
			<MemoryRouter initialEntries={["/memory/timeline"]}>
				<LiveDays value={query}>
					<OpenTimeline id={item.id} multiple={multiple} />
				</LiveDays>
			</MemoryRouter>
		</I18nextProvider>
	);
	const list = (current?: MemoryEntry) =>
		pages([
			day(today.date, [
				{ type: "entry", entry: entry("other", "note", "Unrelated item") },
				...(current ? [{ type: "entry" as const, entry: current }] : []),
			]),
		]);
	const mounted = render(view(list(item)));
	const update = (query: unknown) => mounted.rerender(view(query));
	const panel = screen.getByTestId(`timeline:${item.id}`);
	return { panel, update, list };
}

test.each([true, false])(
	"an open timeline detail drops withdrawn text, playback and citations and restores the same card (multiple tabs: %s)",
	(multiple) => {
		const message = (suffix: string): MemorySource => ({
			kind: "source",
			origin: "wechat",
			title: "Message",
			count: 1,
			target: null,
			reference: { threadId: `wx_${"a".repeat(24)}`, messageId: `mev_${suffix.repeat(26)}` },
			messageAt: `${today.date}T01:00:00Z`,
			messageExcerpt: `Reply ${suffix}`,
			messageDirection: "incoming",
		});
		const messages = [message("1"), message("2")];
		const item = {
			...entry("details", "note", "Edited title", {
				at: today.date,
				text: "Meeting recap",
				sources: [{ kind: "meeting", title: "Workshop", meetingId: "session", count: 1, target: null }, ...messages],
			}),
			updatedAt: "2026-11-16T01:00:00Z",
		};
		const { panel, update, list } = openPanel(item, multiple);
		expect(panel).toHaveTextContent("Meeting recap");
		expect(panel).toHaveTextContent("Workshop");
		expect(panel.querySelector(".recording-audio-play")).toBeVisible();
		const retained = { ...item, text: null, sources: messages };
		update(list(retained));
		expect(panel).not.toHaveTextContent(/Meeting recap|Workshop/);
		expect(panel.querySelector(".recording-audio-play")).toBeNull();
		const links = panel.querySelectorAll<HTMLButtonElement>(".memory-sources button");
		expect(links).toHaveLength(2);
		fireEvent.click(links[0] as HTMLButtonElement);
		expect(screen.getByRole("dialog")).toHaveTextContent("Reply 1");
		expect(screen.getByRole("dialog")).toHaveTextContent("Reply 2");
		update(list({ ...retained, sources: messages.slice(1) }));
		expect(screen.queryByRole("dialog")).toBeNull();
		update(list(item));
		expect(panel).toHaveTextContent("Meeting recap");
		expect(panel.querySelector(".recording-audio-play")).toBeVisible();
		expect(screen.getByText("Unrelated item")).toBeVisible();
		expect(panel).toBeInTheDocument();
	},
);

test("a side tab follows title changes and waits for a settled page before closing just that missing record", () => {
	const item = entry("selected", "note", "Original heading", { text: "Old summary" });
	const { panel, update, list } = openPanel(item);
	expect(within(panel).getByRole("heading", { name: item.title })).toBeVisible();
	update({ ...list(), isFetching: true, isFetchingNextPage: true, hasNextPage: true });
	expect(panel).not.toHaveTextContent("Old summary");
	update({ ...list(), data: undefined, isPending: true, isSuccess: false });
	expect(panel).toBeInTheDocument();
	update(list({ ...item, title: "New heading" }));
	expect(within(panel).getByRole("heading", { name: "New heading" })).toBeVisible();
	expect(panel).toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Unrelated item" }));
	update(list());
	expect(panel).not.toBeInTheDocument();
	expect(screen.queryByText("New heading")).toBeNull();
	expect(screen.getByTestId("timeline:other")).toBeVisible();
});

test("a failed older page preserves the loaded card while a denied timeline releases its cached content", () => {
	const item = entry("current", "note", "Current heading", { text: "Current summary" });
	const { panel, update, list } = openPanel(item);
	const failure = {
		...list(item),
		isError: true,
		isSuccess: false,
		error: new ApiError({ code: "forbidden", status: 403, message: "forbidden" }),
	};
	update({ ...failure, isFetchNextPageError: true });
	expect(panel).toBeInTheDocument();
	expect(panel).toHaveTextContent("Current summary");
	update({ ...failure, error: new Error("network down") });
	expect(panel).toBeInTheDocument();
	expect(panel).toHaveTextContent("Current summary");
	update(failure);
	expect(panel).not.toBeInTheDocument();
	expect(screen.queryByText("Current heading")).toBeNull();
	expect(screen.queryByText("Current summary")).toBeNull();
});

test("a calendar-only memory keeps its day in the timeline, story and detail without implying a time", () => {
	vi.setSystemTime(new Date(2026, 10, 16, 1));
	const item = entry("draft", "note", "Finished a draft", {
		at: today.date,
		tags: ["主线:Work", "天气:上午有雪"],
		weight: 3,
		links: [{ label: "next", entryId: "review", date: today.date }],
	});
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: item },
			{ type: "entry", entry: entry("review", "note", "Reviewed the draft") },
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-draft") as HTMLElement;
	expect.soft(card).not.toHaveAttribute("data-upcoming");
	expect.soft(card.querySelector(".tl-at, .tl-sky, .tl-next, .tl-snow")).toBeNull();
	expect(document.getElementById("memory-entry-review")).toHaveAttribute("data-upcoming", "true");
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	expect(document.querySelector(".memory-story-node")).toHaveAttribute("data-date", today.date);
	fireEvent.click(screen.getByRole("button", { name: "Work" }));
	fireEvent.click(screen.getByRole("button", { name: item.title }));
	expect(document.querySelector(".memory-drawer-meta time")?.textContent).toBe("Nov 16, 2026");
});

test("a date-only quote preview never presents UTC midnight as the message time", () => {
	const quote = { source: "Notes", text: "Try again" };
	const item = entry("quote", "note", "A reminder", { at: today.date, quote });
	data.query = pages([day(today.date, [{ type: "entry", entry: item }])]);
	show();
	fireEvent.click(screen.getByRole("button", { name: /Notes/ }));
	expect(screen.getByRole("dialog").querySelector("time")?.textContent).toBe("Timeline · November 16, 2026");
});

test("days and their entries run from oldest to newest with today at the bottom", () => {
	show();
	const order = [...document.querySelectorAll("[data-day]")].map((section) => section.getAttribute("data-day"));
	expect(order).toEqual(["2026-11-08", "2026-11-15", "2026-11-16"]);
	expect(screen.getByText("6,180 steps")).toBeVisible();
	const todaySection = screen.getByRole("region", { name: /Today/ });
	expect(within(todaySection).getByText("Office")).toBeVisible();
	expect(within(todaySection).getByText("Wensan Road, since 13:02, still here")).toBeVisible();
	const now = within(todaySection).getByText("Now 15:40");
	const reading = document.getElementById("memory-entry-reading") as HTMLElement;
	const plan = document.getElementById("memory-entry-plan") as HTMLElement;
	const wake = document.getElementById("memory-entry-wake") as HTMLElement;
	expect(now).toBeVisible();
	expect(reading).toHaveClass("memory-upcoming");
	expect(wake.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(plan.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(now.compareDocumentPosition(reading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(document.getElementById("memory-entry-plan")).toHaveAttribute("data-size", "note");
	expect(document.getElementById("memory-entry-plan")).toHaveAttribute("data-kind", "doc");
	expect(screen.getByText("Yonder")).toBeVisible();
	// Private is the default and is not marked on a card (24 第三节).
	expect(
		within(document.getElementById("memory-entry-plan") as HTMLElement).queryByRole("img", { name: "Private" }),
	).toBeNull();
	expect(document.getElementById("memory-entry-market")).toHaveAttribute("data-size", "moment");
	expect(screen.getByText("Liangzhu Arts Centre")).toBeVisible();
	expect(screen.queryByText("Zhou")).toBeNull();
});

test("a day interleaves named stays and ordinary entries by start time regardless of response order", () => {
	const stay = (id: string, hour: string) => ({
		type: "stay" as const,
		stay: {
			id,
			place: id,
			area: null,
			title: id,
			text: null,
			startsAt: `${today.date}T${hour}:00:00`,
			endsAt: null,
			entries: [],
		},
	});
	data.query = pages([
		day(today.date, [
			stay("library", "14"),
			stay("market", "11"),
			{ type: "entry", entry: entry("walk", "line", "Walk", { at: `${today.date}T09:00:00` }) },
		]),
	]);
	show();
	expect([...document.querySelectorAll(".tl-card")].map((card) => card.id)).toEqual([
		"memory-entry-walk",
		"memory-entry-market",
		"memory-entry-library",
	]);
});

test("an entry opens in place like an accordion, one at a time", () => {
	show();
	const plan = within(document.getElementById("memory-entry-plan") as HTMLElement).getByRole("button", {
		name: /Rewrote the timeline plan/,
	});
	const market = within(document.getElementById("memory-entry-market") as HTMLElement).getByRole("button", {
		name: /indie makers/,
	});
	expect(plan).toHaveAttribute("aria-expanded", "false");
	fireEvent.click(plan);
	expect(plan).toHaveAttribute("aria-expanded", "true");
	expect(
		within(document.getElementById("memory-drawer-plan") as HTMLElement).getByText("timeline-v4.md"),
	).toBeVisible();
	fireEvent.click(market);
	expect(market).toHaveAttribute("aria-expanded", "true");
	expect(plan).toHaveAttribute("aria-expanded", "false");
	expect(screen.getByText("Demoed Yonder nine times.")).toBeVisible();
	expect(
		within(document.getElementById("memory-drawer-market") as HTMLElement).getByRole("button", { name: "p1.jpg" }),
	).toBeVisible();
	// A one-line entry with nothing behind it is plain text, not a button.
	expect(within(document.getElementById("memory-entry-wake") as HTMLElement).queryByRole("button")).toBeNull();
});

test("an opened entry shows the organized body and where it came from", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	expect(
		screen.getByText("Four sizes by how much a thing matters, from a single line to a photo mosaic."),
	).toBeVisible();
	const drawer = document.getElementById("memory-drawer-plan") as HTMLElement;
	expect(within(drawer).getByText("Yonder Bot")).toBeVisible();
	expect(within(drawer).getByText("Messages: 12")).toBeVisible();
	expect(within(drawer).getByText("Weekly review")).toBeVisible();
	// An empty title falls back to the kind's own label.
	expect(within(drawer).getByText("Task")).toBeVisible();
	// Only a source with a target is a button.
	expect(within(drawer).getByRole("button", { name: /Yonder Bot/ })).toBeEnabled();
	expect(within(drawer).queryByRole("button", { name: /Weekly review/ })).toBeNull();
});

test("a chat source opens its conversation, the primary one by its main address", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	const drawer = document.getElementById("memory-drawer-plan") as HTMLElement;
	fireEvent.click(within(drawer).getByRole("button", { name: /Yonder Bot/ }));
	expect(path).toBe("/messages/main");
});

test("a task source opens the tasks list", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	fireEvent.click(screen.getByRole("button", { name: "Task" }));
	expect(path).toBe("/tasks");
});

test("delete needs a second tap within four seconds and calls the mutation", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	const button = screen.getByRole("menuitem", { name: "Delete" });
	fireEvent.click(button);
	expect(data.remove).not.toHaveBeenCalled();
	const confirm = screen.getByRole("button", { name: "Confirm delete" });
	expect(confirm).toHaveClass("memory-delete-armed");
	fireEvent.click(confirm);
	expect(data.remove).toHaveBeenCalledWith("plan");
});

test("the confirmation lapses after four seconds", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
	expect(screen.getByRole("button", { name: "Confirm delete" })).toBeVisible();
	act(() => vi.advanceTimersByTime(4000));
	expect(screen.getByRole("button", { name: "More" })).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "More" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
	expect(data.remove).not.toHaveBeenCalled();
});

test("a failed delete shows the reason, in the reader's language, inline", () => {
	data.state = {
		isPending: false,
		error: new ApiError({ code: "not_found", status: 404, message: "missing" }),
		variables: "plan",
	};
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	// The coded failure reads its sentence; the developer message never reaches the screen.
	const alert = within(document.getElementById("memory-drawer-plan") as HTMLElement).getByRole("alert");
	expect(alert).toHaveTextContent("Not found.");
	expect(alert).not.toHaveTextContent("missing");
});

test("a failed delete without an error code shows the localized fallback and hides technical details", () => {
	data.state = { isPending: false, error: new Error("network down"), variables: "plan" };
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	const alert = within(document.getElementById("memory-drawer-plan") as HTMLElement).getByRole("alert");
	expect(alert).toHaveTextContent("Could not complete. Try again.");
	expect(alert).not.toHaveTextContent("network down");
});

test("a link inside an opened entry jumps to the entry it continues and opens it", () => {
	show();
	fireEvent.click(screen.getByRole("button", { name: /Rewrote the timeline plan/ }));
	fireEvent.click(screen.getByRole("button", { name: "Picked up from Wednesday" }));
	const target = document.getElementById("memory-entry-followups") as HTMLElement;
	expect(target.scrollIntoView).toHaveBeenCalled();
	expect(target).toHaveClass("memory-flash", "memory-open");
});

test("one-line entries of older days are quiet grey lines, shown without folding", () => {
	show();
	const line = screen.getByRole("button", { name: "Fixed the demo on the train" });
	expect(line).toBeVisible();
	expect(line.closest(".tl-quiet")).not.toBeNull();
});

test("a failed load shows the server's reason and a retry", () => {
	data.query = {
		...pages([]),
		isError: true,
		isSuccess: false,
		data: undefined,
		error: new ApiError({ code: "not_found", status: 404, message: "missing" }),
	};
	show();
	const alert = screen.getByRole("alert");
	expect(alert).toHaveTextContent("The timeline did not load");
	expect(document.querySelector(".tl-now")).toBeNull();
	expect(alert).toHaveTextContent("Not found.");
	fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
	expect(data.refetch).toHaveBeenCalled();
});

test("an empty timeline shows the local clock without inventing a summary or event", () => {
	data.query = pages([]);
	show();
	const current = within(screen.getByRole("region", { name: /Today.*November 16/ }));
	expect(current.getByText("No summary yet")).toBeVisible();
	expect(current.getByText("Now 15:40")).toBeVisible();
	act(() => vi.advanceTimersByTime(60_000));
	expect(current.getByText("Now 15:41")).toBeVisible();
	expect(document.querySelector(".tl-card, .tl-day-summary")).toBeNull();
});

test("today's partial summary is shown once after the latest entry and never repeated inside a story", () => {
	const path = `/digests/day/${today.date}.md`;
	const item = entry("work", "note", "I met with the printer", { tags: ["主线:Design"] });
	data.query = pages([day(today.date, [{ type: "entry", entry: item }], { digestPath: path })]);
	data.file = {
		data: { path, content: "# Today\nWe agreed on blue. I sent the proof. More notes.\n\n## Later\nA second visit." },
	};
	show();
	const now = screen.getByText("Now 15:40");
	expect(screen.getByText(item.title).compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	expect(screen.getByText("We agreed on blue. I sent the proof.")).toBeVisible();
	const summary = screen.getByRole("button", { name: "Summary so far · We agreed on blue. I sent the proof." });
	expect(screen.queryByText(/More notes|A second visit/)).toBeNull();
	fireEvent.click(summary);
	expect(screen.getByText(/A second visit/)).toBeVisible();
	fireEvent.click(summary);
	expect(document.querySelectorAll(".tl-day-head")).toHaveLength(1);
	expect(screen.queryByText("No summary yet")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	fireEvent.click(screen.getByRole("button", { name: "Design" }));
	expect(screen.getByText(item.title)).toBeVisible();
	expect(document.querySelector(".tl-now, .tl-day-summary")).toBeNull();
});

test("today's failure leaves the previous summary readable", () => {
	const path = `/digests/day/${today.date}.md`;
	data.query = pages([day(today.date, [], { digestPath: path, state: "failed", failure: "Unable to finish." })]);
	data.file = { data: { path, content: "Morning recap." } };
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Unable to finish.");
	expect(screen.getByText("Morning recap.")).toBeVisible();
	expect(screen.queryByText("No summary yet")).toBeNull();
});

test("the clock rolls into a new day and drops days without records", () => {
	vi.setSystemTime(new Date(2026, 10, 16, 23, 59, 59));
	data.query = pages([
		day(today.date, [{ type: "entry", entry: entry("plan-pending", "line", "Planned task", { deletable: false }) }]),
		day("2026-11-14", []),
		older,
	]);
	show();
	expect(screen.getByText("Planned task")).toBeVisible();
	expect(document.getElementById("memory-day-2026-11-14")).toBeNull();
	act(() => vi.advanceTimersByTime(1000));
	expect(data.refetch).toHaveBeenCalled();
	expect(screen.getByRole("region", { name: /Today.*November 17/ })).toBeVisible();
	expect(screen.getByText("Now 00:00")).toBeVisible();
	expect(document.getElementById(`memory-day-${today.date}`)).toBeNull();
	expect(screen.getByRole("button", { name: /AI turned both meetings into a follow-up list/ })).toBeVisible();
});

test("no placeholder day between real history, daily totals and a pending empty today", () => {
	data.query = pages([
		day(today.date, [], { state: "organizing" }),
		older,
		day("2026-11-09", []),
		day("2026-11-12", [], { digest: { steps: 1440, places: 0, photos: 0 } }),
	]);
	show();
	expect([...document.querySelectorAll("[data-day]")].map((section) => section.getAttribute("data-day"))).toEqual([
		"2026-11-08",
		"2026-11-12",
		today.date,
	]);
	expect(screen.getByText("1,440 steps")).toBeVisible();
	expect(screen.getByText("Organizing")).toBeVisible();
	expect(screen.queryByText("No summary yet")).toBeNull();
});

test("stories expose every tagged moment while their detail can focus on highlights", () => {
	const work = "主线:Work";
	const key = entry("key", "note", "I signed the contract", {
		tags: [work, "主线：Travel", work],
		weight: 3,
		body: "The final amount",
	});
	const recent = entry("recent", "line", "I filed the paperwork", { tags: [work] });
	const untagged = entry("other", "line", "Work without a story", { tags: ["Work"] });
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: recent },
			{ type: "entry", entry: untagged },
		]),
		day(yesterday.date, [{ type: "entry", entry: key }]),
	]);
	show();
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	expect(screen.getByRole("button", { name: "Travel" })).toBeVisible();
	const workRow = document.querySelector('.memory-story-row[data-story="Work"]') as HTMLElement;
	const nodes = [...workRow.querySelectorAll<HTMLButtonElement>(".memory-story-node")];
	expect(nodes.map((node) => node.dataset.eventId)).toEqual(["key", "recent"]);
	expect(nodes[0]).toHaveAccessibleName(/I signed the contract/);
	expect(nodes[0]).toHaveAttribute("data-weight", "3");
	expect(nodes[1]).toHaveAttribute("data-date", today.date);
	expect(screen.queryByRole("button", { name: "Highlights only" })).toBeNull();
	fireEvent.click(within(workRow).getByRole("button", { name: "Work" }));
	expect(screen.queryByText(recent.title)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show all 2 events" }));
	expect(screen.getByText(recent.title)).toBeVisible();
	expect(screen.queryByText(untagged.title)).toBeNull();
	expect([...document.querySelectorAll("[data-day]")].map((d) => d.getAttribute("data-day"))).toEqual([
		yesterday.date,
		today.date,
	]);
	fireEvent.click(screen.getByRole("button", { name: "Highlights only" }));
	expect(screen.queryByText(recent.title)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: key.title }));
	expect(screen.getByText("The final amount")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "All stories" }));
	fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
	expect(screen.getByText(untagged.title)).toBeVisible();
});

test("one original moment on two tracks shares focus and opens the selected story at that moment", () => {
	const key = entry("print", "note", "I printed the chart", { tags: ["主线:Sky atlas"], weight: 3 });
	const common = entry("shared", "note", "I compared the two charts", {
		tags: ["主线:Sky atlas", "主线：Sky atlas", "主线:Field notes"],
		weight: 2,
	});
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: key },
			{ type: "entry", entry: common },
			{ type: "entry", entry: entry("walk", "line", "I walked home", { tags: ["主线:Exercise"] }) },
		]),
	]);
	show();
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	const copies = document.querySelectorAll<HTMLButtonElement>('[data-event-id="shared"]');
	expect(copies).toHaveLength(2);
	const nodes = document.querySelectorAll<HTMLButtonElement>(".memory-story-node");
	// The two copies align. The unrelated same-day walk gets its own slot.
	expect(new Set([...nodes].map((node) => node.style.left)).size).toBe(3);
	const point = document.querySelector(
		'.memory-story-row[data-story="Sky atlas"] [data-event-id="shared"]',
	) as HTMLButtonElement;
	fireEvent.focus(point);
	expect(screen.getByRole("tooltip")).toHaveTextContent(common.title);
	for (const node of copies) {
		expect(node).toHaveAttribute("data-active");
		expect(node.style.left).toBe(point.style.left);
	}
	fireEvent.keyDown(point, { key: "Escape" });
	expect(screen.queryByRole("tooltip")).toBeNull();
	fireEvent.focus(point);
	fireEvent.blur(point);
	expect(screen.queryByRole("tooltip")).toBeNull();
	fireEvent.click(point);
	expect(screen.getByRole("heading", { name: "Sky atlas" })).toBeVisible();
	expect(screen.getAllByText(common.title)).toHaveLength(1);
	expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
		document.getElementById("memory-entry-shared"),
	);
});

function rotatingStories() {
	const portrait = Object.assign(new EventTarget(), { matches: true });
	const other = Object.assign(new EventTarget(), { matches: false });
	vi.stubGlobal("matchMedia", (query: string) => (query.includes("orientation: portrait") ? portrait : other));
	const tags = ["主线:Work", "主线:Travel"];
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: entry("another", "note", "At the station", { tags }) },
			{ type: "entry", entry: entry("shared", "note", "At the station", { tags }) },
		]),
	]);
	show();
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	const point = () => document.querySelector('[data-story="Work"] [data-event-id="shared"]') as HTMLButtonElement;
	function rotate() {
		act(() => {
			portrait.matches = !portrait.matches;
			portrait.dispatchEvent(new Event("change"));
		});
		return portrait.matches ? ".memory-stories-vertical" : ".memory-stories-horizontal";
	}
	return { point, rotate };
}

test("rotating stories preserves keyboard focus and preview on the same track and event", ({ onTestFinished }) => {
	onTestFinished(() => void vi.unstubAllGlobals());
	const { point, rotate } = rotatingStories();
	const hitTest = document.elementFromPoint;
	document.elementFromPoint = point;
	onTestFinished(() => {
		document.elementFromPoint = hitTest;
	});
	act(() => point().focus());
	expect(point()).toHaveFocus();
	expect(point()).toHaveAttribute("data-active");
	for (let turn = 0; turn < 2; turn++) {
		expect(document.querySelector(rotate())).toBeTruthy();
		// Positioning the new layout at its latest event can dispatch scroll after focus.
		fireEvent.scroll(point().closest("[data-frame-scroll]") as HTMLElement);
		expect(point()).toHaveFocus();
		expect(point()).toHaveAttribute("data-active");
		expect(point()).toHaveAttribute("data-date", today.date);
		expect(screen.getByRole("tooltip")).toHaveTextContent("At the station");
		expect(document.querySelector('[data-event-id="another"][data-active]')).toBeNull();
	}
	document.elementFromPoint = () => document.body;
	rotate();
	expect(point()).not.toHaveFocus();
	expect(screen.queryByRole("tooltip")).toBeNull();
});

test("rotation reveals a node behind the composer before focusing", ({ onTestFinished }) => {
	onTestFinished(() => void vi.unstubAllGlobals());
	const { point, rotate } = rotatingStories();
	const originalHit = document.elementFromPoint;
	const originalScroll = Element.prototype.scrollIntoView;
	const composer = document.createElement("div");
	let revealed: Element | undefined;
	document.elementFromPoint = () => (revealed === point() ? point() : composer);
	Element.prototype.scrollIntoView = function () {
		revealed = this;
	};
	onTestFinished(() => {
		document.elementFromPoint = originalHit;
		Element.prototype.scrollIntoView = originalScroll;
	});
	act(() => point().focus());
	rotate();
	expect(revealed).toBe(point());
	act(() => vi.advanceTimersByTime(20));
	expect(point()).toHaveFocus();
	expect(point()).toHaveAttribute("data-active");
});

test("rotating stories respects dismissed previews, moved focus and story navigation", ({ onTestFinished }) => {
	onTestFinished(() => void vi.unstubAllGlobals());
	const { point, rotate } = rotatingStories();
	act(() => point().focus());
	fireEvent.keyDown(point(), { key: "Escape" });
	rotate();
	expect(screen.queryByRole("tooltip")).toBeNull();
	act(() => point().focus());
	vi.spyOn(point(), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50));
	fireEvent.scroll(point().closest("[data-frame-scroll]") as HTMLElement);
	expect(screen.queryByRole("tooltip")).toBeNull();
	rotate();
	expect(screen.queryByRole("tooltip")).toBeNull();
	act(() => point().focus());
	const timeline = screen.getByRole("button", { name: "Timeline" });
	act(() => timeline.focus());
	fireEvent.mouseEnter(point());
	rotate();
	expect(timeline).toHaveFocus();
	expect(screen.queryByRole("tooltip")).toBeNull();
	act(() => point().focus());
	fireEvent.click(point());
	rotate();
	expect(screen.getByRole("heading", { name: "Work" })).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "All stories" }));
	expect(point()).not.toHaveFocus();
	expect(screen.queryByRole("tooltip")).toBeNull();
});

test("rotating stories never substitutes a different track for a missing node", ({ onTestFinished }) => {
	onTestFinished(() => void vi.unstubAllGlobals());
	const { point, rotate } = rotatingStories();
	act(() => point().focus());
	const original = data.query;
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: entry("another", "note", "At the station", { tags: ["主线:Work"] }) },
			{ type: "entry", entry: entry("shared", "note", "At the station", { tags: ["主线:Travel"] }) },
		]),
	]);
	rotate();
	expect(point()).toBeNull();
	expect(document.querySelector(".memory-story-node:focus")).toBeNull();
	data.query = original;
	rotate();
	expect(point()).not.toHaveFocus();
	expect(screen.queryByRole("tooltip")).toBeNull();
});

test("a dense day keeps each original id on all its custom tracks", () => {
	const tracks = Array.from({ length: 7 }, (_, i) => `主线:Collection ${i}`);
	const entries = Array.from({ length: 16 }, (_, i) =>
		entry(`sample-${i}`, "line", `I catalogued item ${i}`, {
			at: new Date(2026, 10, 16, 9, i).toISOString(),
			tags: i === 0 ? tracks : tracks.slice(0, 1),
		}),
	);
	data.query = pages([
		day(
			today.date,
			entries.map((item) => ({ type: "entry", entry: item })),
		),
	]);
	show();
	fireEvent.click(screen.getByRole("button", { name: "Life stories" }));
	expect(document.querySelectorAll(".memory-story-name")).toHaveLength(7);
	const row = document.querySelector('.memory-story-row[data-story="Collection 0"]') as HTMLElement;
	const nodes = [...row.querySelectorAll<HTMLButtonElement>(".memory-story-node")];
	expect(nodes.map((node) => node.dataset.eventId)).toEqual(entries.map((item) => item.id));
	expect(new Set(nodes.map((node) => node.style.left)).size).toBe(entries.length);
});

test("story visuals follow the label in both languages and stay stable for custom themes", () => {
	const labels = [
		["成长", "Personal growth"],
		["研发", "R&D"],
		["融资", "Fundraising"],
		["生活", "Daily life"],
		["情感", "Relationships"],
	] as const;
	for (const [zh, en] of labels) expect(storyVisual(zh)).toEqual(storyVisual(en));
	expect(new Set(labels.map(([name]) => storyVisual(name).color)).size).toBe(labels.length);
	expect(storyVisual("  Sky atlas ")).toEqual(storyVisual("sky atlas"));
	expect(storyVisual("Sky atlas").Icon).not.toBe(storyVisual("Growth").Icon);
});

test("a tagged recording step retains the full stay in its story", () => {
	const source = structuredClone(today);
	const span = source.blocks.find((block) => block.type === "stay");
	if (span?.type !== "stay" || !span.stay.entries[0]) throw new Error("missing stay");
	span.stay.entries[0].tags = ["主线:Fieldwork", "主线:Travel"];
	span.stay.title = "I attended the forum at Meiling Hall";
	data.query = pages([source]);
	show();
	const link = screen.getByRole("button", { name: "Fieldwork" });
	expect(link.closest(".tl-span-body")).toHaveTextContent("Sat through the keynote");
	expect(link).toHaveTextContent("#Fieldwork");
	expect(screen.queryByText("Meiling Hall")).toBeNull();
	expect(screen.getByText(span.stay.title).closest("h3")).toHaveTextContent("08:30–12:05");
	fireEvent.click(link);
	expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
		document.getElementById("memory-entry-forum"),
	);
	expect(document.getElementById("memory-entry-forum")).toBeVisible();
	expect(screen.queryByText("Got into the hall")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show 5 moments" }));
	expect(screen.getByText("Got into the hall")).toBeVisible();
	expect(screen.queryByText("6,180 steps")).toBeNull();
});

test("one event links its stories without adding duplicate nodes or repeating the active story", () => {
	const common = entry("both", "note", "We reviewed the new contract", {
		tags: ["主线:Design", "主线：Design", "主线:Sales"],
		text: "We agreed on the last change.",
		place: "Design Studio",
	});
	const major = entry("major", "note", "We shipped the new design", { tags: ["主线:Design"], weight: 3 });
	data.query = pages([
		day(today.date, [
			{ type: "entry", entry: common },
			{ type: "entry", entry: major },
		]),
	]);
	show();
	const shared = () => within(document.getElementById("memory-entry-both") as HTMLElement);
	const prose = shared().getByText("We agreed on the last change.");
	expect(prose).toContainElement(shared().getByText("Design Studio"));
	expect(prose).toContainElement(shared().getByRole("button", { name: "Sales" }));
	expect(document.querySelector(".tl-event-head button button")).toBeNull();
	expect(document.querySelector("#memory-entry-major .tl-event-head > .memory-story-link")).toBeVisible();
	expect(shared().getByRole("button", { name: "Sales" })).toBeVisible();
	fireEvent.click(shared().getByRole("button", { name: "Design" }));
	expect(screen.getByRole("heading", { name: "Design" })).toBeVisible();
	expect(shared().queryByRole("button", { name: "Design" })).toBeNull();
	expect(screen.getAllByText(common.title)).toHaveLength(1);
	fireEvent.click(shared().getByRole("button", { name: "Sales" }));
	expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
		document.getElementById("memory-entry-both"),
	);
	expect(screen.getByRole("heading", { name: "Sales" })).toBeVisible();
	expect(screen.queryByText(major.title)).toBeNull();
});

test("explicit origins identify a message, a post and a mail without inventing external navigation", () => {
	const item = entry("research", "note", "Reviewed the invitations", {
		sources: [
			{ kind: "source", origin: "qq-mail", title: "Guest list", count: 1, target: null },
			{ kind: "source", origin: "wechat-moments", title: "Group picture", count: 1, target: null },
			{
				kind: "chat",
				origin: "wechat",
				title: "Guests",
				count: 1,
				target: { type: "conversation", conversationId: "invitation", messageId: "m1" },
			},
		],
	});
	data.query = pages([day(today.date, [{ type: "entry", entry: item }])]);
	show();
	const card = within(document.getElementById("memory-entry-research") as HTMLElement);
	expect(card.getByRole("img", { name: "QQ Mail" })).toHaveAttribute("src", expect.stringContaining("qq-mail.png"));
	expect(card.getByRole("img", { name: "WeChat Moments" })).toHaveAttribute(
		"src",
		expect.stringContaining("wechat.png"),
	);
	expect(card.getByText("WeChat Moments · Group picture")).toBeVisible();
	expect(card.queryByRole("link")).toBeNull();
	fireEvent.click(card.getByRole("button", { name: /Guests/ }));
	expect(path).toBe("/messages/invitation");
	fireEvent.click(card.getByRole("button", { name: item.title }));
	const drawer = within(document.getElementById("memory-drawer-research") as HTMLElement);
	expect(drawer.getByRole("img", { name: "QQ Mail" })).toBeVisible();
	expect(drawer.getByText("Guest list")).toBeVisible();
	expect(drawer.queryByRole("button", { name: /Guest list/ })).toBeNull();
	expect(drawer.getByRole("img", { name: "WeChat Moments" })).toBeVisible();
});

test("ordinary conversation links survive with no inferred brand and a linked document stays available", () => {
	const item = entry("planning", "note", "Discussed WeChat and QQ Mail", {
		sources: [
			{
				kind: "chat",
				title: "WeChat",
				count: 1,
				target: { type: "conversation", conversationId: "discussion", messageId: "m1" },
			},
		],
		materials: [
			{ id: "file", label: "Notes", kind: "doc", detail: null, attachment: null, url: "https://example.com/notes" },
		],
	});
	data.query = pages([day(today.date, [{ type: "entry", entry: item }])]);
	show();
	const card = within(document.getElementById("memory-entry-planning") as HTMLElement);
	expect(card.queryByRole("img")).toBeNull();
	expect(card.getByRole("link", { name: "Notes" })).toHaveAttribute("href", "https://example.com/notes");
	fireEvent.click(card.getByRole("button", { name: /WeChat$/ }));
	expect(path).toBe("/messages/discussion");
});

test("only confirmed coordinates open a map and the timeline never embeds a remote map", () => {
	const items = [
		entry("coords", "note", "Met in the Park", { place: "Park", location: { lat: 30.2, lng: 120.1 } }),
		entry("invalid", "note", "Visited", { place: "Studio", location: { lat: 100, lng: 120.1 } }),
		entry("named", "note", "Planned", { place: "Library" }),
		entry("private", "note", "Private", {
			visibility: "secret",
			place: "Balcony",
			location: { lat: 30.3, lng: 120.2 },
		}),
	];
	data.query = pages([
		day(
			today.date,
			items.map((item) => ({ type: "entry", entry: item })),
		),
	]);
	show();
	const links = screen.getAllByRole("link", { name: /Apple Maps/ });
	expect(links).toHaveLength(1);
	expect(links[0]).toHaveTextContent("Near Park");
	expect(links[0]).toHaveAttribute("href", "https://maps.apple.com/?ll=30.2,120.1&q=30.2,120.1");
	expect(links[0]).toHaveAttribute("rel", "noreferrer noopener");
	expect(document.querySelector('iframe, img[src*="maps.apple.com"]')).toBeNull();
	expect(screen.getByText("Library")).toBeVisible();
	expect(screen.getByText("Studio")).toBeVisible();
});

test("two distinct versions are openable before expansion, extras open in detail and photo originals appear once", () => {
	const image = { id: "cover", kind: "image" as const, name: "cover.jpg", mimeType: "image/jpeg", size: 1 };
	const file = (id: string, version: string) => ({
		id,
		kind: "doc" as const,
		label: `Plan ${version}`,
		detail: null,
		attachment: null,
		url: `https://example.com/${version}`,
	});
	const item = entry("versions", "note", "Updated the proposal", {
		media: [{ attachment: image, durationMs: null }],
		mediaCount: 1,
		materials: [
			{ id: "picture", kind: "photo", label: "Duplicate cover", detail: null, attachment: image, url: null },
			file("v1", "v1"),
			file("duplicate", "v1"),
			file("v2", "v2"),
			file("v3", "v3"),
		],
	});
	data.query = pages([day(today.date, [{ type: "entry", entry: item }])]);
	show();
	const card = within(document.getElementById("memory-entry-versions") as HTMLElement);
	for (const version of ["v1", "v2"])
		expect(card.getByRole("link", { name: `Plan ${version}` })).toHaveAttribute(
			"href",
			`https://example.com/${version}`,
		);
	expect(card.queryByText("Duplicate cover")).toBeNull();
	expect(card.queryByText("Plan v3")).toBeNull();
	fireEvent.click(card.getByRole("button", { name: "1 more file" }));
	const drawer = within(document.getElementById("memory-drawer-versions") as HTMLElement);
	expect(drawer.queryByText("Duplicate cover")).toBeNull();
	expect(drawer.getAllByRole("link")).toHaveLength(3);
	expect(drawer.getByRole("link", { name: "Plan v3" })).toHaveAttribute("href", "https://example.com/v3");
});

// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { MemoryDay } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { digestLead, digestPreview } from "./memory-day-summary.tsx";
import { BasicMemoryTimeline as MemoryTimeline } from "./memory-timeline.tsx";
import { day, entry, older, today, yesterday } from "./memory-timeline-fixture.ts";
import { summaryRange } from "./timeline/timeline-bands.tsx";

// Round three's four new drawings (DESIGN §4): span cards, quotes, question rows and the week summary.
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
	const remove = () => ({
		mutate: (value: string) => {
			data.state.variables = value;
			data.remove(value);
		},
		isPending: data.state.isPending,
		error: data.state.error,
		variables: data.state.variables,
	});
	return {
		...actual,
		useMemoryDays: () => data.query,
		useMemoryFile: () => data.file,
		useMemoryActions: () => ({
			remove: remove(),
			answer: {
				mutate: (input: { id: string; answer: { optionId?: string; text?: string } }) => data.answer(input),
				isPending: false,
				isError: false,
				variables: undefined,
			},
		}),
		useConversations: () => ({ data: { items: [{ id: "c-primary", isPrimary: true }] } }),
		useBot: () => ({ id: "bot-1" }),
	};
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
function show(initialEntry?: string) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={["/memory"]}>
				<div data-shell-frame>
					<div data-frame-scroll>
						<MemoryTimeline initialEntry={initialEntry} />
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
});

/** A day built from fixture helpers, with the sample content the tests name. */
const sampleDay = (blocks: MemoryDay["blocks"], rest: Partial<MemoryDay> = {}) => day("2026-11-12", blocks, rest);

test("a deep link discloses the stay and opens the referenced moment, even if it was the first one", () => {
	show("forum-road");
	act(() => {
		vi.advanceTimersToNextFrame();
	});
	expect(screen.getByRole("button", { name: "Hide moments", expanded: true })).toBeVisible();
	expect(document.getElementById("memory-drawer-forum-road")).toBeVisible();
	expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
		document.getElementById("memory-entry-forum-road"),
	);
});

test("a named stay shows its summary once and discloses all moments behind one control", () => {
	data.query = pages([
		sampleDay([
			{
				type: "stay",
				stay: {
					id: "forum",
					place: "Meiling Hall",
					area: null,
					startsAt: "2026-11-12T08:30:00",
					endsAt: "2026-11-12T12:05:00",
					title: "You spent the morning at a forum",
					text: "Sat through the keynote.",
					entries: [
						entry("s1", "line", "One", { at: "2026-11-12T09:00:00" }),
						entry("s2", "line", "Two", { at: "2026-11-12T09:30:00" }),
						entry("s3", "line", "Three", { at: "2026-11-12T10:00:00" }),
						entry("s4", "line", "Four", { at: "2026-11-12T10:30:00" }),
					],
				},
			},
		]),
	]);
	show();
	const section = screen.getByRole("region", { name: /November 12/ });
	// One card, not a separate place line.
	expect(within(section).queryByText("Meiling Hall")).toBeVisible();
	expect(document.querySelector(".tl-places")).toBeNull();
	const card = document.getElementById("memory-entry-forum") as HTMLElement;
	expect(card).toHaveClass("tl-card-span");
	expect(within(card).getByText("You spent the morning at a forum")).toBeVisible();
	expect(within(card).getByText("Sat through the keynote.")).toBeVisible();
	// Both ends are labelled, the place sits on the card.
	expect(within(card).getByText("08:30")).toBeVisible();
	expect(within(card).getByText("12:05")).toBeVisible();
	expect(within(card).getByText("Meiling Hall")).toBeVisible();
	const more = within(card).getByRole("button", { name: "Show 4 moments", expanded: false });
	expect(more).toHaveAttribute("data-folded-entries", "s1 s2 s3 s4");
	expect(card.querySelector(".tl-span-steps")).not.toBeVisible();
	fireEvent.click(more);
	const steps = card.querySelector(".tl-span-steps");
	expect(steps).toHaveAttribute("id", more.getAttribute("aria-controls"));
	expect([...card.querySelectorAll(".tl-step")].map((step) => step.id)).toEqual(
		["s1", "s2", "s3", "s4"].map((id) => `memory-entry-${id}`),
	);
	expect(card.querySelectorAll(".tl-node, .tl-span-clock i")).toHaveLength(1);
	fireEvent.click(within(card).getByRole("button", { name: "Hide moments", expanded: true }));
	expect(card.querySelector(".tl-span-steps")).not.toBeVisible();
	expect(within(card).getByText("Sat through the keynote.")).toBeVisible();
});

test("the preview pairs a key quote with its recording and photo, keeping questions available across disclosure", () => {
	const time = (clock: string) => `2026-11-12T${clock}:00`;
	const audio = (id: string) => ({ kind: "meeting" as const, title: id, count: 1, meetingId: id, target: null });
	const title = "We reviewed the proposal";
	data.query = pages([
		sampleDay([
			{
				type: "stay",
				stay: {
					id: "review",
					title,
					startsAt: time("09:50"),
					endsAt: time("11:30"),
					area: null,
					place: "Studio",
					text: null,
					entry: entry("review", "moment", title, {
						weight: 3,
						at: time("09:50"),
						tags: ["城市: Lakeside", "天气:上午有雪"],
					}),
					entries: [
						entry("after", "note", "We chose the final design", {
							weight: 3,
							at: time("11:00"),
							kind: "voice",
							quote: { text: "We will use the second sketch.", source: "Designer" },
							sources: [audio("Decision")],
						}),
						entry("before", "note", "We photographed both sketches", {
							at: time("09:50"),
							kind: "photo",
							media: [
								{
									attachment: { id: "sketch", kind: "image", name: "sketch.jpg", mimeType: "image/jpeg", size: 1 },
									durationMs: null,
								},
							],
							mediaCount: 1,
						}),
						entry("call", "note", "We discussed timing", {
							at: time("10:00"),
							endsAt: time("11:00"),
							kind: "voice",
							quote: { text: "Let's start.", source: "Chair" },
							sources: [audio("Discussion")],
							question: {
								id: "who",
								kind: "participants",
								prompt: "Who joined the discussion?",
								options: [{ id: "artist", label: "Artist" }],
								guess: null,
								answer: null,
							},
						}),
						entry("notes", "note", "We wrote down a concern", {
							at: time("10:30"),
							tags: ["天气：上午有雪"],
							sources: [audio("Discussion")],
							materials: [
								{
									id: "notes",
									kind: "doc",
									label: "Sketches",
									detail: null,
									attachment: null,
									url: "https://example.com/sketches",
								},
							],
						}),
					],
				},
			},
			{
				type: "entry",
				entry: entry("later", "note", "We went for lunch", {
					at: time("13:45"),
					tags: ["主线：Review", "天气:上午有雪", "城市:Lakeside", "Lunch"],
				}),
			},
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-review") as HTMLElement;
	const preview = within(card.querySelector(".tl-span-preview") as HTMLElement);
	expect(preview.getByText("“We will use the second sketch.”")).toBeVisible();
	expect(within(card).queryByText("“Let's start.”")).toBeNull();
	expect(preview.getByRole("button", { name: "Decision" })).toBeVisible();
	expect(within(card).queryByRole("button", { name: "Discussion" })).toBeNull();
	expect(card.querySelectorAll(".tl-span-preview .tl-strip-1 .memory-thumb")).toHaveLength(1);
	fireEvent.click(within(card).getByRole("checkbox", { name: "Artist" }));
	fireEvent.click(within(card).getByRole("button", { name: "Show 4 moments" }));
	expect(within(card).getByText("Who joined the discussion?")).toBeVisible();
	expect(within(card).getByText("09:50")).toBeVisible();
	expect(within(card).getByText("“Let's start.”")).toBeVisible();
	expect([...card.querySelectorAll(".tl-time")].map((el) => el.textContent)).toEqual(["10:00", "10:30", "11:00"]);
	expect(within(card).getByText("During recording").closest("li")?.id).toBe("memory-entry-notes");
	expect(card.querySelectorAll(".tl-sky")).toHaveLength(1);
	expect(card.querySelector(".tl-sky")).toHaveAttribute("data-part", "morning");
	expect(card.querySelector(".tl-span-time .tl-period")).toHaveTextContent("Morning");
	expect(card.querySelector(".tl-span-clock .tl-sky, .lucide-star")).toBeNull();
	expect(card.querySelector("#memory-entry-after .tl-card-title")).toHaveAttribute("data-weight", "3");
	expect(document.querySelector("#memory-entry-later .tl-node")).toBeEmptyDOMElement();
	expect(within(card).getAllByTitle("Important")).toHaveLength(2);
	expect(within(card).getByRole("link", { name: "Sketches" })).toHaveAttribute("href", "https://example.com/sketches");
	for (const name of ["Discussion", "Decision"]) expect(within(card).getByRole("button", { name })).toBeVisible();
	fireEvent.click(within(card).getByRole("button", { name: "Hide moments" }));
	fireEvent.click(within(card).getByRole("button", { name: "Confirm participants" }));
	expect(data.answer).toHaveBeenCalledExactlyOnceWith({ id: "call", answer: { text: "Artist" } });
	const head = document.querySelector("#memory-day-2026-11-12 > .tl-day-head") as HTMLElement;
	expect(head).not.toHaveTextContent(/Lakeside|上午有雪/);
	expect(within(head).getByRole("button", { name: "November 12" })).toHaveAccessibleDescription("Lakeside · 上午有雪");
	expect(card.querySelector(".tl-snow")).toHaveAttribute("aria-hidden", "true");
	expect(document.querySelector("#memory-entry-later .tl-snow")).toBeNull();
	expect(screen.queryByText(/^(主线|天气|城市)[：:]/)).toBeNull();
	expect(screen.getByText("Lunch")).toBeVisible();
});

test("weight alone distinguishes highlights, ordinary events and process notes", () => {
	data.query = pages([
		sampleDay([
			{ type: "entry", entry: entry("before", "line", "We left early", { weight: 3, at: "2026-11-12T01:15:00" }) },
			{ type: "entry", entry: entry("normal", "line", "We stopped to eat", { weight: 2, at: "2026-11-12T12:10:00" }) },
			{
				type: "entry",
				entry: entry("process", "moment", "We took a break", {
					weight: 1,
					at: "2026-11-12T14:30:00",
					text: "We had tea.",
					quote: { text: "「We had tea.」", source: "Notes" },
				}),
			},
			{ type: "entry", entry: entry("late", "line", "We arrived", { weight: 3, at: "2026-11-12T22:05:00" }) },
			{ type: "entry", entry: entry("undated", "line", "We agreed to meet", { weight: 3, at: "2026-11-12" }) },
		]),
	]);
	show();
	expect([...document.querySelectorAll(".tl-sky")].map((n) => n.getAttribute("data-part"))).toEqual([
		"predawn",
		"night",
	]);
	expect([...document.querySelectorAll(".tl-period")].map((n) => n.textContent)).toEqual(["Before dawn", "Late night"]);
	expect(document.querySelector("#memory-entry-normal .tl-node i")).not.toBeNull();
	expect(document.querySelector("#memory-entry-process .tl-node")).toBeEmptyDOMElement();
	expect(document.querySelector("#memory-entry-process .tl-step-text")).toBeNull();
	expect(screen.getByText("“We had tea.”")).toBeVisible();
	expect(document.querySelector("#memory-entry-undated .tl-at, #memory-entry-undated .tl-sky")).toBeNull();
});

test("a day with conflicting locations and weather never gets a guessed day label", () => {
	data.query = pages([
		sampleDay(
			["A", "B"].map((key) => ({
				type: "entry",
				entry: entry(key, "note", `Review ${key}`, { at: "2026-11-12T10:00:00", tags: [`城市:${key}`, `天气:${key}`] }),
			})),
		),
	]);
	show();
	expect(document.querySelector(".tl-day-head")?.textContent).not.toMatch(/A|B/);
	expect(document.querySelectorAll(".tl-at")).toHaveLength(2);
	expect(document.querySelectorAll(".tl-sky")).toHaveLength(0);
});

test("a stay that ends on the next day marks its end 次日", () => {
	data.query = pages([
		sampleDay([
			{
				type: "stay",
				stay: {
					id: "overnight",
					place: "Hangzhou",
					area: null,
					startsAt: "2026-11-12T22:10:00",
					endsAt: "2026-11-13T01:20:00",
					title: "You took the late train",
					text: null,
					entries: [],
				},
			},
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-overnight") as HTMLElement;
	expect(within(card).getByText("01:20, next day")).toBeVisible();
});

test("a stay with no title keeps the place line as before", () => {
	data.query = pages([
		sampleDay([
			{
				type: "stay",
				stay: {
					id: "shop",
					place: "Corner shop",
					area: "Side street",
					startsAt: "2026-11-12T09:02:00",
					endsAt: null,
					title: null,
					text: null,
					entries: [entry("tea", "line", "Bought tea", { at: "2026-11-12T09:10:00" })],
				},
			},
		]),
	]);
	show();
	expect(document.querySelector(".tl-places")).not.toBeNull();
	expect(document.getElementById("memory-entry-shop")).toBeNull();
	expect(screen.getByText("Bought tea")).toBeVisible();
});

test("a week summary is drawn once, after the newest day's cards, with a line that jumps to a card", () => {
	data.file = {
		data: {
			path: "/digests/week/2026-W46.md",
			title: "Week 46",
			kind: "digest",
			visibility: "private",
			updatedAt: "2026-11-16T09:00:00",
			updatedBy: "digest:run-1",
			updatedByName: null,
			userEdited: false,
			draft: false,
			content:
				"You told more people about Yonder this week\n- [You sent your dad a screenshot](entry:dad) · 11 new friends, mostly from two events\n",
			version: 1,
			sources: [],
			links: [],
			limit: { length: 65536, unit: "bytes" },
		},
		isPending: false,
		error: null,
		refetch: vi.fn(),
	};
	// The server supplies the summary on the newest day of the week.
	data.query = pages([today, yesterday, older]);
	show();
	const weekly = document.querySelectorAll(".tl-weekly");
	expect(weekly).toHaveLength(1);
	const toggle = screen.getByRole("button", { name: "Week summary · 11.16–11.22" });
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(toggle).toHaveAccessibleDescription("You told more people about Yonder this week");
	expect(weekly[0]).not.toHaveTextContent("You sent your dad a screenshot");
	fireEvent.click(toggle);
	expect(toggle).toHaveAttribute("aria-expanded", "true");
	expect(weekly[0]?.textContent?.match(/You told more people about Yonder this week/g)).toHaveLength(1);
	expect(within(weekly[0] as HTMLElement).getByRole("button", { name: "Open original" })).toBeVisible();
	fireEvent.click(toggle);
	expect(toggle).toHaveAttribute("aria-expanded", "false");
	expect(weekly[0]).not.toHaveTextContent("You sent your dad a screenshot");
	fireEvent.click(toggle);
	// The week closes after the newest day’s events.
	const newestDay = document.getElementById("memory-day-2026-11-16") as HTMLElement;
	expect(newestDay.lastElementChild).toBe(weekly[0]);
	// A line that cites a card jumps to that card and flashes it.
	const link = within(weekly[0] as HTMLElement).getByRole("link", { name: /You sent your dad a screenshot/ });
	fireEvent.click(link);
	const dad = document.getElementById("memory-entry-dad") as HTMLElement;
	expect(dad.scrollIntoView).toHaveBeenCalled();
	expect(dad).toHaveClass("memory-flash");
});

test("a week with no summary draws no block", () => {
	data.query = pages([yesterday, older]);
	show();
	expect(document.querySelector(".tl-weekly")).toBeNull();
});

test("a Saturday-to-Friday digest shows the dates in its path", () => {
	expect(summaryRange("/digests/week/2026-11-14--2026-11-20.md", "2026-11-20")).toBe("11.14–11.20");
	expect(summaryRange("/digests/week/2026-11-21--2026-11-27.md", "2026-11-27")).toBe("11.21–11.27");
});

test("an older weekly link loads the preceding timeline page", () => {
	window.history.replaceState(null, "", "/memory/timeline#memory-week-2026-09-01--2026-09-04");
	try {
		data.query = pages([today, yesterday], { hasNextPage: true });
		show();
		expect(data.next).toHaveBeenCalled();
	} finally {
		window.history.replaceState(null, "", "/");
	}
});

test("pending daily digests occupy an inline summary row without offering an unavailable action", () => {
	data.query = pages([day(today.date, [], { digestPath: "/digests/day/2026-11-16.md" })]);
	show();
	const current = within(document.getElementById(`memory-day-${today.date}`) as HTMLElement);
	expect(current.getByRole("status")).toHaveClass("tl-summary-loading");
	expect(current.queryByRole("button", { name: /Summary so far/ })).toBeNull();
});

test("daily digest is the only opener, without a fabricated event or a duplicate date", () => {
	const content = "# Daily report\n- 11-12 **Workshop** [started](entry:test). More details.";
	data.query = pages([day(today.date, []), sampleDay([], { digestPath: "/digests/day/2026-11-12.md" })]);
	data.file = { data: { content, title: "Workshop notes", path: "/digests/day/2026-11-12.md" } };
	show();
	const dayButton = screen.getByRole("button", { name: "Day summary · Workshop started." });
	expect(document.querySelectorAll(".tl-day")).toHaveLength(2);
	expect(document.querySelectorAll(".tl-now")).toHaveLength(1);
	expect(document.querySelector(".tl-node, .tl-card, .tl-weekly")).toBeNull();
	expect(screen.queryByText(/More details/)).toBeNull();
	fireEvent.click(dayButton);
	expect(screen.getByText(/More details/)).toBeVisible();
	fireEvent.click(dayButton);
	expect(screen.queryByText(/More details/)).toBeNull();
});

test("digest excerpts remove only the same day's repeated date", () => {
	expect(digestLead("# 日记\n- 12-19 录下了风声。明天出发。", "2026-12-19")).toBe("录下了风声。");
	expect(digestLead("- **2026年12月19日**：出发", "2026-12-19")).toBe("出发");
	expect(digestLead("1. 12-18 收到的照片", "2026-12-19")).toBe("12-18 收到的照片");
	expect(digestLead("---\r\nkind: digest\r\n---\r\nA walk.\r\n---\r\nDetails", "2026-01-02")).toBe("A walk.");
	expect(digestLead("# Day\n\n---\nDetails", "2026-01-02")).toBeFalsy();
});

test("a section-only journal has a short preview, with quote formatting reserved for the complete document", () => {
	const content = "# Journal\n\n## ⭐ **深夜 We walked home**\n\n> 「We walked home.」\n\n## Another stop\n\nA detour.";
	const path = "/digests/day/2026-11-12.md";
	data.query = pages([sampleDay([], { digestPath: path })]);
	data.file = { data: { content, path, title: "Journal" } };
	show();
	const button = screen.getByRole("button", { name: /Day summary/ });
	expect(button).toHaveTextContent("深夜 We walked home");
	expect(button).not.toHaveTextContent(/Day summary|Another stop|⭐/);
	expect(document.querySelector("blockquote")).toBeNull();
	fireEvent.click(button);
	expect(document.querySelector("blockquote")).toHaveTextContent("“We walked home.”");
	expect(screen.getByText("A detour.")).toBeVisible();
	expect(digestPreview("## 半夜 A walk\n\nA walk", "2026-11-12", false)).toContain("半夜");
	expect(digestPreview("## 深夜\n> 「我走回家了。」", "2026-11-12", false)).toBe("深夜 “我走回家了。”");
	expect(digestPreview("## 晚上回家\n> 「晚上回家」", "2026-11-12", false)).toBe("晚上回家");
});

test("a week-only anchor opens the complete digest without claiming a daily record", () => {
	const range = "2026-11-07--2026-11-13";
	const path = `/digests/week/${range}.md`;
	window.history.replaceState(null, "", `/memory/timeline#memory-week-${range}`);
	try {
		data.query = pages([sampleDay([], { weekDigestPath: path })]);
		data.file = { data: { path, title: "Week notes", content: "Digest text.\n\nSecond paragraph." } };
		show();
		const toggle = screen.getByRole("button", { name: "Week summary · 11.7–11.13" });
		expect(toggle).toHaveAttribute("aria-expanded", "true");
		expect(toggle.closest(".tl-day")?.querySelector(".tl-day-head, .tl-day-summary, .tl-now, .tl-node")).toBeNull();
		expect(screen.getByText("Second paragraph.")).toBeVisible();
		expect(document.getElementById(`memory-week-${range}`)?.scrollIntoView).toHaveBeenCalled();
		fireEvent.click(toggle);
		expect(screen.queryByText("Second paragraph.")).toBeNull();
	} finally {
		window.history.replaceState(null, "", "/");
	}
});

test("a linked day stays selected through layout changes until the reader scrolls", () => {
	window.history.replaceState(null, "", "/memory/timeline#memory-day-2026-11-12");
	const height = vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
	const observers = new Set<() => void>();
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(private resize: () => void) {}
			observe() {
				observers.add(this.resize);
			}
			disconnect() {
				observers.delete(this.resize);
			}
		},
	);
	const resize = () =>
		act(() => {
			for (const observer of observers) observer();
		});
	try {
		data.next.mockClear();
		data.query = pages([today, sampleDay([], { digestPath: "/digests/day/2026-11-12.md" })], { hasNextPage: true });
		show();
		expect(data.next).not.toHaveBeenCalled();
		const target = document.getElementById("memory-day-2026-11-12") as HTMLElement;
		const scroller = target.closest<HTMLElement>("[data-frame-scroll]");
		if (!scroller) throw new Error("Timeline scroller not found");
		const date = document.querySelector(".memory-rail");
		expect(date).toHaveAttribute("aria-valuenow", "1");
		scroller.style.scrollPaddingTop = "56px";
		let offset = 156;
		vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, offset - scroller.scrollTop));
		resize();
		expect(scroller.scrollTop).toBe(100);
		offset += 80;
		resize();
		expect(scroller.scrollTop).toBe(180);
		expect(date).toHaveAttribute("aria-valuenow", "1");
		fireEvent.wheel(target, { deltaY: 300 });
		scroller.scrollTop += 300;
		fireEvent.scroll(scroller);
		resize();
		expect(scroller.scrollTop).toBe(480);
		expect(date).toHaveAttribute("aria-valuenow", "2");
	} finally {
		height.mockRestore();
		vi.unstubAllGlobals();
		window.history.replaceState(null, "", "/");
	}
});

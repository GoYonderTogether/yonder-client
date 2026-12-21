// @vitest-environment jsdom
import { fireEvent, render, within } from "@testing-library/react";
import type { MemoryDay, MemoryQuestion } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { MemoirContext } from "./memoir/memoir-context.tsx";
import { BasicMemoryTimeline as MemoryTimeline } from "./memory-timeline.tsx";
import { day, entry, today } from "./memory-timeline-fixture.ts";

// Round three's quote and question rows (DESIGN §4.1, §4.3).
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
	answer: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		useMemoryDays: () => data.query,
		useMemoryFile: () => ({ data: undefined, isPending: true, error: null, refetch: vi.fn() }),
		useMemoryActions: () => ({
			remove: { mutate: vi.fn(), isPending: false, error: null, variables: undefined },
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
const pages = (items: MemoryDay[]) => ({
	data: { pages: [{ items, nextCursor: null }] },
	isError: false,
	isSuccess: true,
	isPending: false,
	error: null,
	hasNextPage: false,
	isFetchingNextPage: false,
	isFetchNextPageError: false,
	fetchNextPage: vi.fn(),
	refetch: vi.fn(),
});
const sampleDay = (blocks: MemoryDay["blocks"]) => day("2026-11-12", blocks);
function show(events: React.ContextType<typeof MemoirContext>["events"] = {}) {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<MemoryRouter initialEntries={["/memory"]}>
				<div data-shell-frame>
					<div data-frame-scroll>
						<MemoirContext value={{ events, themes: [], onTheme: vi.fn() }}>
							<MemoryTimeline />
						</MemoirContext>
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
	data.answer.mockReset();
	data.query = pages([today]);
});

test("a quote draws inside its card with the source's own brand icon", () => {
	data.query = pages([
		sampleDay([
			{
				type: "entry",
				entry: entry("dad", "line", "You sent your dad a screenshot", {
					at: "2026-11-12T18:12:00",
					quote: { text: "他居然加我了", source: "你发给爸爸 · 微信" },
				}),
			},
		]),
	]);
	show();
	// A quote turns the quiet line into a card.
	const card = document.getElementById("memory-entry-dad") as HTMLElement;
	expect(card).toHaveClass("tl-card");
	expect(within(card).getByText("他居然加我了")).toBeVisible();
	expect(within(card).getByText("你发给爸爸 · 微信")).toBeVisible();
	expect(within(card).getByRole("img", { name: "WeChat" })).toBeVisible();
});

test("a citation opens only the supplied words and sender, retaining the original source link", () => {
	data.query = pages([
		sampleDay([
			{
				type: "entry",
				entry: entry("trip", "line", "A birthday plan", {
					at: "2026-11-12T09:46:00",
					quote: { text: "Let's come back.", source: "Family · WeChat" },
				}),
			},
		]),
	]);
	const view = show({
		trip: {
			themeIds: [],
			hasNewFacts: true,
			quote: { sender: "Mum", fromOwner: false, group: true, sourceUrl: "https://example.com/source" },
		},
	});
	expect(view.getByRole("link", { name: "Let's come back." })).toHaveAttribute("href", "https://example.com/source");
	fireEvent.click(view.getByRole("button", { name: "View quote · Family · WeChat" }));
	const detail = within(view.getByRole("dialog", { name: "Family · WeChat" }));
	expect(detail.getByText("Mum")).toBeVisible();
	expect(detail.getByText("Let's come back.")).toBeVisible();
	expect(detail.getByText(/09:46/)).toBeVisible();
	expect(detail.getAllByRole("listitem")).toHaveLength(1);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(view.queryByRole("dialog")).toBeNull();
});

test("a quote from an unrecognised app keeps plain text and draws no brand", () => {
	data.query = pages([
		sampleDay([
			{
				type: "entry",
				entry: entry("diary", "line", "You wrote in your diary", {
					at: "2026-11-12T21:00:00",
					quote: { text: "今天很累", source: "你的日记" },
				}),
			},
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-diary") as HTMLElement;
	expect(within(card).getByText("你的日记")).toBeVisible();
	expect(card.querySelector(".tl-quote-source img")).toBeNull();
});

test("an open question answers with an option and stops asking; 我来说 takes words", () => {
	data.query = pages([
		sampleDay([
			{
				type: "entry",
				entry: entry("home", "line", "Where you photograph at night", {
					at: "2026-11-12T20:06:00",
					question: {
						id: "q-home",
						prompt: "Is this place your home?",
						options: [
							{ id: "home", label: "It's my home" },
							{ id: "office", label: "It's the office" },
						],
						guess: "Nine evenings in November",
						answer: null,
					},
				}),
			},
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-home") as HTMLElement;
	expect(within(card).getByText("Is this place your home?")).toBeVisible();
	expect(within(card).getByText("My guess: Nine evenings in November")).toBeVisible();
	// 我来说 opens a text field when picked.
	fireEvent.click(within(card).getByRole("radio", { name: "I'll tell you" }));
	const field = within(card).getByRole("textbox", { name: "I'll tell you" });
	fireEvent.change(field, { target: { value: "我爸妈家" } });
	fireEvent.click(within(card).getByRole("button", { name: "Reply" }));
	expect(data.answer).toHaveBeenCalledWith({ id: "home", answer: { text: "我爸妈家" } });
	// An option is one tap: choose it, then reply.
	fireEvent.click(within(card).getByRole("radio", { name: "It's my home" }));
	fireEvent.click(within(card).getByRole("button", { name: "Reply" }));
	expect(data.answer).toHaveBeenLastCalledWith({ id: "home", answer: { optionId: "home" } });
});

test("an answered question keeps the choice and shows no buttons", () => {
	data.query = pages([
		sampleDay([
			{
				type: "entry",
				entry: entry("home", "line", "Where you photograph at night", {
					at: "2026-11-12T20:06:00",
					question: {
						id: "q-home",
						prompt: "Is this place your home?",
						options: [
							{ id: "home", label: "It's my home" },
							{ id: "office", label: "It's the office" },
						],
						guess: null,
						answer: { optionId: "home", text: null, answeredAt: "2026-11-12T21:00:00" },
					},
				}),
			},
		]),
	]);
	show();
	const card = document.getElementById("memory-entry-home") as HTMLElement;
	expect(within(card).getByText("It's my home")).toBeVisible();
	expect(within(card).queryByRole("button", { name: "Reply" })).toBeNull();
	expect(within(card).queryByRole("radio")).toBeNull();
});

test("an entry without a question is unaffected", () => {
	show();
	const wake = document.getElementById("memory-entry-wake") as HTMLElement;
	expect(wake.querySelector(".interaction-card")).toBeNull();
});

function recording(options: MemoryQuestion["options"], answer: MemoryQuestion["answer"] = null) {
	const event = entry("call", "note", "We discussed the launch", {
		at: "2026-11-12T18:16:00",
		kind: "voice",
		text: "We chose Friday.",
		place: "Studio",
		sources: [{ kind: "meeting", title: "Launch", meetingId: "call", durationMs: 67500, target: null, count: 1 }],
		question: { id: "who", kind: "participants", prompt: "Who took part?", options, guess: null, answer },
	});
	data.query = pages([sampleDay([{ type: "entry", entry: event }])]);
	show();
	return within(document.getElementById("memory-entry-call") as HTMLElement);
}

test("participants can defer, combine suggestions with typed names and confirm once", () => {
	const card = recording([
		{ id: "owner", label: "我" },
		{ id: "lee", label: "小李" },
	]);
	const prompt = card.getByText("Who took part?");
	for (const node of [
		card.getByText("Studio"),
		card.getByText("We chose Friday."),
		card.getByRole("button", { name: "Launch 01:07" }),
	]) {
		expect(node.compareDocumentPosition(prompt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	}
	fireEvent.click(card.getByRole("button", { name: "Not sure yet" }));
	expect(data.answer).not.toHaveBeenCalled();
	fireEvent.click(card.getByRole("button", { name: "Add participants" }));
	const confirm = card.getByRole("button", { name: "Confirm participants" });
	expect(confirm).toBeDisabled();
	for (const name of ["我", "小李", "Add names"]) fireEvent.click(card.getByRole("checkbox", { name }));
	fireEvent.change(card.getByRole("textbox"), { target: { value: "小李、 王芳，Alex Lee" } });
	fireEvent.click(confirm);
	expect(data.answer).toHaveBeenCalledExactlyOnceWith({ id: "call", answer: { text: "我、小李、王芳、Alex Lee" } });
});

test("a recording without suggested names accepts a typed list", () => {
	const card = recording([]);
	expect(card.queryByRole("checkbox")).toBeNull();
	fireEvent.change(card.getByRole("textbox"), { target: { value: "Ana, Lee" } });
	fireEvent.click(card.getByRole("button", { name: "Confirm participants" }));
	expect(data.answer).toHaveBeenCalledWith({ id: "call", answer: { text: "Ana、Lee" } });
});

test("confirmed participants replace the question", () => {
	const card = recording([], { text: "Ana、Lee", optionId: null, answeredAt: "2026-11-12T21:00:00" });
	expect(card.getByText("Confirmed participants")).toBeVisible();
	expect(card.getByRole("status")).toHaveTextContent("Ana、Lee");
	expect(card.queryByText("Who took part?")).toBeNull();
});

// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Goal } from "@yonder/protocol";
import type { Inspiration } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../../app/ask-main-bot.tsx";
import { ComposerQuoteContext, quoteInput } from "../../app/composer-quote.tsx";
import { IdeasPage } from "./ideas-page.tsx";

const model = vi.hoisted(() => ({
	items: [] as Inspiration[],
	rate: vi.fn(),
	goals: [] as Goal[],
	change: vi.fn(),
	ask: vi.fn(),
	setQuote: vi.fn(),
	focus: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useMe: () => ({ data: { member: { id: "guest" } } }),
	useInspiration: () => ({ data: { items: model.items }, isError: false, isLoading: false }),
	useRateInspiration: () => ({ mutate: model.rate, isPending: false, isError: false }),
	useGoals: () => ({ data: { items: model.goals }, isError: false, isLoading: false }),
	useChangeGoal: () => ({ mutate: model.change, isPending: false, error: null }),
}));

const goal = (id: string, state: Goal["state"], extra: Partial<Goal> = {}): Goal => ({
	id,
	botId: "bot",
	conversationId: "cnv",
	title: `Goal ${id}`,
	outcome: `Outcome ${id}`,
	progress: null,
	nextStep: null,
	state,
	system: null,
	changedAt: "2026-11-20T00:00:00Z",
	...extra,
});

function show() {
	return render(
		<I18nextProvider i18n={createI18n("en")}>
			<AskMainBotProvider value={model.ask}>
				<ComposerQuoteContext
					value={{ conversationId: "main", quote: undefined, setQuote: model.setQuote, focusEditor: model.focus }}
				>
					<MemoryRouter>
						<IdeasPage />
					</MemoryRouter>
				</ComposerQuoteContext>
			</AskMainBotProvider>
		</I18nextProvider>,
	);
}

beforeEach(() => {
	model.items = [];
	model.goals = [];
	localStorage.clear();
	model.rate.mockReset();
	model.change.mockReset();
	model.ask.mockReset();
	model.setQuote.mockReset();
	model.focus.mockReset();
});
afterEach(cleanup);

function choose(name: string) {
	fireEvent.click(screen.getByRole("radio", { name }));
}

test("only proposed goals are ideas; each can be adopted, ignored or quoted in the composer", () => {
	model.goals = [goal("a", "proposed"), goal("b", "active"), goal("c", "proposed", { system: "onboarding" })];
	show();
	choose("Suggestions");
	expect(screen.getByText("Goal a")).toBeVisible();
	expect(screen.queryByText("Goal b")).toBeNull();
	expect(screen.queryByText("Goal c")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Adopt" }));
	expect(model.change).toHaveBeenLastCalledWith({ id: "a", action: "confirm" });
	fireEvent.click(screen.getByRole("button", { name: "Ignore" }));
	expect(model.change).toHaveBeenLastCalledWith({ id: "a", action: "stop" });
	fireEvent.click(screen.getByRole("button", { name: "Quote" }));
	expect(model.ask).not.toHaveBeenCalled();
	expect(model.setQuote).toHaveBeenCalledWith(expect.objectContaining({ local: true, excerpt: "Goal a · Outcome a" }));
	expect(model.focus).toHaveBeenCalledOnce();
	expect(screen.getByRole("button", { name: "What else could I try?" })).toBeVisible();
});

test("with no proposed goal the page says so and shows no closing line", () => {
	model.goals = [goal("b", "active")];
	show();
	expect(screen.getByText(/No ideas yet/)).toBeVisible();
	expect(screen.queryByText("That's all for now")).toBeNull();
});

test("local exploration is opt-in and keeps sources, draft, feedback and proposals separate", async () => {
	const stamp = "2026-11-22T04:00:00.000Z";
	const idea = {
		title: "Reading list",
		action: "Find more",
		prompt: "Read these",
		topic: "books",
		body: "See this article",
		why: "A topic you follow",
		evidence: ["Earlier this week", "A second note"],
		source: "Publication",
		kind: "article",
		id: "a",
		date: "2022-04-13",
		url: "https://example.com/story",
	};
	const request = vi.fn(async (_url: string, _init: RequestInit) =>
		Response.json({
			batchId: "batch-1",
			snapshotAt: stamp,
			updatedAt: stamp,
			steps: [{ at: stamp, title: "Found two", detail: "Read two articles" }],
			items: [
				{
					...idea,
					id: "watch",
					type: "watch",
					title: "Watch releases",
					featured: true,
					action: "Review plan",
					prompt: "Review this",
					url: undefined,
					preview: {
						title: "Sample",
						note: "Weekly",
						rows: [{ label: "Next", text: "Check public releases", url: "javascript:bad()" }],
					},
				},
				idea,
				{
					...idea,
					id: "b",
					topic: "travel",
					title: "Another result",
					url: "javascript:alert()",
					image: "https://example.com/pixel",
				},
				{ ...idea, id: "c", title: "More books", url: undefined },
				{ ...idea, id: "d", topic: "travel", title: "Another trip", url: undefined },
			],
		}),
	);
	vi.stubGlobal("fetch", request);
	const meta = document.createElement("meta");
	meta.name = "yonder-inspiration";
	model.goals = [goal("c", "proposed")];
	try {
		const first = show();
		expect(request).not.toHaveBeenCalled();
		first.unmount();
		document.head.append(meta);
		show();
		const click = (name: string) => {
			const control = screen.getAllByRole("button", { name })[0];
			if (!control) throw Error(name);
			fireEvent.click(control);
		};
		expect(await screen.findByText(idea.title)).toBeVisible();
		expect(request).toHaveBeenCalledTimes(1);
		expect(screen.queryByText("Goal c")).toBeNull();
		expect(screen.getByRole("link")).toHaveAttribute("href", idea.url);
		expect(screen.getByText("Published April 13, 2022")).toBeVisible();
		expect(document.querySelectorAll("article time")).toHaveLength(1);

		const row = screen.getByText(idea.title).closest("article");
		if (!row) throw Error("missing article");
		fireEvent.click(within(row).getByRole("button", { name: "Quote" }));
		expect(model.setQuote).toHaveBeenCalledWith(
			expect.objectContaining({ local: true, excerpt: "Reading list · See this article\nhttps://example.com/story" }),
		);
		expect(model.ask).not.toHaveBeenCalled();
		const order = () => screen.getAllByRole("article").map((el) => el.querySelector("h2")?.textContent);
		const original = order();
		click("Like");
		expect(order()).toEqual(["Reading list", "More books", "Another result", "Another trip"]);
		click("Not interested");
		expect(order()).toEqual(["Reading list", "Another result", "Another trip", "More books"]);
		click("Not interested");
		expect(order()).toEqual(original);
		await waitFor(() => expect(request).toHaveBeenCalledTimes(4));
		expect(request.mock.calls.slice(1).map(([url, init]) => [url, init.method, JSON.parse(String(init.body))])).toEqual(
			["like", "dislike", null].map((vote) => ["/v1/local-inspiration/a", "PATCH", { batchId: "batch-1", vote }]),
		);
		request.mockResolvedValueOnce(new Response(null, { status: 409 }));
		click("Like");
		expect(await screen.findByText("Feedback not saved. Try again.")).toBeVisible();
		expect(within(row).getByRole("button", { name: "Like" })).toHaveAttribute("aria-pressed", "false");
		expect(order()).toEqual(original);
		expect(screen.queryByRole("button", { name: "Find more" })).toBeNull();
		choose("Suggestions");
		expect(screen.getByText("Goal c")).toBeVisible();
		expect(screen.getAllByText("Watch releases")).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: /Review plan/ }));
		expect(await screen.findByText("Check public releases")).toBeVisible();
		expect(screen.getByText("Next").closest("a")).toBeNull();
		expect(model.ask).not.toHaveBeenCalled();
		click("Draft message");
		expect(model.ask).toHaveBeenCalledWith("Review this\nWatch releases");
		expect(screen.queryByText("Earlier this week")).toBeNull();
		click("More");
		expect(screen.getByText("Earlier this week")).toBeVisible();
		expect(screen.queryByText("Exploration log")).toBeNull();
		expect(model.rate).not.toHaveBeenCalled();
		expect(model.change).not.toHaveBeenCalled();
		expect(request).toHaveBeenCalledTimes(5);
	} finally {
		meta.remove();
		vi.unstubAllGlobals();
		sessionStorage.clear();
	}
});

test("published ideas use account feedback and quote only visible text and the cited source", () => {
	model.goals = [goal("a", "proposed")];
	const article: Inspiration = {
		id: "post",
		title: "A recipe",
		body: "Try **basil** [here](https://other.example/hidden)",
		source: "Journal",
		url: "https://example.org/basil",
		topic: "food",
		kind: "article",
		why: "Seasonal",
		evidence: ["Three ways to use fresh basil"],
		date: "2026-12-15T14:00:00Z",
		vote: "like",
	};
	model.items = [article];
	show();
	expect(screen.queryByText("Goal a")).toBeNull();
	expect(screen.queryByText("That's all for now")).toBeNull();
	expect(screen.queryByText(/No ideas yet/)).toBeNull();
	expect(screen.getByRole("article").querySelector("img")).toHaveAttribute("src", "https://example.org/favicon.ico");
	const like = screen.getByRole("button", { name: "Like" });
	expect(like).toHaveAttribute("aria-pressed", "true");
	fireEvent.click(like);
	expect(model.rate).toHaveBeenCalledWith({ id: article.id, vote: null });
	fireEvent.click(screen.getByRole("button", { name: "Not interested" }));
	expect(model.rate).toHaveBeenCalledWith({ id: article.id, vote: "dislike" });
	expect(model.ask).not.toHaveBeenCalled();
	fireEvent.click(within(screen.getByRole("article")).getByRole("button", { name: "Quote" }));
	expect(model.setQuote.mock.calls[0]?.[0].replyTo.id).toBe(article.id);
	expect(quoteInput(model.setQuote.mock.calls[0]?.[0], "My question")).toEqual({
		body: "> 「Three ways to use fresh basil · Try basil here\n> https://example.org/basil」\n\nMy question",
	});
	expect(model.ask).not.toHaveBeenCalled();
	expect(model.focus).toHaveBeenCalledOnce();
	expect(model.change).not.toHaveBeenCalled();
});

test("recommendation time follows the device calendar, and Markdown is limited to reading", () => {
	vi.useFakeTimers();
	try {
		vi.setSystemTime(new Date(2026, 11, 15, 0, 3));
		model.goals = [];
		const sample: Inspiration = {
			id: "test",
			title: "Lunch",
			body: "- **Basil** and thyme\n- [Label](https://example.org/) ![pixel](https://example.org/image) <img src='x'/>",
			source: "My notes",
			topic: "food",
			why: "Seasonal",
			kind: "idea",
			vote: null,
			evidence: [],
			date: new Date(2026, 11, 15, 0, 2).toISOString(),
		};
		model.items = [
			sample,
			{ ...sample, id: "yesterday", date: new Date(2026, 11, 14, 23, 59).toISOString() },
			{ ...sample, id: "old", date: new Date(2026, 11, 11).toISOString() },
		];
		show();
		choose("Suggestions");
		expect(screen.getByText("Curated today")).toBeVisible();
		expect(screen.getByText("Curated yesterday")).toBeVisible();
		expect(screen.getByText("Curated December 11")).toBeVisible();
		const article = screen.getAllByRole("article")[0];
		expect(article?.querySelector("strong")).toHaveTextContent("Basil");
		expect(article?.querySelectorAll("li")).toHaveLength(2);
		expect(article).toHaveTextContent("Label");
		expect(article?.querySelector("a,img,input")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

function entry(id: string): Inspiration {
	return {
		id,
		title: id,
		body: "Detail",
		source: "Site",
		topic: "travel",
		kind: "article",
		why: "A trip",
		date: "2026-12-15T09:00:00Z",
		vote: null,
		evidence: [],
	};
}

test("only confirmed updates belong to Following, and asking for more fills a draft", () => {
	model.items = [
		entry("Recipe"),
		{ ...entry("Watch this"), type: "watch" },
		{ ...entry("Route update"), section: "following" },
	];
	show();
	expect(screen.getByRole("radio", { name: "Recommended" })).toBeChecked();
	expect(screen.getByRole("article")).toHaveTextContent("Recipe");
	fireEvent.click(screen.getByRole("button", { name: "Find something new" }));
	expect(model.ask).toHaveBeenCalledWith("I'd like some fresh ideas. Could you find me a few more interesting things?");
	choose("Following");
	expect(screen.getByRole("article")).toHaveTextContent("Route update");
	expect(screen.getByRole("link", { name: "View ongoing watches" })).toHaveAttribute("href", "/tasks/scheduled");
	choose("Suggestions");
	expect(screen.getByRole("article")).toHaveTextContent("Watch this");
	expect(model.ask).toHaveBeenCalledOnce();
});

test("a brief glimpse does not advance the marker, the next visit shows the saved row only in its section", () => {
	vi.useFakeTimers();
	let notify: (index: number, ratio: number) => void = () => {};
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
				notify = (index, ratio) =>
					callback([
						{
							target: screen.getAllByRole("article")[index] ?? document.body,
							intersectionRatio: ratio,
							isIntersecting: ratio > 0,
						},
					]);
			}
			observe() {}
			disconnect() {}
		},
	);
	try {
		model.items = [entry("First"), entry("Second"), entry("Last")];
		show();
		notify(0, 1);
		notify(1, 0.8);
		notify(2, 0.9);
		vi.advanceTimersByTime(400);
		notify(2, 0.2);
		vi.advanceTimersByTime(650);
		expect(screen.queryByText("Last read")).toBeNull();
		choose("Following");
		expect(screen.queryByText("Last read")).toBeNull();
		choose("Recommended");
		expect(screen.getAllByRole("article")[1]?.nextElementSibling).toHaveTextContent("Last read");
		expect(screen.getAllByRole("button", { name: "Find something new" })).toHaveLength(2);
		notify(0, 1);
		vi.advanceTimersByTime(950);
		choose("Suggestions");
		choose("Recommended");
		expect(screen.getAllByRole("article")[0]?.nextElementSibling).toHaveTextContent("Last read");
	} finally {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	}
});

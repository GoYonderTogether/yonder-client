// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Conversation, ItemDetail, Member } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router";
import { expect, test, vi } from "vitest";
import { FocusedMessages, focusSections, useFocusBack } from "./focused-messages.tsx";

vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useItemActions: () => ({ cancel: {}, subtask: {}, split: {} }),
	useBotStatus: () => ({ data: { items: [] } }),
}));
vi.mock("./use-message-scroll.ts", () => ({ useMessageScroll: () => ({ bottom: null }) }));
vi.mock("./conversation-messages.tsx", () => ({
	ConversationMessages: ({ items }: { items: CachedMessage[] }) =>
		items.map((m) => (
			<article data-message-id={m.id} key={m.id}>
				{m.body}
			</article>
		)),
}));
const row = (i: number) =>
	({
		id: String(i),
		senderId: i % 2 === 0 ? "me" : "bot",
		senderKind: i % 2 === 0 ? "person" : "bot",
		type: "text",
		replyToId: null,
		editedAt: null,
		streaming: false,
		version: 1,
		conversationId: "chat",
		createdAt: new Date(i * 60_000).toISOString(),
		body: `row ${i}`,
		attachments: [],
	}) as CachedMessage;
const context = (messages: CachedMessage[]) => ({ messages, hasEarlier: true, loadEarlier: vi.fn(), loading: false });

test.each(["subtask", "schedule_run"] as const)("a missing %s result is readable only in its own chat", (source) => {
	const result = "The first count excluded archived records.";
	const item = {
		id: "task",
		botMemberId: "bot",
		title: "Count",
		source,
		state: "completed",
		startedAt: row(1).createdAt,
		result,
	} as ItemDetail;
	const view = (
		failed = false,
		bot = "bot",
		messages: CachedMessage[] = [],
		overrides: Partial<ItemDetail> = {},
		legacyNotice = false,
	) => (
		<MemoryRouter initialEntries={["/ai?focus=task"]}>
			<I18nextProvider i18n={createI18n("en")}>
				<FocusedMessages
					focus={{
						id: "task",
						item: { ...item, ...overrides },
						messages,
						anchor: undefined,
						failed,
						legacyNotice,
						retry: vi.fn(),
					}}
					conversation={{ id: "chat", kind: "direct", members: [{ kind: "bot", memberId: bot }] } as Conversation}
					person={undefined}
					bot={undefined}
					contacts={undefined}
					disconnected={false}
				/>
			</I18nextProvider>
		</MemoryRouter>
	);
	const { rerender } = render(view());
	const details = { name: "Task result" };
	expect(screen.queryByRole("button", details)).toBeNull();
	expect(screen.getByText(result)).toBeVisible();
	expect(screen.queryByRole("article")).toBeNull();
	rerender(view(true));
	expect(screen.queryByText(result)).toBeNull();
	expect(screen.queryByRole("button", details)).toBeNull();
	rerender(view(false, "other"));
	expect(screen.queryByText(result)).toBeNull();
	rerender(view(false, "bot", [], { relatedMessages: [row(1)] }));
	expect(screen.queryByText(result)).toBeNull();
	if (source === "subtask") {
		const notice = {
			...row(1),
			type: "task_notice",
			body: null,
			taskNotice: { id: item.id, title: item.title, status: "completed" },
		} as const;
		rerender(view(false, "bot", [], { relatedMessages: [notice] }, true));
		expect(screen.getByText(result)).toBeVisible();
		expect(screen.queryByRole("article")).toBeNull();
		rerender(view(false, "bot", [], { relatedMessages: [notice] }, false));
		expect(screen.queryByText(result)).toBeNull();
	}
	rerender(view(false, "bot", [row(2)]));
	expect(screen.getByText(result)).toBeVisible();
	rerender(view(false, "bot", [{ ...row(1), body: result }]));
	expect(screen.queryByRole("button", details)).toBeNull();
	expect(screen.getAllByText(result)).toHaveLength(1);
	rerender(view());
	expect(screen.queryByRole("button", { name: "View progress" })).toBeNull();
	expect(screen.getByText(result).closest("[data-run-sender]")).toHaveAttribute("data-run-sender", "other");
	expect(screen.getByText(item.title)).toBeVisible();
	const phone = (content: React.ReactNode) => (
		<ShellProvider value={{ mode: "mobile", left: null, meOpen: false }}>{content}</ShellProvider>
	);
	rerender(phone(view()));
	expect(screen.getByRole("heading", { name: item.title })).toBeVisible();
	expect(screen.getByText(result)).toBeVisible();
});

function Destination() {
	const { pathname, search } = useLocation();
	useFocusBack(true);
	return (
		<output>
			{pathname}
			{search}
		</output>
	);
}

function openRun(fromRecord: boolean, result = "Finished") {
	const origin = "/memory?view=recall&mode=timeline";
	const state = fromRecord ? { fromRecord: "item:task", tabLocation: origin } : null;
	const item = {
		id: "task",
		botMemberId: "bot",
		title: "Weekly review",
		source: "subtask",
		state: "completed",
		startedAt: row(1).createdAt,
		result,
	} as ItemDetail;
	const earlier = { ...item, id: "earlier", title: "Last week" };
	const view = (messages: CachedMessage[]) => (
		<MemoryRouter initialEntries={[origin, { pathname: "/ai", search: "?activity=items&focus=task", state }]}>
			<I18nextProvider i18n={createI18n("en")}>
				<Destination />
				<FocusedMessages
					focus={{
						id: item.id,
						item: { ...item, executions: [earlier, item] },
						messages,
						anchor: undefined,
						failed: false,
						retry: vi.fn(),
					}}
					conversation={{ id: "chat", kind: "direct", members: [{ kind: "bot", memberId: "bot" }] } as Conversation}
					person={undefined}
					bot={undefined}
					contacts={undefined}
					disconnected={false}
				/>
			</I18nextProvider>
		</MemoryRouter>
	);
	const { rerender } = render(view([]));
	return { origin, load: (messages: CachedMessage[]) => rerender(view(messages)) };
}

test("a report with related activity keeps one disclosure as the original messages arrive", () => {
	const { load } = openRun(false, "The weekly review is complete.\n\nFile: /Users/test/report.md");
	const details = { name: "Detailed result" };
	expect(screen.getByRole("button", details)).toBeVisible();
	load([row(2), row(3)]);
	expect(screen.getAllByRole("article")).toHaveLength(2);
	expect(screen.getAllByRole("button", details)).toHaveLength(1);
	expect(screen.getAllByText("The weekly review is complete.")).toHaveLength(1);
	fireEvent.click(screen.getByRole("button", details));
	load([row(2), row(3)]);
	expect(screen.getByRole("button", { ...details, expanded: true })).toBeVisible();
	expect(screen.getAllByText(/report.md/)).toHaveLength(1);
});

test.each([true, false])(
	"ordinary related runs fold the same way with or without a record opener (%s)",
	(fromRecord) => {
		openRun(fromRecord);
		expect(screen.getByText("Finished")).toBeVisible();
		expect(screen.queryByRole("link", { name: /Last week/ })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Related activity", expanded: false }));
		expect(screen.getByRole("link", { name: /Last week/ })).toHaveAttribute("href", "/ai?activity=items&focus=earlier");
		expect(Boolean(screen.queryByRole("button", { name: "Item actions" }))).toBe(fromRecord);
	},
);

test("a completed task can return to its record or the exact filtered list", () => {
	const { origin } = openRun(true);
	fireEvent.click(screen.getByRole("button", { name: "Item actions" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Record" }));
	expect(screen.getByRole("status")).toHaveTextContent(`${origin}&record=item%3Atask`);
});

test("Back goes straight to the filtered list that opened the task", () => {
	const { origin } = openRun(true);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(screen.getByRole("status")).toHaveTextContent(origin);
});

test("the gap precedes the loaded range and duplicate linked messages do not reappear in context", () => {
	const main = context([row(4), row(5), row(5), row(6), row(7)]);
	const selected = [row(2), row(5)];
	expect(
		focusSections(selected, main).map((s) =>
			s.kind === "earlier" ? s.kind : [s.kind, ...s.messages.map((m) => m.id)],
		),
	).toEqual([["related", "2"], "earlier", ["other", "4"], ["related", "5"], ["other", "6", "7"]]);
	expect(selected.map((m) => m.id)).toEqual(["2", "5"]);
});

test("leading, middle and trailing messages open independently, in batches closest to the topic", () => {
	const main = context(Array.from({ length: 45 }, (_, i) => row(i)));
	const selected = [row(20), row(24)];
	render(
		<MemoryRouter initialEntries={["/ai?focus=task"]}>
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<FocusedMessages
					focus={{
						id: "task",
						item: {
							id: "task",
							botMemberId: "bot",
							title: "Count",
							source: "subtask",
							startedAt: row(0).createdAt,
							state: "running",
						} as ItemDetail,
						messages: selected,
						anchor: selected[1],
						context: main,
						failed: false,
						retry: vi.fn(),
					}}
					conversation={{ id: "chat", kind: "direct", members: [{ kind: "bot", memberId: "bot" }] } as Conversation}
					person={{ id: "me" } as Member}
					bot={undefined}
					contacts={undefined}
					disconnected={false}
				/>
			</I18nextProvider>
		</MemoryRouter>,
	);
	const displayed = () => screen.getAllByRole("article").map((a) => a.dataset.messageId);
	expect(displayed()).toEqual(["20", "24"]);
	fireEvent.click(screen.getByRole("button", { name: "加载更早对话" }));
	expect(main.loadEarlier).toHaveBeenCalledOnce();
	const [leading, trailing] = screen.getAllByRole("button", { name: "展开另 20 条消息" });
	if (!leading || !trailing) throw new Error("Expected two independent runs");
	const middle = screen.getByRole("button", { name: "展开另 3 条消息" });
	fireEvent.click(middle);
	expect(displayed()).toEqual(["20", "21", "22", "23", "24"]);
	expect(middle).toHaveAccessibleName("收起其他消息");
	fireEvent.click(middle);
	expect(middle).toHaveAttribute("aria-expanded", "false");
	fireEvent.click(leading);
	fireEvent.click(trailing);
	const inside = (button: HTMLElement) => {
		const region = document.getElementById(button.getAttribute("aria-controls") ?? "");
		if (!region) throw new Error("Missing controlled messages");
		return within(region);
	};
	expect(inside(leading).getAllByRole("article")[0]).toHaveTextContent("row 8");
	expect(inside(trailing).getAllByRole("article").at(-1)).toHaveTextContent("row 36");
	fireEvent.click(inside(trailing).getByRole("button", { name: "查看更多" }));
	expect(inside(trailing).getAllByRole("article")).toHaveLength(20);
	expect(selected.map((m) => m.id)).toEqual(["20", "24"]);
});

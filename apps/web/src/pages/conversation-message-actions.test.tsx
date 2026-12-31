// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as presentation from "@yonder/chat-presentation";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { ComposerQuoteBar, ComposerQuoteContext } from "../app/composer-quote.tsx";
import { ConversationMessages, isOwnedBotChat, messageMenuRows } from "./conversation-messages.tsx";
import { selectedShareText } from "./message-action-dialogs.tsx";
import { rowPreview } from "./message-preview.ts";

const self: ConversationMember = {
	memberId: "self",
	kind: "person",
	handle: "self",
	displayName: "小林",
	avatarUrl: null,
};
const other: ConversationMember = { ...self, memberId: "other", handle: "other", displayName: "小陈" };
const bot: ConversationMember = { ...self, memberId: "bot", kind: "bot", handle: "guide", displayName: "向导 Bot" };
const person: Member = {
	...self,
	id: self.memberId,
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt: "2026-11-01T00:00:00Z",
	version: 1,
};
const ownedBot: Member = { ...person, ...bot, id: bot.memberId, ownerId: person.id };
const direct: Conversation = {
	id: "dm",
	kind: "direct",
	title: null,
	members: [self, other],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};
const group: Conversation = {
	...direct,
	id: "group",
	kind: "group",
	members: [self, other, bot],
	ownerId: other.memberId,
};
const botChat: Conversation = { ...direct, members: [self, bot] };
const visitorChat: Conversation = {
	...botChat,
	visit: {
		role: "visitor",
		botId: bot.memberId,
		id: "visit",
		state: "open",
		trialSent: 0,
		trialLimit: 1,
	},
};
const now = Date.parse("2026-11-27T09:00:00Z");

function message(sender = self, extra: Partial<CachedMessage> = {}): CachedMessage {
	return {
		id: `msg-${sender.memberId}`,
		conversationId: direct.id,
		senderId: sender.memberId,
		senderKind: sender.kind,
		type: "text",
		body: "测试内容",
		streaming: false,
		attachments: [],
		replyToId: null,
		createdAt: new Date(now - 60_000).toISOString(),
		editedAt: null,
		version: 1,
		...extra,
	};
}

function menu(conversation: Conversation, item: CachedMessage, feedback = vi.fn()) {
	const t = (key: string) => key;
	return messageMenuRows(item, t, {
		conversation,
		personId: self.memberId,
		ownedBotChat: isOwnedBotChat(conversation, person, ownedBot, undefined),
		mention: conversation.kind === "group" && item.senderId !== self.memberId ? vi.fn() : undefined,
		onQuote: vi.fn(),
		onCopied: vi.fn(),
		actions: { forward: vi.fn(), feedback, recall: vi.fn(), delete: vi.fn() },
		now,
	});
}

test("task links belong to the owner's private menu and do not depend on the loaded status page", () => {
	const open = vi.fn();
	const topics = [
		{ id: "a", title: "归档" },
		{ id: "b", title: "归档" },
	];
	const linked = (conversation: Conversation, messageRow: CachedMessage, links = topics) =>
		messageMenuRows(messageRow, (key) => key, {
			conversation,
			personId: person.id,
			ownedBotChat: isOwnedBotChat(conversation, person, ownedBot, undefined),
			onCopied: vi.fn(),
			topics: links,
			onOpenItem: open,
		}).filter((row) => row.id === "viewItem");
	const reply = message(bot);
	expect(linked(botChat, reply, topics.slice(0, 1))[0]?.label).toBe("tasks.viewItem");
	const menu = linked(botChat, reply);
	expect(new Set(menu.map((row) => row.key)).size).toBe(2);
	expect(menu.map((row) => row.label)).toEqual(["tasks.viewItem 1 · 归档", "tasks.viewItem 2 · 归档"]);
	for (const row of menu) row.run();
	expect(open.mock.calls).toEqual([["a"], ["b"]]);
	for (const other of [visitorChat, group, direct]) expect(linked(other, reply)).toHaveLength(0);
	expect(linked(botChat, message(bot, { streaming: true }))).toHaveLength(0);
	expect(linked(botChat, message(bot, { meeting: { id: "a", title: "归档" } }))).toHaveLength(0);
});

test("only an eligible private Bot conversation lets the owner save a source to Records", () => {
	const record = vi.fn();
	const rows = (conversation: Conversation, item: CachedMessage) =>
		messageMenuRows(item, (key) => key, {
			conversation,
			personId: self.memberId,
			ownedBotChat: isOwnedBotChat(conversation, person, ownedBot, undefined),
			onCopied: vi.fn(),
			actions: { record, forward: vi.fn(), feedback: vi.fn(), recall: vi.fn(), delete: vi.fn() },
		}).find((row) => row.id === "record");
	const answer = message(bot);
	rows(botChat, answer)?.run();
	expect(record).toHaveBeenCalledWith(answer);
	const recording = message(bot, { meeting: { id: "meeting", title: "Test" } });
	rows(botChat, recording)?.run();
	expect(record).toHaveBeenCalledWith(recording);
	for (const conversation of [group, direct, visitorChat]) expect(rows(conversation, answer)).toBeUndefined();
	expect(rows(botChat, message(bot, { recalled: { at: new Date(now).toISOString(), by: "sender" } }))).toBeUndefined();
	expect(rows(botChat, message(bot, { streaming: true }))).toBeUndefined();
});

const actions = ["copy", "quote", "forward"];
test.each([
	{ name: "human DM, self", chat: direct, sender: self, rows: ["recall", "delete"], hardDelete: false },
	{ name: "human DM, peer", chat: direct, sender: other, rows: ["delete"], hardDelete: false },
	{ name: "group, self", chat: group, sender: self, rows: ["recall", "delete"], hardDelete: false },
	{ name: "group, peer", chat: group, sender: other, rows: ["mention", "delete"], hardDelete: false },
	{ name: "group, Bot", chat: group, sender: bot, rows: ["mention", "like", "dislike", "delete"], hardDelete: false },
	{ name: "own Bot DM, self", chat: botChat, sender: self, rows: ["delete"], hardDelete: true },
	{ name: "own Bot DM, Bot", chat: botChat, sender: bot, rows: ["like", "dislike", "delete"], hardDelete: true },
	{ name: "visitor, self", chat: visitorChat, sender: self, rows: ["delete"], hardDelete: false },
	{ name: "visitor, Bot", chat: visitorChat, sender: bot, rows: ["like", "dislike", "delete"], hardDelete: false },
])("$name lists only eligible actions and the right delete scope", ({ chat, sender, rows, hardDelete }) => {
	const result = menu(chat, message(sender));
	expect(result.map(({ id }) => id)).toEqual([...actions, ...rows]);
	expect(result.at(-1)?.label).toBe(hardDelete ? "chat.deleteMessage" : "chat.deleteMessageForMe");
});

test.each([direct, group])("recall closes at exactly five minutes in $kind", (chat) => {
	for (const [age, recall] of [
		[299_999, true],
		[300_000, false],
		[300_001, false],
	] as const) {
		const item = message(self, { createdAt: new Date(now - age).toISOString() });
		expect(menu(chat, item).some(({ id }) => id === "recall")).toBe(recall);
	}
});

test.each([self, other, bot])("a group owner can recall old messages by $kind $memberId", (sender) => {
	const item = message(sender, { createdAt: new Date(now - 3_600_000).toISOString() });
	expect(menu({ ...group, ownerId: self.memberId }, item).some(({ id }) => id === "recall")).toBe(true);
	expect(menu(group, item).some(({ id }) => id === "recall")).toBe(false);
});

test.each([
	{ type: "system" },
	{ type: "task_notice" },
	{ recalled: { at: "2026-11-27T09:00:00Z", by: "sender" } },
	{ questionCard: {} as NonNullable<CachedMessage["questionCard"]> },
	{ options: ["A", "B"] },
	{ sendFailed: true },
	{ run: { status: "failed" } as NonNullable<CachedMessage["run"]> },
	{ scheduleNotice: { id: "scheduled", title: "Missed", reason: "missed" } },
	{ burstNotice: { reason: "limit" } },
	{ streaming: true },
	{ pending: true },
] satisfies Partial<CachedMessage>[])("a non-actionable row has no menu (%o)", (fields) => {
	expect(menu(group, message(self, fields))).toEqual([]);
	expect(menu({ ...direct, kind: "system" }, message())).toEqual([]);
});

test("attachment-only messages have no copy action, and visible cards cannot be forwarded", () => {
	expect(
		menu(
			group,
			message(self, {
				body: null,
				attachments: [{ id: "asset", name: "plan.pdf", mimeType: "application/pdf", kind: "file", size: 10 }],
			}),
		).map(({ id }) => id),
	).toEqual(["quote", "forward", "recall", "delete"]);
	expect(
		menu(
			group,
			message(self, {
				body: null,
				voice: { durationMs: 1400, transcription: "pending" },
				attachments: [{ id: "voice", name: "voice.m4a", mimeType: "audio/mp4", kind: "audio", size: 120 }],
			}),
		).map(({ id }) => id),
	).toContain("forward");
	expect(menu(group, message(bot, { cardId: "agent-card" })).map(({ id }) => id)).toEqual([
		"copy",
		"quote",
		"mention",
		"like",
		"dislike",
		"delete",
	]);
});

test.each([
	{ feedback: "up", id: "like", cancellation: "chat.cancelLike", other: "dislike", change: "down" },
	{ feedback: "down", id: "dislike", cancellation: "chat.cancelDislike", other: "like", change: "up" },
] as const)("clicking selected feedback $feedback cancels, and the opposite replaces it", (row) => {
	const item = message(bot, { feedback: row.feedback });
	const vote = vi.fn();
	const result = menu(group, item, vote);
	const cancellation = result.find(({ id }) => id === row.id);
	expect(cancellation?.label).toBe(row.cancellation);
	cancellation?.run();
	result.find(({ id }) => id === row.other)?.run();
	expect(vote.mock.calls).toEqual([
		[item, null],
		[item, row.change],
	]);
});

const i18n = createI18n("zh-CN");
test("updating a bot reply only parses the changed body in a full page of direct chat", () => {
	const parse = vi.spyOn(presentation, "parseMessage");
	try {
		const history = Array.from({ length: 30 }, (_, index) =>
			message(index % 2 ? bot : self, { id: String(index), body: `**历史** ${index}` }),
		);
		const view = (body: string) => (
			<I18nextProvider i18n={i18n}>
				<ConversationMessages
					conversation={botChat}
					person={person}
					bot={ownedBot}
					items={[...history, message(bot, { body })]}
					hasFullHistory={false}
					disconnected={false}
					retrying={false}
					onResend={undefined}
					onRetry={vi.fn()}
				/>
			</I18nextProvider>
		);
		const { container, rerender } = render(view("原回复"));
		expect(parse).toHaveBeenCalledTimes(history.length + 1);
		parse.mockClear();
		rerender(view("新回复"));
		expect(container).toHaveTextContent("新回复");
		expect(parse).toHaveBeenCalledTimes(1);
	} finally {
		parse.mockRestore();
	}
});

function renderMessages(items: CachedMessage[], conversation: Conversation, wrap = (content: ReactNode) => content) {
	return render(
		<I18nextProvider i18n={i18n}>
			{wrap(
				<ConversationMessages
					conversation={conversation}
					person={person}
					items={items}
					hasFullHistory={false}
					disconnected={false}
					retrying={false}
					onResend={vi.fn()}
					onRetry={vi.fn()}
					onOpenMember={vi.fn()}
					messageActions={{ recall: vi.fn(), delete: vi.fn(), forward: vi.fn(), feedback: vi.fn() }}
				/>,
			)}
		</I18nextProvider>,
	);
}

test("recalled lines break sender runs and have no avatar, bubble, text or menu", () => {
	const recalledAt = new Date(now).toISOString();
	const { container } = renderMessages(
		[
			message(self, { body: "before" }),
			message(self, { id: "recall-self", body: "removed text", recalled: { at: recalledAt, by: "sender" } }),
			message(self, { id: "after", body: "after" }),
			message(other, { id: "recall-peer", body: null, recalled: { at: recalledAt, by: "sender" } }),
			message(bot, { id: "recall-owner", body: null, recalled: { at: recalledAt, by: "owner" } }),
		],
		group,
	);
	const timeline = within(container);
	expect(timeline.queryByText("removed text")).toBeNull();
	expect([...container.querySelectorAll("[data-message-run]")]).toHaveLength(2);
	for (const text of ["你撤回了一条消息", "小陈撤回了一条消息", "群主撤回了向导 Bot的一条消息"]) {
		const line = timeline.getByText(text).closest('[data-message-system][role="note"]');
		if (!line) throw new Error("Missing recall notice");
		expect(line).toHaveAttribute("data-message-system");
		expect(line.closest("[data-message-run]")).toBeNull();
		expect(line.querySelector(".message-bubble, button, [data-message-sender-avatar]")).toBeNull();
		fireEvent.contextMenu(line);
		expect(screen.queryByRole("menu")).toBeNull();
	}
});

test.each([direct, group])("reopening a $kind menu rechecks recall expiry and quotes the correct sender", (chat) => {
	vi.useFakeTimers({ toFake: ["Date"] });
	try {
		vi.setSystemTime(now);
		const item = message(self, {
			conversationId: chat.id,
			body: "你".repeat(81),
			createdAt: new Date(now - 299_999).toISOString(),
		});
		const setQuote = vi.fn();
		const { container } = renderMessages([item], chat, (content) => (
			<ComposerQuoteContext value={{ conversationId: chat.id, quote: undefined, setQuote }}>
				{content}
			</ComposerQuoteContext>
		));
		const bubble = container.querySelector(".message-bubble");
		if (!bubble) throw new Error("Missing message bubble");
		fireEvent.contextMenu(bubble);
		expect(screen.getByRole("menuitem", { name: "撤回" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("menuitem", { name: "回复" }));
		expect(setQuote).toHaveBeenCalledWith({
			senderName: self.displayName,
			direct: chat.kind === "direct",
			replyTo: { id: item.id, senderId: self.memberId, snippet: "你".repeat(80) },
		});
		render(
			<I18nextProvider i18n={i18n}>
				<ComposerQuoteContext value={{ conversationId: chat.id, quote: setQuote.mock.calls[0]?.[0], setQuote }}>
					<ComposerQuoteBar />
				</ComposerQuoteContext>
			</I18nextProvider>,
		);
		const byline = screen.getByText(self.displayName, { selector: "strong" });
		if (chat.kind === "direct") expect(byline).toHaveClass("sr-only");
		else expect(byline).not.toHaveClass("sr-only");
		vi.setSystemTime(now + 1);
		fireEvent.contextMenu(bubble);
		expect(screen.queryByRole("menuitem", { name: "撤回" })).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("a sent quote is below and outside the reply's only bubble", () => {
	const original = message(other, { body: "原消息" });
	const reply = message(self, {
		body: "回复内容",
		replyToId: original.id,
		replyTo: { id: original.id, senderId: original.senderId, snippet: "原消息" },
	});
	const { container } = renderMessages([original, reply], direct);
	const entry = container.querySelector(`[data-message-id="${reply.id}"]`);
	const bubble = screen.getByText("回复内容").closest(".message-bubble");
	const quote = screen.getByText("小陈: 原消息").closest("[data-message-quote]");
	expect(bubble).toBeInTheDocument();
	expect(entry?.querySelectorAll(".message-bubble")).toHaveLength(1);
	expect(quote).toBeInTheDocument();
	expect(bubble?.nextElementSibling).toBe(quote);
});

test("preview summaries leave the private Bot message menu unchanged", () => {
	const actionsFor = (item: CachedMessage) => menu(botChat, item).map(({ id }) => id);
	expect(actionsFor(message(bot, { briefSummary: "short" }))).toEqual(actionsFor(message(bot)));
});

test("the chat list keeps the original message and ignores empty or human summaries", () => {
	const last = { ...message(bot), body: "full text", briefSummary: "short" };
	const preview = (entry: typeof last) =>
		rowPreview({ ...botChat, lastMessage: entry } as Conversation, createI18n("zh-CN").t);
	expect(preview(last)).toBe("short");
	expect(last.body).toBe("full text");
	expect(preview({ ...last, briefSummary: " " })).toBe("full text");
	expect(preview({ ...last, senderKind: "person" })).toBe("full text");
	expect(preview({ ...last, body: "" })).toBeUndefined();
});

test("external forwarding uses only the selected live text, never partial mixed messages or stale copies", () => {
	const first = message(self, { id: "a", body: "selected" });
	const second = message(bot, { id: "b", body: "reply" });
	const items = [first, message(other, { body: "private" }), second];
	expect(selectedShareText(items, ["a", "b"])).toBe("selected\n\nreply");
	expect(selectedShareText(items, ["a", "gone"])).toBeUndefined();
	expect(
		selectedShareText([first, { ...second, recalled: { at: new Date(now).toISOString(), by: "sender" } }], ["a", "b"]),
	).toBeUndefined();
	expect(
		selectedShareText(
			[
				{
					...first,
					attachments: [{ id: "asset", name: "plan.pdf", mimeType: "application/pdf", kind: "file", size: 10 }],
				},
			],
			["a"],
		),
	).toBeUndefined();
});

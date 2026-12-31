// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, Message } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { type ReactNode, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { AskMainBotProvider } from "../app/ask-main-bot.tsx";
import { ComposerQuoteBar, ComposerQuoteContext, type DraftQuote, quoteInput } from "../app/composer-quote.tsx";
import { useTaskPreset } from "../app/use-task-preset.ts";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { ChatShareDialog } from "./chat-share-dialog.tsx";
import { ForwardMessageDialog } from "./forward-message-dialog.tsx";
import { ForwardedHistory } from "./forwarded-history.tsx";
import { SharedMinutes } from "./meeting-message-card.tsx";
import { MessageDeleteDialog, shareText } from "./message-action-dialogs.tsx";
import { MessageQuote, quoteSnippet } from "./message-quote.tsx";

const api = vi.hoisted(() => ({
	conversations: vi.fn(),
	forward: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useConversations: api.conversations,
	useContacts: () => ({ data: { items: [] } }),
	useBot: () => undefined,
	useForwardMessage: () => ({ mutateAsync: api.forward }),
}));

function english(children: ReactNode) {
	return <I18nextProvider i18n={createI18n("en")}>{children}</I18nextProvider>;
}

const source: Message = {
	id: "source",
	conversationId: "chat",
	senderId: "alice",
	senderKind: "person",
	type: "text",
	body: "Original text",
	attachments: [],
	replyToId: null,
	createdAt: "2026-11-27T00:00:00Z",
	editedAt: null,
	streaming: false,
	version: 1,
};
const quoted = { id: source.id, senderId: source.senderId, snippet: "Original text" };

function QuotedComposer({ initial }: { initial: DraftQuote }) {
	const [quote, setQuote] = useState<DraftQuote | undefined>(initial);
	return (
		<ComposerQuoteContext value={{ conversationId: source.conversationId, quote, setQuote }}>
			<ComposerQuoteBar />
		</ComposerQuoteContext>
	);
}

test("composer shows the author and up to 80 code points, and cancel removes the outgoing reference", () => {
	const snippet = "🪴".repeat(80);
	const quote: DraftQuote = {
		senderName: "Alice",
		replyTo: { ...quoted, snippet: quoteSnippet({ ...source, body: `   ${snippet}尾   ` }) },
	};
	render(english(<QuotedComposer initial={quote} />));
	expect(screen.getByText("Alice")).toBeVisible();
	expect(screen.getByText(snippet)).toBeVisible();
	expect(quoteInput(quote)).toEqual({ replyToId: source.id, replyTo: { ...quoted, snippet } });
	fireEvent.click(screen.getByRole("button", { name: "Cancel reply" }));
	expect(screen.queryByText(snippet)).not.toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Cancel reply" })).not.toBeInTheDocument();
	expect(quoteInput(undefined)).toEqual({});
});

test("a reading source remains a quote, not a reply to a message", () => {
	const cancelReadingQuote = vi.fn();
	const setQuote = vi.fn();
	render(
		english(
			<ComposerQuoteContext
				value={{
					conversationId: source.conversationId,
					quote: undefined,
					setQuote,
					readingQuote: { label: "Notes", text: "A paragraph from a file" },
					cancelReadingQuote,
				}}
			>
				<ComposerQuoteBar />
			</ComposerQuoteContext>,
		),
	);
	expect(screen.queryByRole("button", { name: "Cancel reply" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Cancel quote" }));
	expect(cancelReadingQuote).toHaveBeenCalledOnce();
	expect(setQuote).not.toHaveBeenCalled();
});

test("quote block uses the server's preview and targets the original, with safe recalled and missing states", () => {
	const jump = vi.fn();
	const view = (replyTo: typeof quoted & { recalled?: true; missing?: true }) =>
		english(<MessageQuote replyTo={replyTo} senderName="Alice" onJump={jump} />);
	const { rerender } = render(view(quoted));
	const quote = screen.getByRole("button", { name: "Alice: Original text" });
	fireEvent.click(quote);
	expect(jump).toHaveBeenCalledExactlyOnceWith(source.id, true, quote);

	rerender(view({ ...quoted, recalled: true }));
	expect(screen.getByRole("button", { name: "This message was recalled" })).toBeVisible();
	expect(screen.queryByText(quoted.snippet)).not.toBeInTheDocument();

	rerender(view({ ...quoted, missing: true }));
	expect(screen.getByText("This message is unavailable")).toBeVisible();
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
	expect(screen.queryByText(quoted.snippet)).not.toBeInTheDocument();
});

const conversation = (id: string, title: string, overrides: Partial<Conversation> = {}): Conversation => ({
	id,
	title,
	kind: "direct",
	members: ["self", id].map((memberId) => ({
		memberId,
		kind: "person",
		handle: memberId,
		displayName: memberId === id ? title : "Me",
		avatarUrl: null,
	})),
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
	...overrides,
});

test("forward filters conversations, sends selected targets, and retries only failures with their original nonce", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: {
			items: [
				conversation("alice", "Alice"),
				conversation("design", "Design group", { kind: "group" }),
				conversation("closed", "Closed group", { kind: "group", closedReason: "dissolved" }),
				conversation("system", "System notifications", { kind: "system" }),
			],
		},
	});
	api.forward
		.mockReset()
		.mockResolvedValueOnce({})
		.mockRejectedValueOnce(new Error("unavailable"))
		.mockResolvedValueOnce({});
	const close = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ChatShareDialog messageId={source.id} personId="self" onClose={close} />
			</AppNoticeProvider>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	const dialog = within(screen.getByRole("dialog", { name: "Chats" }));
	fireEvent.click(dialog.getByRole("button", { name: "Select" }));

	const send = dialog.getByRole("button", { name: "Send (0)" });
	expect(send).toBeDisabled();
	expect(dialog.queryByRole("checkbox", { name: "Closed group" })).not.toBeInTheDocument();
	expect(dialog.queryByRole("checkbox", { name: "System notifications" })).not.toBeInTheDocument();
	fireEvent.click(dialog.getByRole("checkbox", { name: "Alice" }));
	const search = dialog.getByRole("searchbox", { name: "Search conversations" });
	fireEvent.change(search, { target: { value: "design" } });
	expect(dialog.queryByRole("checkbox", { name: "Alice" })).not.toBeInTheDocument();
	fireEvent.click(dialog.getByRole("checkbox", { name: "Design group" }));
	fireEvent.click(dialog.getByRole("button", { name: "Send (2)" }));
	expect(await dialog.findByText("Not sent: 1")).toBeVisible();
	expect(document.querySelector(".app-notice-status")).toBeEmptyDOMElement();
	expect(close).not.toHaveBeenCalled();
	expect(api.forward).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining({ messageId: source.id, conversationId: "alice", clientNonce: expect.any(String) }),
	);
	expect(api.forward).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining({ messageId: source.id, conversationId: "design", clientNonce: expect.any(String) }),
	);
	expect(api.forward.mock.calls[0]?.[0].clientNonce).not.toBe(api.forward.mock.calls[1]?.[0].clientNonce);
	expect(dialog.getByText("Design group")).toBeVisible();
	expect(dialog.queryByRole("checkbox", { name: "Alice" })).not.toBeInTheDocument();
	fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(screen.getByText("Shared").closest(".app-notice")).toHaveAttribute("data-tone", "success");
	expect(api.forward).toHaveBeenCalledTimes(3);
	expect(api.forward.mock.calls[2]).toEqual(api.forward.mock.calls[1]);
});

test("batch forward deduplicates sources, preserves order on retry, and completes only after all deliveries succeed", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("alice", "Alice"), conversation("bob", "Bob")] },
	});
	api.forward
		.mockReset()
		.mockResolvedValue({})
		.mockResolvedValueOnce({})
		.mockRejectedValueOnce(new Error("unavailable"));
	const close = vi.fn();
	const complete = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ChatShareDialog
					messageIds={["first", "second", "third", "second"]}
					personId="self"
					onClose={close}
					onComplete={complete}
				/>
			</AppNoticeProvider>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	const dialog = within(screen.getByRole("dialog", { name: "Chats" }));
	fireEvent.click(dialog.getByRole("button", { name: "Select" }));

	fireEvent.click(dialog.getByRole("checkbox", { name: "Alice" }));
	fireEvent.click(dialog.getByRole("checkbox", { name: "Bob" }));
	fireEvent.click(dialog.getByRole("button", { name: "Send (2)" }));

	expect(await dialog.findByText("Not sent: 2")).toBeVisible();
	expect(document.querySelector(".app-notice-status")).toBeEmptyDOMElement();
	expect(dialog.getByText("Alice")).toBeVisible();
	expect(dialog.queryByText(/Bob/)).toBeNull();
	expect(close).not.toHaveBeenCalled();
	expect(complete).not.toHaveBeenCalled();
	const deliveries = () => api.forward.mock.calls.map(([{ conversationId, messageId }]) => [conversationId, messageId]);
	expect(deliveries()).toEqual([
		["alice", "first"],
		["alice", "second"],
		["bob", "first"],
		["bob", "second"],
		["bob", "third"],
	]);

	fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(complete).toHaveBeenCalledOnce();
	expect(deliveries().slice(5)).toEqual([
		["alice", "second"],
		["alice", "third"],
	]);
	expect(api.forward.mock.calls[5]).toEqual(api.forward.mock.calls[1]);
	expect(new Set(api.forward.mock.calls.map(([{ clientNonce }]) => clientNonce)).size).toBe(6);
});

test.each([
	{ ownedBotChat: false, consequence: "This only deletes your copy of the message." },
	{
		ownedBotChat: true,
		consequence: "This deletes the message from the chat and affects the assistant’s context for future replies.",
	},
])("delete confirmation explains consequences (owned Bot: $ownedBotChat)", ({ ownedBotChat, consequence }) => {
	const close = vi.fn();
	const remove = vi.fn();
	const view = (busy: boolean, error?: unknown) =>
		english(
			<MessageDeleteDialog ownedBotChat={ownedBotChat} busy={busy} onClose={close} onDelete={remove} error={error} />,
		);
	const { rerender } = render(view(false));
	const dialog = within(screen.getByRole("dialog", { name: "Delete message?" }));
	expect(dialog.getByText(consequence)).toBeVisible();
	expect(remove).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
	expect(close).toHaveBeenCalledOnce();
	expect(remove).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Delete" }));
	expect(remove).toHaveBeenCalledOnce();

	rerender(view(true));
	expect(dialog.getByRole("button", { name: "Delete" })).toBeDisabled();
	expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
	rerender(view(false, new ApiError({ code: "not_allowed", status: 403, message: "Forbidden" })));
	expect(dialog.getByRole("alert")).toHaveTextContent("You don’t have permission to do that.");
});

test("a recording quote can be dismissed independently of a quoted message", () => {
	const dismiss = vi.fn();
	const setQuote = vi.fn();
	render(
		english(
			<ComposerQuoteContext
				value={{
					conversationId: source.conversationId,
					quote: { replyTo: quoted, senderName: "Alice" },
					setQuote,
					recording: { id: "mtg_test", dismiss },
				}}
			>
				<ComposerQuoteBar />
			</ComposerQuoteContext>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Omit recording for this message" }));
	expect(dismiss).toHaveBeenCalledOnce();
	expect(setQuote).not.toHaveBeenCalled();
	expect(screen.getByText(quoted.snippet)).toBeVisible();
});

test("preview retries a blocked sequence only for the recipient whose first message failed", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("alice", "Alice"), conversation("bob", "Bob")] },
	});
	api.forward.mockReset().mockResolvedValue({}).mockRejectedValueOnce(new Error("unavailable"));
	const complete = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ForwardMessageDialog
					messageIds={["first", "second", "first"]}
					personId="self"
					onClose={vi.fn()}
					onComplete={complete}
				/>
			</AppNoticeProvider>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Forward individually" }));
	const dialog = within(screen.getByRole("dialog", { name: "Forward 2 messages" }));
	for (const name of ["Alice", "Bob"]) fireEvent.click(dialog.getByRole("checkbox", { name }));
	fireEvent.click(dialog.getByRole("button", { name: "Forward" }));
	expect(await screen.findByText("Forwarded: 2. Failed: 2.")).toBeVisible();
	expect(dialog.getByRole("checkbox", { name: "Alice" })).toBeChecked();
	expect(dialog.queryByRole("checkbox", { name: "Bob" })).toBeNull();
	expect(complete).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(complete).toHaveBeenCalledOnce());
	expect(api.forward.mock.calls.map(([{ conversationId, messageId }]) => [conversationId, messageId])).toEqual([
		["alice", "first"],
		["bob", "first"],
		["bob", "second"],
		["alice", "first"],
		["alice", "second"],
	]);
	expect(api.forward.mock.calls[3]).toEqual(api.forward.mock.calls[0]);
});

test("merged forwarding makes one ordered request per chosen conversation", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("alice", "Alice"), conversation("bob", "Bob")] },
	});
	api.forward.mockReset().mockResolvedValue({});
	const close = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ForwardMessageDialog messageIds={["first", "second", "first"]} personId="self" onClose={close} />
			</AppNoticeProvider>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Forward as one" }));
	fireEvent.click(screen.getByRole("checkbox", { name: "Alice" }));
	expect(api.forward).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Forward" }));
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(api.forward).toHaveBeenCalledExactlyOnceWith({
		conversationId: "alice",
		messageId: "first",
		messageIds: ["first", "second"],
		clientNonce: expect.any(String),
	});
});
test("a received history opens read-only and quotes the full snapshot only on request", () => {
	const ask = vi.fn();
	const rows = ["One", "Two", "Three", "Four"].map((body) => ({
		senderName: "Alice",
		createdAt: source.createdAt,
		body,
		attachmentIds: [],
	}));
	const message = { ...source, body: rows.map((row) => row.body).join("\n"), forwardedMessages: rows };
	render(
		english(
			<AskMainBotProvider value={ask}>
				<ForwardedHistory message={message} />
			</AskMainBotProvider>,
		),
	);
	expect(screen.queryByText("Four")).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Chat history · 4 messages" }));
	expect(screen.getByText("Four")).toBeVisible();
	expect(ask).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Ask my assistant about this quote" }));
	expect(ask).toHaveBeenCalledExactlyOnceWith(
		{ title: "Chat history · 4 messages", text: message.body, preserveQuote: true },
		true,
	);
});

test("invalid merged size keeps the selection and explains how to reduce it", async () => {
	api.conversations.mockReturnValue({ isSuccess: true, data: { items: [conversation("alice", "Alice")] } });
	api.forward
		.mockReset()
		.mockRejectedValue(new ApiError({ status: 400, code: "invalid_request", message: "Invalid request" }));
	const complete = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ForwardMessageDialog
					messageIds={["first", "second"]}
					personId="self"
					onClose={vi.fn()}
					onComplete={complete}
				/>
			</AppNoticeProvider>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Forward as one" }));
	fireEvent.click(screen.getByRole("checkbox", { name: "Alice" }));
	fireEvent.click(screen.getByRole("button", { name: "Forward" }));
	expect(await screen.findByText(/Merge up to 100 messages/)).toBeVisible();
	expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
	expect(complete).not.toHaveBeenCalled();
});

test("the main Bot receives the full history without replacing existing text or a quote", () => {
	const primary = conversation("main", "Bot", { isPrimary: true });
	const setReadingQuote = vi.fn();
	const text = "x".repeat(64000);
	const run = (hasQuote: boolean) => {
		const draft = {
			text: "already typing",
			readingQuote: undefined,
			setText: vi.fn(),
			revision: 0,
			sending: false,
			files: [],
			quote: hasQuote ? { replyTo: quoted, senderName: "Alice" } : undefined,
			loaded: true,
			setReadingQuote,
		};
		const { result, unmount } = renderHook(
			() =>
				useTaskPreset({
					primary,
					person: { id: "self" },
					conversation: primary,
					draft,
					path: "/ai",
					open: vi.fn(),
				}),
			{ wrapper: ({ children }) => english(<AppNoticeProvider>{children}</AppNoticeProvider>) },
		);
		act(() => result.current.ask({ title: "history", text, preserveQuote: true }, true));
		expect(draft.text).toBe("already typing");
		unmount();
	};
	run(true);
	expect(setReadingQuote).not.toHaveBeenCalled();
	run(false);
	expect(setReadingQuote).toHaveBeenCalledExactlyOnceWith({ label: "history", text });
});

test("only a meeting ID and delivery target are submitted for the owner's minutes", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("design", "Design", { kind: "group" })] },
	});
	api.forward.mockReset().mockResolvedValue({});
	const close = vi.fn();
	render(
		english(
			<AppNoticeProvider>
				<ForwardMessageDialog meetingId="recording-a" personId="self" onClose={close} />
			</AppNoticeProvider>,
		),
	);
	expect(screen.getByText(/Audio, transcripts and private notes/)).toBeVisible();
	fireEvent.click(screen.getByRole("checkbox", { name: "Design" }));
	expect(api.forward).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Forward" }));
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(api.forward).toHaveBeenCalledExactlyOnceWith({
		meetingId: "recording-a",
		conversationId: "design",
		clientNonce: expect.any(String),
	});
});

test("minutes preserve attribution in a private draft and are forwarded by the visible message ID", async () => {
	const ask = vi.fn();
	const recording = {
		title: "Planning",
		authorName: "Alice",
		startedAt: Date.parse("2026-11-25T08:00:00Z"),
		endedAt: Date.parse("2026-11-25T09:00:00Z"),
	};
	const message = { ...source, sharedMinutes: recording, body: "## A confirmed delivery date" };
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("bot", "My Bot", { isPrimary: true })] },
	});
	api.forward.mockReset().mockResolvedValue({});
	render(
		english(
			<AppNoticeProvider>
				<AskMainBotProvider value={ask}>
					<SharedMinutes personId="self" message={message} />
				</AskMainBotProvider>
			</AppNoticeProvider>,
		),
	);
	expect(screen.getByText("A confirmed delivery date")).toBeVisible();
	const open = () => fireEvent.click(screen.getByRole("button", { name: "Minutes · Planning" }));
	open();
	expect(ask).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Ask my assistant about this quote" }));
	expect(ask).toHaveBeenCalledExactlyOnceWith(
		{
			title: "Minutes · Planning",
			text: expect.stringMatching(/Alice.*[\s\S]+A confirmed delivery date/),
			preserveQuote: true,
		},
		true,
	);
	open();
	fireEvent.click(screen.getByRole("button", { name: "Forward" }));
	fireEvent.click(screen.getByRole("checkbox", { name: "My Bot" }));
	fireEvent.click(screen.getByRole("button", { name: "Forward" }));
	await waitFor(() =>
		expect(api.forward).toHaveBeenCalledExactlyOnceWith({
			messageId: source.id,
			conversationId: "bot",
			clientNonce: expect.any(String),
		}),
	);
});

test("external selected text strips narrow quotes and hidden markdown targets and never exports attachments", () => {
	const selected = {
		...source,
		body: "> 「private\n> excerpt」\n\nSee [the note](https://example.invalid/private-token).",
		replyTo: quoted,
		replyToId: quoted.id,
	};
	expect(shareText([selected, source])).toBe("See the note.\n\nOriginal text");
	expect(shareText([{ ...source, body: "> 「private excerpt」\n\n" }])).toBeUndefined();
	expect(
		shareText([
			{ ...source, attachments: [{ id: "f", name: "private.txt", kind: "file", size: 12, mimeType: "text/plain" }] },
		]),
	).toBeUndefined();
});
test("inviting a missing contact never forwards the selected messages", () => {
	api.conversations.mockReturnValue({ isSuccess: true, data: { items: [] } });
	api.forward.mockClear();
	const close = vi.fn();
	render(
		english(
			<MemoryRouter>
				<AppNoticeProvider>
					<ChatShareDialog messageId="private-message" personId="self" onClose={close} />
				</AppNoticeProvider>
			</MemoryRouter>,
		),
	);
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	const link = screen.getByRole("link");
	expect(link).toHaveAttribute("href", "/me/invite");
	fireEvent.click(link);
	expect(close).toHaveBeenCalledOnce();
	expect(api.forward).not.toHaveBeenCalled();
});

test("shortcuts skip the source and only successful recipients reappear for the same account", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("chat", "Source"), conversation("alice", "Alice"), conversation("bob", "Bob")] },
	});
	api.forward.mockReset().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("failed"));
	const close = vi.fn();
	const panel = (personId: string) =>
		english(
			<AppNoticeProvider>
				<ChatShareDialog
					personId={personId}
					sourceConversationId="chat"
					messageId="msg"
					text="See you"
					onClose={close}
				/>
			</AppNoticeProvider>,
		);
	const first = render(panel("history-owner"));
	expect(screen.queryByText("Source")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	expect(screen.queryByText("Recently shared with")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Select" }));
	for (const name of ["Alice", "Bob"]) fireEvent.click(screen.getByRole("checkbox", { name }));
	fireEvent.click(screen.getByRole("button", { name: "Send (2)" }));
	await screen.findByRole("button", { name: "Try again" });
	first.unmount();
	const second = render(panel("history-owner"));
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	expect(screen.getByText("Recently shared with")).toBeVisible();
	fireEvent.click(screen.getByRole("button", { name: "Select" }));
	expect(screen.queryByRole("button", { name: "Bob" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Alice" }));
	expect(screen.getByRole("checkbox", { name: "Alice" })).toBeChecked();
	fireEvent.click(screen.getByRole("checkbox", { name: "Alice" }));
	expect(screen.getByRole("button", { name: "Send (0)" })).toBeDisabled();
	second.rerender(panel("different-account"));
	expect(close).toHaveBeenCalledOnce();
	expect(screen.queryByRole("dialog")).toBeNull();
	second.unmount();
	render(panel("different-account"));
	fireEvent.click(screen.getByRole("button", { name: "Chats" }));
	expect(screen.queryByText("Recently shared with")).toBeNull();
});

test.each(["shortcut", "picker"])("one tap on a %s sends once and blocks more actions while pending", async (entry) => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("target", "Target"), conversation("other", "Other")] },
	});
	let finish!: () => void;
	api.forward.mockReset().mockReturnValue(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	const close = vi.fn();
	render(english(<ChatShareDialog messageId="source" personId="owner" onClose={close} />));
	if (entry === "picker") {
		fireEvent.click(screen.getByRole("button", { name: "Chats" }));
		fireEvent.change(screen.getByRole("searchbox"), { target: { value: "target" } });
	}
	const target = screen.getByRole("button", { name: "Target" });
	fireEvent.click(target);
	expect(target).toBeDisabled();
	expect(screen.getAllByRole("dialog")).toHaveLength(1);
	expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
	fireEvent.click(target);
	fireEvent.keyDown(window, { key: "Escape" });
	expect(close).not.toHaveBeenCalled();
	expect(api.forward).toHaveBeenCalledExactlyOnceWith({
		conversationId: "target",
		messageId: "source",
		clientNonce: expect.any(String),
	});
	finish();
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

test("an account change stops the remaining deliveries", async () => {
	api.conversations.mockReturnValue({ isSuccess: true, data: { items: [conversation("target", "Target")] } });
	let finish!: () => void;
	api.forward.mockReset().mockReturnValue(
		new Promise<void>((resolve) => {
			finish = resolve;
		}),
	);
	const close = vi.fn();
	const complete = vi.fn();
	const panel = (personId: string) =>
		english(<ChatShareDialog messageIds={["one", "two"]} personId={personId} onClose={close} onComplete={complete} />);
	const view = render(panel("owner"));
	fireEvent.click(screen.getByRole("button", { name: "Target" }));
	view.rerender(panel("new-owner"));
	finish();
	await Promise.resolve();
	expect(close).toHaveBeenCalledOnce();
	expect(complete).not.toHaveBeenCalled();
	expect(api.forward).toHaveBeenCalledOnce();
});

test("a failed shortcut cannot be resent by tapping another chat, or retried once the target closes", async () => {
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("target", "Target"), conversation("other", "Other")] },
	});
	api.forward.mockReset().mockRejectedValue(new Error("failed"));
	const close = vi.fn();
	const panel = () => english(<ChatShareDialog messageId="source" personId="retry-owner" onClose={close} />);
	const view = render(panel());
	fireEvent.click(screen.getByRole("button", { name: "Target" }));
	const retry = await screen.findByRole("button", { name: "Try again" });
	expect(screen.queryByRole("button", { name: "Other" })).toBeNull();
	api.conversations.mockReturnValue({
		isSuccess: true,
		data: { items: [conversation("target", "Target", { closedReason: "dissolved" })] },
	});
	view.rerender(panel());
	expect(retry).toBeDisabled();
	fireEvent.click(retry);
	expect(api.forward).toHaveBeenCalledOnce();
	fireEvent.keyDown(window, { key: "Escape" });
	expect(close).toHaveBeenCalledOnce();
});

// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Conversation, Message } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import { type ReactNode, useState } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { expect, test, vi } from "vitest";
import { ComposerQuoteBar, ComposerQuoteContext, type DraftQuote, quoteInput } from "../app/composer-quote.tsx";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { ForwardMessageDialog } from "./forward-message-dialog.tsx";
import { MessageDeleteDialog } from "./message-action-dialogs.tsx";
import { MessageQuote, quoteSnippet } from "./message-quote.tsx";

const api = vi.hoisted(() => ({
	conversations: vi.fn(),
	forward: vi.fn(),
}));
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useConversations: api.conversations,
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
	members: [],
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
				<ForwardMessageDialog messageId={source.id} personId="self" onClose={close} />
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
				<ForwardMessageDialog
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
		consequence: "This deletes the message from the chat and affects the Bot’s context for future replies.",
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

test("inviting a missing contact never forwards the selected messages", () => {
	api.conversations.mockReturnValue({ isSuccess: true, data: { items: [] } });
	api.forward.mockClear();
	const close = vi.fn();
	render(
		english(
			<MemoryRouter>
				<AppNoticeProvider>
					<ForwardMessageDialog messageId="private-message" personId="self" onClose={close} />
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
				<ForwardMessageDialog
					personId={personId}
					sourceConversationId="chat"
					messageId="msg"
					shareText="See you"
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
	render(english(<ForwardMessageDialog messageId="source" personId="owner" onClose={close} />));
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
		english(
			<ForwardMessageDialog messageIds={["one", "two"]} personId={personId} onClose={close} onComplete={complete} />,
		);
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
	const panel = () => english(<ForwardMessageDialog messageId="source" personId="retry-owner" onClose={close} />);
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

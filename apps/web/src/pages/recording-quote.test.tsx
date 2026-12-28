// @vitest-environment jsdom
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import type { Conversation, Member, Message, ServerEvent } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { AskMainBotContext } from "../app/ask-main-bot.tsx";
import { ComposerQuoteContext } from "../app/composer-quote.tsx";
import { ProductLinkContext, productTarget, recordingSentenceHash } from "../app/product-links.ts";
import { ConversationMessages } from "./conversation-messages.tsx";

const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const api = createEndpoints(
	new ApiClient({
		clientKind: "web",
		baseUrl: "",
		appVersion: "test",
		tokens: { getAccessToken: () => null, setAccessToken: vi.fn() },
		fetch: request,
	}),
);
const listeners = new Set<(event: ServerEvent) => void>();
const realtime = {
	subscribeEvents(listener: (event: ServerEvent) => void) {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},
};
vi.mock("@yonder/ui-data", async (importOriginal) => ({
	...(await importOriginal<typeof import("@yonder/ui-data")>()),
	useData: () => ({ api, realtime }),
	useApi: () => api,
	useWatches: () => ({ isSuccess: false }),
	useDevices: () => ({ data: { items: [] } }),
}));

const createdAt = "2026-11-15T00:00:00Z";
const person: Member = {
	id: "owner",
	handle: "owner",
	displayName: "本人",
	kind: "person",
	avatarUrl: null,
	bio: null,
	ownerId: null,
	isDefault: false,
	createdAt,
	version: 1,
};
const bot: Member = {
	...person,
	id: "bot",
	handle: "bot",
	displayName: "Bot",
	kind: "bot",
	isDefault: true,
	ownerId: person.id,
};
const conversation: Conversation = {
	id: "main",
	kind: "direct",
	isPrimary: true,
	title: null,
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
	members: [person, bot].map((m) => ({ ...m, memberId: m.id })),
};
const text = "呃，  呃，**两点** [先别改](https://example.org)  <b>嗯</b>。";
const base = "https://yonderbot.net/open/recording/mtg_0123456789ABCDEFGHJKMNPQRS/80000";
const reference = `${base}?v=${recordingSentenceHash(text)}`;
const receipt = { text, reference, startMs: 80000 };
const link = `[01:20](${reference})`;
const message: Message = {
	id: "reply",
	conversationId: conversation.id,
	type: "text",
	senderId: bot.id,
	senderKind: "bot",
	body: link,
	recordingQuote: { reference },
	attachments: [],
	replyToId: null,
	createdAt,
	editedAt: null,
	streaming: false,
	version: 1,
};
const open = vi.fn();
const ask = vi.fn();
const setQuote = vi.fn();
const i18n = createI18n("zh-CN");
const unavailable = i18n.t("chat.recordingQuoteUnavailable");
function exactSentence(_: string, element: Element | null) {
	return element?.textContent === text && element.matches("span.whitespace-pre-wrap");
}
function view(item: Message = message, chat = conversation, owner = person, disconnected = false) {
	return (
		<I18nextProvider i18n={i18n}>
			<AskMainBotContext value={ask}>
				<ComposerQuoteContext value={{ conversationId: chat.id, quote: undefined, setQuote }}>
					<ProductLinkContext value={{ resolve: productTarget, open }}>
						<ConversationMessages
							person={owner}
							bot={{ ...bot, ownerId: owner.id }}
							conversation={chat}
							items={[item]}
							disconnected={disconnected}
							hasFullHistory
							onResend={undefined}
							onRetry={vi.fn()}
							retrying={false}
						/>
					</ProductLinkContext>
				</ComposerQuoteContext>
			</AskMainBotContext>
		</I18nextProvider>
	);
}
function emit(event: ServerEvent) {
	act(() => {
		for (const listener of listeners) listener(event);
	});
}
const change = { type: "memory.changed", eventId: "archive", at: createdAt } as const;
const gone = () => Response.json({ error: { code: "not_found", message: "unavailable" } }, { status: 404 });
function delayQuote() {
	let resolve!: (response: Response) => void;
	request.mockReturnValueOnce(
		new Promise<Response>((done) => {
			resolve = done;
		}),
	);
	return () => act(async () => resolve(Response.json(receipt)));
}

beforeEach(() => {
	request.mockReset().mockImplementation(async () => Response.json(receipt));
	open.mockClear();
	ask.mockClear();
	setQuote.mockClear();
});

test("reads exactly one sentence by message ID, leaves the message unchanged and opens its timestamp", async () => {
	const item = { ...message, body: `时间有调整。\n\n${link}` };
	const screen = render(view(item));
	const sentence = await screen.findByText(exactSentence);
	expect(sentence.classList.contains("whitespace-pre-wrap")).toBe(true);
	expect(sentence.childElementCount).toBe(0);
	const quote = sentence.closest("q");
	expect(quote?.style.quotes).toBe('"“" "”"');
	const selection = document.createRange();
	selection.selectNodeContents(quote ?? sentence);
	expect(selection.toString()).toBe(text);
	expect(screen.container.querySelector("a, b, strong")).toBeNull();
	expect(screen.getByText("时间有调整。")).toBeTruthy();
	const tag = screen.getByRole("button", { name: "录音笔记 · 01:20" });
	expect(tag.dataset.sourceTag).toBe("recording");
	fireEvent.click(tag);
	expect(open).toHaveBeenCalledExactlyOnceWith(productTarget(reference));
	expect(request).toHaveBeenCalledExactlyOnceWith(
		"/v1/messages/reply/recording-quote",
		expect.objectContaining({ method: "GET" }),
	);
	expect(JSON.stringify(item)).not.toContain("两点");
});

test("an existing pair of outer quotation marks is displayed only once, retaining all spaces", async () => {
	const original = `  “${text}”  `;
	const href = `${base}?v=${recordingSentenceHash(original)}`;
	request.mockResolvedValueOnce(Response.json({ ...receipt, reference: href, text: original }));
	const screen = render(view({ ...message, body: `[01:20](${href})`, recordingQuote: { reference: href } }));
	await waitFor(() => expect(screen.container.querySelector("q")?.style.quotes).toBe("none"));
	expect(screen.container.querySelector("q > span.whitespace-pre-wrap")?.textContent).toBe(original);
});

test("plain, shared, streaming, edited, unversioned and mismatched references never request a quote", () => {
	const { recordingQuote: _marker, ...old } = message;
	const screen = render(view(old));
	expect(screen.getByRole("button", { name: "01:20" })).toBeTruthy();
	for (const item of [
		{ ...message, senderId: person.id, senderKind: "person" as const },
		{ ...message, streaming: true },
		{ ...message, editedAt: createdAt },
		{ ...message, body: `[01:21](${reference})` },
		{ ...message, body: `[01:20](${base})`, recordingQuote: { reference: base } },
		{ ...message, body: `${link}\n\n${link}` },
		{ ...message, conversationId: "other" },
	])
		screen.rerender(view(item));
	screen.rerender(view(message, { ...conversation, kind: "group" }));
	screen.rerender(view(message, { ...conversation, isPrimary: false }));
	screen.rerender(view(message, conversation, person, true));
	expect(request).not.toHaveBeenCalled();
});

test.each([
	gone(),
	Response.json({ ...receipt, startMs: 80001 }),
	Response.json({ ...receipt, reference: base }),
	Response.json({ ...receipt, text: "改过了。" }),
])("a missing or mismatched receipt never falls back to the recording", async (response) => {
	request.mockResolvedValueOnce(response);
	const screen = render(view());
	await screen.findByText(unavailable);
	expect(screen.container.textContent).not.toContain("两点");
	expect(screen.container.querySelector("q")).toBeNull();
	expect(screen.container.querySelector("button[data-source-tag]")).toBeNull();
	expect(request).toHaveBeenCalledTimes(1);
});

test("revalidating a visible preview preserves it on success and closes it on archive", async () => {
	const screen = render(view());
	await screen.findByText(exactSentence);
	fireEvent.contextMenu(screen.getByRole("button", { name: "录音笔记 · 01:20" }));
	fireEvent.click(screen.getByRole("menuitem", { name: "预览原文" }));
	const dialog = await screen.findByRole("dialog");
	expect(dialog.querySelector("p")?.textContent).toBe(text);
	expect(dialog.querySelector("q")).toBeNull();
	expect(request).toHaveBeenCalledTimes(1);
	emit(change);
	await waitFor(() => expect(dialog.textContent).toContain(text));
	request.mockResolvedValueOnce(gone());
	emit(change);
	expect(document.body.textContent).not.toContain("两点");
	expect(document.querySelector("q")).toBeNull();
	await screen.findByText(unavailable);
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(request.mock.calls.map(([url]) => url)).toEqual(Array(3).fill("/v1/messages/reply/recording-quote"));
});

test("a reply points to the marked message; only an explicit selection carries the user's chosen words", async () => {
	const screen = render(view());
	await screen.findByText(exactSentence);
	function preview() {
		fireEvent.contextMenu(screen.getByRole("button", { name: "录音笔记 · 01:20" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "预览原文" }));
		return screen.getByRole("dialog");
	}
	preview();
	fireEvent.click(screen.getByRole("button", { name: "引用到主聊天" }));
	expect(setQuote).toHaveBeenCalledWith(
		expect.objectContaining({ replyTo: expect.objectContaining({ id: message.id }) }),
	);
	expect(JSON.stringify(setQuote.mock.calls)).not.toContain("两点");
	expect(ask).not.toHaveBeenCalled();
	const node = preview().querySelector("p")?.firstChild;
	if (!node) throw new Error("missing quote");
	const range = document.createRange();
	range.setStart(node, text.indexOf("两点"));
	range.setEnd(node, text.indexOf("两点") + 2);
	window.getSelection()?.removeAllRanges();
	window.getSelection()?.addRange(range);
	expect(window.getSelection()?.toString()).toBe("两点");
	fireEvent.click(screen.getByRole("button", { name: "引用到主聊天" }));
	expect(ask).toHaveBeenCalledExactlyOnceWith({ text: "两点", href: reference, title: "01:20" }, true);
});

test("a pre-archive request cannot restore the sentence after revocation, even after a reopen", async () => {
	const finish = delayQuote();
	request.mockImplementation(async () => gone());
	const screen = render(view());
	emit(change);
	await screen.findByText(unavailable);
	expect(request.mock.calls[0]?.[1].signal?.aborted).toBe(true);
	await finish();
	expect(screen.container.textContent).not.toContain("两点");
	screen.unmount();
	expect(listeners.size).toBe(0);
	const reopened = render(view());
	await reopened.findByText(unavailable);
	expect(reopened.container.textContent).not.toContain("两点");
});

test("changing accounts clears visible text before the next request and removal beats a late receipt", async () => {
	const screen = render(view());
	await screen.findByText(exactSentence);
	const finish = delayQuote();
	const owner = { ...person, id: "second" };
	const chat = {
		...conversation,
		members: conversation.members.map((m) => (m.memberId === person.id ? { ...m, memberId: owner.id } : m)),
	};
	screen.rerender(view(message, chat, owner));
	expect(screen.container.textContent).not.toContain("两点");
	expect(request).toHaveBeenCalledTimes(2);
	emit({ type: "message.removed", conversationId: chat.id, messageId: message.id, eventId: "gone", at: createdAt });
	await finish();
	emit(change);
	expect(screen.container.textContent).not.toContain("两点");
	expect(request).toHaveBeenCalledTimes(2);
});

test("a hidden tab drops the sentence and a recalled message cannot restore it", async () => {
	const screen = render(view());
	await screen.findByText(exactSentence);
	const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
	try {
		fireEvent(document, new Event("visibilitychange"));
		expect(document.body.textContent).not.toContain("两点");
		expect(request).toHaveBeenCalledTimes(1);
		hidden.mockReturnValue(false);
		fireEvent(document, new Event("visibilitychange"));
		await screen.findByText(exactSentence);
		const recalled = { ...message, recalled: { by: "sender" as const, at: createdAt } };
		emit({ type: "message.updated", message: recalled, eventId: "recall", at: createdAt });
		expect(document.body.textContent).not.toContain("两点");
		screen.rerender(view(recalled));
		emit(change);
		expect(request).toHaveBeenCalledTimes(2);
	} finally {
		hidden.mockRestore();
	}
});

test("a touch menu never retains a separate copy of the quote after a source change", async () => {
	const screen = render(view());
	const sentence = await screen.findByText(exactSentence);
	vi.useFakeTimers();
	try {
		fireEvent.pointerDown(sentence, { pointerType: "touch", button: 0, isPrimary: true, pointerId: 1 });
		await act(async () => {
			await vi.advanceTimersByTimeAsync(480);
		});
		expect(screen.getByRole("menu")).toBeTruthy();
		expect(document.querySelector(".message-menu-preview")).toBeNull();
		request.mockResolvedValueOnce(gone());
		emit(change);
		expect(document.body.textContent).not.toContain("两点");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(document.body.textContent).not.toContain("两点");
	} finally {
		vi.useRealTimers();
	}
});

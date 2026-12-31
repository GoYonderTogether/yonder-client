// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render } from "@testing-library/react";
import type { Conversation, Message } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ComponentProps, ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	foreground: true,
	unreadCount: 2,
	fetched: true,
	fetching: false,
	atLatest: true,
	botChat: false,
	markRead: vi.fn(),
	jump: vi.fn(),
	refresh: vi.fn(),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: "desktop" }),
}));
vi.mock("../lib/foreground.ts", () => ({
	subscribeNativeWindowFocus: () => () => {},
	isForeground: () => state.foreground,
	useForeground: () => state.foreground,
}));
vi.mock("./use-message-scroll.ts", () => ({
	useMessageScroll: () => ({
		bottom: { current: null },
		showLatest: !state.atLatest,
		newCount: state.atLatest ? 0 : 1,
		atBottom: true,
		atLatest: state.atLatest,
		viewUncovered: () => true,
		jumpToLatest: vi.fn(),
	}),
}));
vi.mock("./message-action-dialogs.tsx", () => ({ InteractiveConversationMessages: () => null }));
vi.mock("./visit-bar.tsx", () => ({ VisitBar: () => null }));
vi.mock("./use-message-quote-jump.ts", () => ({ useMessageQuoteJump: () => ({ jump: state.jump }) }));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useBot: () => ({ id: "ownbot", displayName: "Bot" }),
	usePerson: () => ({ id: "me", displayName: "Me" }),
	useConversations: () => ({ data: { items: [conversation()] } }),
	useActiveBotSubtasks: () => ({ data: undefined }),
	useMessages: () => ({
		data: {
			pages: [{ items: [message("first", "2026-11-29T01:00:00.000Z"), message("last", "2026-11-29T01:00:09.000Z")] }],
		},
		isFetchedAfterMount: state.fetched,
		isFetching: state.fetching,
		hasNextPage: false,
		isFetchNextPageError: false,
		fetchNextPage: vi.fn(),
		refetch: state.refresh,
	}),
	useMarkConversationRead: (...args: unknown[]) => state.markRead(...args),
	useQuota: () => ({ data: undefined }),
	useData: () => ({ storage: undefined }),
	useRunActions: () => ({ retry: { mutate: vi.fn(), isPending: false } }),
	useItemActions: () => ({ cancel: { isPending: false, mutate: vi.fn() } }),
	useStopReply: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
	useReviewQueuedAttachment: () => vi.fn(),
	useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { ConversationPage } from "./messages-page.tsx";

const message = (id: string, createdAt: string): Message => ({
	id,
	conversationId: "chat",
	senderId: "friend",
	senderKind: "person",
	type: "text",
	body: id,
	attachments: [],
	replyToId: null,
	createdAt,
	editedAt: null,
	streaming: false,
	version: 1,
});
const conversation = (): Conversation => ({
	id: "chat",
	kind: state.botChat ? "direct" : "group",
	title: "Chat",
	members: [
		{ memberId: "me", kind: "person", handle: "me", displayName: "Me", avatarUrl: null },
		...(state.botChat
			? [{ memberId: "ink", kind: "bot" as const, handle: "ink", displayName: "Ink", avatarUrl: null }]
			: []),
	],
	lastMessageAt: null,
	unreadCount: state.unreadCount,
	pinned: false,
	version: 1,
});
const page = (
	props: Partial<
		Pick<ComponentProps<typeof ConversationPage>, "readActive" | "disconnected" | "header" | "focus" | "mainBotHome">
	> = {},
	routeState?: unknown,
) => (
	<I18nextProvider i18n={createI18n("en")}>
		<MemoryRouter initialEntries={[{ pathname: "/ai", state: routeState }]}>
			<ConversationPage conversationId="chat" disconnected={props.disconnected ?? false} {...props} />
		</MemoryRouter>
	</I18nextProvider>
);
/** What the page asked the read hook to mark, on its latest render. */
const marked = () => state.markRead.mock.lastCall?.[2];
const render_ = (node: ReactNode) => render(node);

beforeEach(() => {
	Object.assign(state, {
		foreground: true,
		unreadCount: 2,
		fetched: true,
		fetching: false,
		atLatest: true,
		botChat: false,
	});
	state.markRead.mockClear();
});

test("even near the end, new messages are acknowledged only after reaching the latest one", () => {
	state.atLatest = false;
	const view = render_(page());
	expect(marked()).toBeUndefined();
	expect(view.getByRole("button", { name: "1 new message" })).toHaveTextContent("1 new message");
	state.atLatest = true;
	view.rerender(page());
	expect(marked()).toBe("last");
	expect(view.queryByRole("button", { name: "1 new message" })).toBeNull();
});

test("switching or leaving an item never remounts the underlying chat or keeps outgoing messages interactive", () => {
	const { container, rerender } = render_(page());
	const scroll = container.querySelector("[data-conversation-scroll]");
	const focus = { id: "one", item: undefined, failed: false, retry: vi.fn(), anchor: undefined, messages: [] };
	rerender(page({ focus }));
	const overlay = container.querySelector("[data-item-focus]");
	expect(scroll).toHaveAttribute("inert");
	expect(scroll?.nextElementSibling).toBe(overlay);
	expect(marked()).toBeUndefined();
	rerender(page({ focus: { ...focus, id: "two" } }));
	expect(overlay).not.toBeInTheDocument();
	expect(container.querySelectorAll("[data-item-focus]")).toHaveLength(1);
	rerender(page());
	expect(container.querySelector("[data-conversation-scroll]")).toBe(scroll);
	expect(scroll).not.toHaveAttribute("inert");
	expect(container.querySelector("[data-item-focus]")).toBeNull();
	expect(marked()).toBe("last");
});

test("a window without focus, a covered chat, a chat still loading, or a chat with nothing unread marks nothing", () => {
	state.foreground = false;
	render_(page());
	expect(marked()).toBeUndefined();
	state.foreground = true;
	render_(page({ readActive: false }));
	expect(marked()).toBeUndefined();
	state.fetched = false;
	render_(page());
	expect(marked()).toBeUndefined();
	state.fetched = true;
	state.fetching = true;
	render_(page());
	expect(marked()).toBeUndefined();
	state.fetching = false;
	state.unreadCount = 0;
	render_(page());
	expect(marked()).toBeUndefined();
});

test("a lost connection does not mark the chat read", () => {
	render_(page({ disconnected: true }));
	expect(marked()).toBeUndefined();
});

function stubResizeObserver() {
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
}

test("the main chat starts visible without animation frames and waits for focus to mark messages read", () => {
	state.botChat = true;
	state.foreground = false;
	stubResizeObserver();
	try {
		const view = render_(page({ mainBotHome: true }));
		const log = view.getByRole("log");
		expect(log).not.toHaveClass("motion-safe:animate-fade-in");
		expect(marked()).toBeUndefined();
		state.foreground = true;
		view.rerender(page({ mainBotHome: true, readActive: false }));
		expect(marked()).toBeUndefined();
		view.rerender(page({ mainBotHome: true }));
		expect(view.getByRole("log")).toBe(log);
		expect(marked()).toBe("last");
	} finally {
		vi.unstubAllGlobals();
	}
});

test("a Bot chat titled with its owner keeps its avatar beside the owner caption", () => {
	state.botChat = true;
	stubResizeObserver();
	const alone = render_(page());
	expect(alone.container.querySelector("[data-frame-header] [data-chat-agent-title]")).not.toBeNull();
	alone.unmount();
	const titled = render_(page({ header: { title: "Owner", caption: "Ink · AI" } }));
	expect(titled.getByText("Owner")).toBeInTheDocument();
	expect(titled.getByText("Ink · AI")).toBeInTheDocument();
	expect(titled.container.querySelector("[data-frame-header] [data-chat-agent-avatar]")).not.toBeNull();
	expect(titled.container.querySelector("[data-frame-scroll] [data-chat-agent-title]")).toBeNull();
	vi.unstubAllGlobals();
});

test("a notification jumps only inside its own account and conversation, refreshing a stale screen", () => {
	state.jump.mockClear();
	state.refresh.mockClear();
	const notification = { recipientMemberId: "me", conversationId: "chat", messageId: "first" };
	render_(page({}, { notification: { ...notification, recipientMemberId: "other" } })).unmount();
	render_(page({}, { notification: { ...notification, conversationId: "another" } })).unmount();
	expect(state.jump).not.toHaveBeenCalled();
	render_(page({}, { notification })).unmount();
	expect(state.jump).toHaveBeenCalledExactlyOnceWith("first");
	expect(state.refresh).not.toHaveBeenCalled();
	render_(page({}, { notification: { ...notification, messageId: "fresh" } }));
	expect(state.refresh).toHaveBeenCalledExactlyOnceWith({ cancelRefetch: false });
	expect(state.jump).toHaveBeenLastCalledWith("fresh");
});

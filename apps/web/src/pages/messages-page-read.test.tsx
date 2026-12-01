// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render } from "@testing-library/react";
import type { Conversation, Message } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	foreground: true,
	unreadCount: 2,
	fetched: true,
	fetching: false,
	markRead: vi.fn(),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: "desktop" }),
}));
vi.mock("../lib/foreground.ts", () => ({
	isForeground: () => state.foreground,
	useForeground: () => state.foreground,
}));
// The reader sits far above the end: the old rule would not have read anything here.
vi.mock("./use-message-scroll.ts", () => ({
	useMessageScroll: () => ({
		bottom: { current: null },
		showLatest: true,
		newCount: 1,
		atBottom: false,
		viewUncovered: () => true,
		jumpToLatest: vi.fn(),
	}),
}));
vi.mock("./message-action-dialogs.tsx", () => ({ InteractiveConversationMessages: () => null }));
vi.mock("./visit-bar.tsx", () => ({ VisitBar: () => null }));
vi.mock("./use-message-quote-jump.ts", () => ({ useMessageQuoteJump: () => vi.fn() }));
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
	}),
	useMarkConversationRead: (...args: unknown[]) => state.markRead(...args),
	useQuota: () => ({ data: undefined }),
	useRunActions: () => ({ retry: { mutate: vi.fn(), isPending: false } }),
	useItemActions: () => ({ cancel: { isPending: false, mutate: vi.fn() } }),
	useStopReply: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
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
	kind: "group",
	title: "Chat",
	members: [{ memberId: "me", kind: "person", handle: "me", displayName: "Me", avatarUrl: null }],
	lastMessageAt: null,
	unreadCount: state.unreadCount,
	pinned: false,
	version: 1,
});
const page = (props: { readActive?: boolean; disconnected?: boolean } = {}) => (
	<I18nextProvider i18n={createI18n("en")}>
		<MemoryRouter>
			<ConversationPage conversationId="chat" disconnected={props.disconnected ?? false} {...props} />
		</MemoryRouter>
	</I18nextProvider>
);
/** What the page asked the read hook to mark, on its latest render. */
const marked = () => state.markRead.mock.lastCall?.[2];
const render_ = (node: ReactNode) => render(node);

beforeEach(() => {
	Object.assign(state, { foreground: true, unreadCount: 2, fetched: true, fetching: false });
	state.markRead.mockClear();
});

test("a focused open chat is read up to its newest message although the reader is above the end", () => {
	render_(page());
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

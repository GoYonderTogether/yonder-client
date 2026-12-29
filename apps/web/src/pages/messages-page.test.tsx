// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Conversation } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const data = vi.hoisted(() => ({
	items: [] as Conversation[],
	mode: "desktop" as const as "desktop" | "mobile",
	pin: vi.fn(),
	remove: vi.fn(),
	markRead: vi.fn(),
	markUnread: vi.fn(),
}));
vi.mock("@yonder/ui-shell", async (original) => ({
	...(await original<typeof import("@yonder/ui-shell")>()),
	useShellChrome: () => ({ mode: data.mode }),
}));
vi.mock("@yonder/ui-data", async (original) => ({
	...(await original<typeof import("@yonder/ui-data")>()),
	useBot: () => ({ id: "ownbot", displayName: "My BOT" }),
	usePerson: () => ({ id: "host", displayName: "Owner" }),
	useConversations: () => ({ data: { items: data.items } }),
	useContacts: () => ({ data: { items: [] } }),
	useFriendRequests: () => ({ data: { items: [] } }),
	useConversationListActions: () => ({
		pin: { mutate: data.pin },
		remove: { mutate: data.remove, mutateAsync: data.remove, reset: vi.fn() },
		markRead: { mutate: data.markRead, isPending: false, isError: false },
		markUnread: { mutate: data.markUnread, isPending: false, isError: false },
	}),
	useMessages: () => ({ data: { pages: [] } }),
	useQuota: () => ({ data: undefined }),
	useRunActions: () => ({ retry: { mutate: vi.fn(), isPending: false } }),
	useItemActions: () => ({ cancel: { isPending: false, mutate: vi.fn() } }),
	useStopReply: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
	useReviewQueuedAttachment: () => vi.fn(),
	useSendMessage: () => ({ mutate: vi.fn(), isPending: false }),
	useVisitActions: () => ({
		approve: { mutate: vi.fn(), isPending: false, error: null },
		deny: { mutate: vi.fn(), isPending: false, error: null },
		pay: { mutate: vi.fn(), isPending: false, error: null },
	}),
	useFriendRequestActions: () => ({ request: { mutate: vi.fn(), isPending: false, error: null } }),
	useContactActions: () => ({ addContact: { mutate: vi.fn(), isPending: false, error: null } }),
}));
vi.mock("../pages/chat-actions/index.tsx", () => ({ ChatActions: () => null }));
vi.mock("./conversation-messages.tsx", () => ({ ConversationMessages: () => null }));
vi.mock("./use-message-scroll.ts", () => ({ useMessageScroll: () => ({ bottom: undefined, showLatest: false }) }));

import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { VisitsList } from "./ai/visits-list.tsx";
import { PeopleList } from "./people/people-list.tsx";

const visitor = {
	memberId: "visitor",
	kind: "person",
	handle: "stranger",
	displayName: "Stranger",
	avatarUrl: null,
} as const;
const host = { memberId: "host", kind: "person", handle: "owner", displayName: "Owner", avatarUrl: null } as const;
const otherBot = {
	memberId: "otherbot",
	kind: "bot",
	handle: "otherbot",
	displayName: "Someone's BOT",
	avatarUrl: null,
} as const;
const visitRow = (state: "pending" | "open"): Conversation => ({
	id: "visit-conversation",
	kind: "direct",
	title: null,
	members: [host, visitor, otherBot],
	visit: { id: "visit", role: "host", state, trialSent: 3, trialLimit: 3, botId: "otherbot" },
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
});
const personChat = (id: string, title: string, extra: Partial<Conversation> = {}): Conversation => ({
	...visitRow("open"),
	id,
	title,
	members: [host, visitor],
	visit: null,
	...extra,
});
const people = (onOpen = vi.fn()) => (
	<PeopleList
		segment="chats"
		onSegmentChange={vi.fn()}
		current={null}
		acceptImageDrop={false}
		onOpen={onOpen}
		onCreated={vi.fn()}
		contacts={null}
	/>
);
const localised = (child: ReactNode) => <I18nextProvider i18n={createI18n("en")}>{child}</I18nextProvider>;

test("the visits page names the visitor and Bot and marks requests waiting on the owner", () => {
	data.items = [visitRow("pending")];
	render(localised(<VisitsList current={null} onOpen={vi.fn()} />));
	const row = screen.getByRole("button", { name: /Stranger/ });
	expect(row).toHaveTextContent("Waiting for you");
	expect(row).toHaveTextContent("Visited your Someone's BOT");
});

test("a visit the owner already decided carries no marker", () => {
	data.items = [visitRow("open")];
	render(localised(<VisitsList current={null} onOpen={vi.fn()} />));
	expect(screen.getByRole("button", { name: /Stranger/ })).not.toHaveTextContent("Waiting for you");
});

test("row actions unpin and require confirmation before deleting from the visits page", () => {
	data.items = [
		{ ...visitRow("open"), pinned: true },
		{ ...visitRow("open"), id: "hidden", title: "Hidden conversation", hiddenFromMessages: true },
	];
	const onOpen = vi.fn();
	render(localised(<VisitsList current={null} onOpen={onOpen} />));
	expect(screen.queryByText("Hidden conversation")).toBeNull();
	const row = screen.getByRole("button", { name: /Stranger/ });
	fireEvent.contextMenu(row);
	fireEvent.click(screen.getByRole("menuitem", { name: "Unpin conversation" }));
	expect(data.pin).toHaveBeenCalledWith({ id: "visit-conversation", pinned: false }, { onError: expect.any(Function) });
	fireEvent.contextMenu(row);
	fireEvent.click(screen.getByRole("menuitem", { name: "Delete conversation" }));
	const dialog = within(screen.getByRole("dialog", { name: "Delete conversation?" }));
	expect(dialog.getByText(/Your chat history stays/)).toBeInTheDocument();
	expect(data.remove).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Delete conversation" }));
	expect(data.remove).toHaveBeenCalledWith("visit-conversation");
	expect(onOpen).not.toHaveBeenCalled();
});

test("People lists other people's chats and leaves the owner's own Bot chats to the AI page", () => {
	data.items = [
		{ ...visitRow("open"), id: "primary", title: "Primary Bot", isPrimary: true, visit: null },
		personChat("friend", "Friend chat", { unreadCount: 1 }),
		personChat("silent", "Silent chat"),
	];
	render(localised(people()));
	expect(screen.queryByRole("button", { name: /Primary Bot/u })).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: /Friend chat/u })).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: /Silent chat/u })).not.toBeInTheDocument();
});

test("the row menu marks an unread chat read and a read chat unread; a muted chat shows a dot, not a number", () => {
	data.items = [
		personChat("unread", "Unread chat", { unreadCount: 3 }),
		personChat("read", "Read chat", {
			lastMessage: { body: "hi", senderKind: "person", createdAt: "2026-11-29T01:00:00.000Z" },
		}),
		personChat("quiet", "Quiet chat", { unreadCount: 5, muted: true }),
	];
	render(localised(people()));
	fireEvent.contextMenu(screen.getByRole("button", { name: /Unread chat/ }));
	expect(screen.queryByRole("menuitem", { name: "Mark as unread" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("menuitem", { name: "Mark as read" }));
	expect(data.markRead).toHaveBeenCalledWith("unread", { onError: expect.any(Function) });
	fireEvent.contextMenu(screen.getByRole("button", { name: /Read chat/ }));
	fireEvent.click(screen.getByRole("menuitem", { name: "Mark as unread" }));
	expect(data.markUnread).toHaveBeenCalledWith("read", { onError: expect.any(Function) });
	expect(screen.getByRole("button", { name: /Unread chat/ })).toHaveTextContent("3");
	const quiet = within(screen.getByRole("button", { name: /Quiet chat/ })).getByRole("img", { name: /5 unread/ });
	expect(quiet).toHaveClass("size-[var(--spacing-2)]");
	expect(quiet.firstElementChild).toHaveClass("sr-only");
});

test("an unread mention marks the row, muted or not, and stops once nothing is unread", () => {
	const chat = (id: string, extra: Partial<Conversation>): Conversation => ({
		...personChat(id, id),
		lastMessage: { body: "ping", senderKind: "person", createdAt: "2026-11-29T01:00:00.000Z" },
		...extra,
	});
	data.items = [
		chat("Loud", { unreadCount: 2, unreadMention: true }),
		chat("Quiet", { unreadCount: 2, unreadMention: true, muted: true }),
		chat("Plain", { unreadCount: 2 }),
		chat("Stale", { unreadCount: 0, unreadMention: true }),
	];
	render(localised(people()));
	for (const name of ["Loud", "Quiet"])
		expect(screen.getByRole("button", { name: new RegExp(name) })).toHaveTextContent("[Mentioned you]");
	for (const name of ["Plain", "Stale"])
		expect(screen.getByRole("button", { name: new RegExp(name) })).not.toHaveTextContent("[Mentioned you]");
});

test.each([
	["Pin conversation", data.pin, 0, "Could not change the pin. Try again."],
	["Mark as read", data.markRead, 1, "Could not change the read state. Try again."],
	["Mark as unread", data.markUnread, 0, "Could not change the read state. Try again."],
] as const)(
	"%s shows one temporary notice, clears on retry and ignores late failures",
	(action, mutate, unreadCount, text) => {
		vi.useFakeTimers();
		data.items = [
			personChat("target", "Target chat", {
				unreadCount,
				lastMessage: { body: "hi", senderKind: "person", createdAt: "2026-11-29T01:00:00.000Z" },
			}),
		];
		const view = (open: boolean) => localised(<AppNoticeProvider>{open && people()}</AppNoticeProvider>);
		const { rerender } = render(view(true));
		const run = () => {
			fireEvent.contextMenu(screen.getByRole("button", { name: /Target chat/ }));
			fireEvent.click(screen.getByRole("menuitem", { name: action }));
			return mutate.mock.calls.at(-1)?.[1].onError;
		};
		const fail = run();
		act(() => {
			fail();
			fail();
		});
		expect(screen.getByText(text).closest(".app-notice")).not.toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
		act(() => vi.advanceTimersByTime(2999));
		expect(screen.getByText(text)).toBeVisible();
		act(() => vi.advanceTimersByTime(1));
		expect(screen.queryByText(text)).toBeNull();
		const failAgain = run();
		act(() => failAgain());
		expect(screen.getByText(text)).toBeVisible();
		const lateFailure = run();
		expect(screen.queryByText(text)).toBeNull();
		rerender(view(false));
		act(() => lateFailure());
		expect(screen.queryByText(text)).toBeNull();
	},
);

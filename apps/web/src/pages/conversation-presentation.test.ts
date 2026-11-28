import type { Conversation } from "@yonder/protocol";
import { expect, test } from "vitest";
import {
	conversationPeer,
	conversationTitle,
	messageListUnread,
	selectedConversation,
} from "./conversation-presentation.tsx";

const primary: Conversation = {
	id: "original",
	isPrimary: true,
	kind: "direct",
	title: null,
	members: [
		{ memberId: "person", kind: "person", handle: "person1", displayName: "Me", avatarUrl: null },
		{ memberId: "bot", kind: "bot", handle: "bot123", displayName: "Primary", avatarUrl: null },
	],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
};
const newer: Conversation = {
	...primary,
	id: "newer",
	isPrimary: false,
	members: [{ memberId: "another", kind: "bot", handle: "another", displayName: "Another", avatarUrl: null }],
};

test("main stays on the primary bot after adding chats, while explicit ids select their actual peer", () => {
	expect(selectedConversation([newer, primary], "main", "bot")?.id).toBe("original");
	const legacy = { ...primary };
	delete legacy.isPrimary;
	expect(selectedConversation([newer, legacy], null, "bot")?.id).toBe("original");
	expect(selectedConversation([newer, primary], "newer", "bot")?.id).toBe("newer");
	expect(conversationTitle(newer, "person")).toBe("Another");
});

const host = { memberId: "host", kind: "person", handle: "owner", displayName: "Owner", avatarUrl: null } as const;
const visitor = {
	memberId: "visitor",
	kind: "person",
	handle: "stranger",
	displayName: "Stranger",
	avatarUrl: null,
} as const;
const otherBot = {
	memberId: "otherbot",
	kind: "bot",
	handle: "otherbot",
	displayName: "Someone's BOT",
	avatarUrl: null,
} as const;

test("a visit chat names the visitor to its host and the Bot to its visitor", () => {
	const visit = { id: "visit", state: "pending" as const, trialSent: 3, trialLimit: 3, botId: "otherbot" };
	const asHost: Conversation = { ...primary, members: [host, visitor, otherBot], visit: { ...visit, role: "host" } };
	const asVisitor: Conversation = { ...asHost, visit: { ...visit, role: "visitor" } };
	expect(conversationPeer(asHost, host.memberId)?.displayName).toBe("Stranger");
	expect(conversationTitle(asHost, host.memberId)).toBe("Stranger");
	expect(conversationPeer(asVisitor, visitor.memberId)?.displayName).toBe("Someone's BOT");
	expect(conversationTitle(asVisitor, visitor.memberId)).toBe("Someone's BOT");
});

test("the visits route accepts only inbound conversation IDs", () => {
	const inbound = {
		...newer,
		id: "inbound",
		visit: { id: "visit", role: "host", state: "pending", trialSent: 3, trialLimit: 3, botId: "bot" },
	} satisfies Conversation;
	const outbound: Conversation = { ...inbound, id: "outbound", visit: { ...inbound.visit, role: "visitor" } };
	const items = [primary, newer, inbound, outbound];
	expect(selectedConversation(items, "inbound", "bot", true)).toBe(inbound);
	for (const id of ["main", "original", "newer", "outbound", "missing"])
		expect(selectedConversation(items, id, "bot", true)).toBeUndefined();
	expect(selectedConversation(items, "outbound", "bot")).toBe(outbound);
});

const unread = (id: string, unreadCount: number, extra: Partial<Conversation> = {}): Conversation => ({
	...primary,
	id,
	isPrimary: false,
	unreadCount,
	...extra,
});

test("the Messages entry sums normal chats; the main Bot leaves it on a phone only", () => {
	const items = [unread("original", 4, { isPrimary: true }), unread("a", 2), unread("b", 3)];
	expect(messageListUnread(items, "original", true)).toEqual({ count: 5, dot: false });
	expect(messageListUnread(items, "original", false)).toEqual({ count: 9, dot: false });
});

test("muted chats never add to the count; with nothing else unread they raise the dot", () => {
	expect(messageListUnread([unread("a", 2), unread("m", 7, { muted: true })], undefined, false)).toEqual({
		count: 2,
		dot: false,
	});
	expect(messageListUnread([unread("a", 0), unread("m", 7, { muted: true })], undefined, false)).toEqual({
		count: 0,
		dot: true,
	});
	expect(messageListUnread([unread("m", 0, { muted: true })], undefined, false)).toEqual({ count: 0, dot: false });
});

test("the visit folder and hidden chats stay out of the Messages entry", () => {
	const visit = { id: "v", role: "host", state: "open", trialSent: 0, trialLimit: 3, botId: "bot" } as const;
	expect(
		messageListUnread([unread("v", 5, { visit }), unread("h", 5, { hiddenFromMessages: true })], undefined, false),
	).toEqual({ count: 0, dot: false });
	expect(messageListUnread([unread("v", 5, { visit, muted: true })], undefined, false).dot).toBe(false);
});

test("on a phone a muted main Bot has its own tab and does not raise the Messages dot", () => {
	expect(messageListUnread([unread("original", 3, { isPrimary: true, muted: true })], "original", true)).toEqual({
		count: 0,
		dot: false,
	});
});

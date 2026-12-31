// @vitest-environment jsdom
import type { Conversation } from "@yonder/protocol";
import { locate, MOBILE_TABS } from "@yonder/ui-shell";
import { expect, test } from "vitest";
import {
	conversationPath,
	isPeopleConversation,
	isVisiblePeopleConversation,
	peopleChatId,
	peopleChatPath,
} from "./conversation-path.ts";
import { peopleActionParent } from "./people-action.ts";

const context = { personId: "me", contacts: [], bot: undefined };
const member = (memberId: string) => ({
	memberId,
	handle: memberId,
	displayName: memberId,
	avatarUrl: null,
	kind: "person" as const,
});
const conversation: Conversation = {
	id: "chat/1",
	kind: "direct",
	title: null,
	lastMessageAt: null,
	members: [member("me"), member("friend")],
	unreadCount: 0,
	pinned: false,
	version: 1,
};

test("Yonder routes human messages to the People tab and preserves escaped ids", () => {
	expect(MOBILE_TABS).toContain("people");
	expect(locate("/people/contacts/requests/r1")).toEqual({ tab: "people", detail: ["contacts", "requests", "r1"] });
	for (const chat of [conversation, { ...conversation, kind: "group" as const }]) {
		const path = conversationPath(chat, context);
		expect(path).toBe("/people/chat%2F1");
		expect(locate(path)).toEqual({ tab: "people", detail: ["chat/1"] });
	}
});

test("Sending never accepts primary, system, incomplete or mixed Bot conversations", () => {
	const mixed = [member("me"), { ...member("bot"), kind: "bot" as const }];
	const variants: Partial<Conversation>[] = [
		{ isPrimary: true },
		{ kind: "system" },
		{ members: [] },
		{ members: mixed },
		{ kind: "group", members: mixed },
	];
	for (const patch of variants) expect(isPeopleConversation({ ...conversation, ...patch })).toBe(false);
	expect(conversationPath({ ...conversation, isPrimary: true }, context)).toBe("/ai");
});

test.each([
	["/people/add", "/people"],
	["/people/add/scan", "/people/add"],
	["/people/contacts/add/invite", "/people/contacts/add"],
	["/people/contacts/group/add/invite", "/people/contacts/group/add"],
	["/people/group/add", "/people/group"],
	["/people/group", "/people"],
	["/people/contacts/requests", null],
])("People Back derives the immediate parent of %s even without history", (path, expected) => {
	expect(peopleActionParent(locate(path)?.detail ?? [], null)).toBe(expected);
});

test("People actions return to the split detail that launched them", () => {
	expect(peopleActionParent(["add"], "/people/chat%2F1")).toBe("/people/chat%2F1");
	expect(peopleActionParent(["contacts", "group"], "/people/contacts/requests")).toBe("/people/contacts/requests");
	expect(peopleActionParent(["contacts", "group"], "/ai")).toBe("/people/contacts");
});

test("an open mixed group is history only for the participating person", () => {
	const group: Conversation = {
		...conversation,
		kind: "group",
		members: [...conversation.members, { ...member("bot"), kind: "bot" }],
	};
	expect(isPeopleConversation(group)).toBe(false);
	expect(isVisiblePeopleConversation(group, "me")).toBe(true);
	expect(conversationPath(group, context)).toBe("/people/chat%2F1");
	for (const personId of [undefined, "bot", "absent"]) {
		expect(isVisiblePeopleConversation(group, personId)).toBe(false);
		expect(conversationPath(group, { ...context, personId })).toBe("/ai");
	}
	for (const closedReason of ["removed", "dissolved"] as const) {
		expect(isVisiblePeopleConversation({ ...group, closedReason }, "me")).toBe(false);
		expect(isPeopleConversation({ ...group, members: conversation.members, closedReason })).toBe(false);
	}
	for (const patch of [{ isPrimary: true }, { kind: "direct" as const }, { kind: "system" as const }]) {
		expect(isVisiblePeopleConversation({ ...group, ...patch }, "me")).toBe(false);
	}
});

test("contacts and chats resolve the same encoded chat without targeting other details", () => {
	for (const fromContacts of [false, true]) {
		const path = peopleChatPath(conversation.id, fromContacts);
		expect(path).toBe(fromContacts ? "/people/contacts/chat/chat%2F1" : "/people/chat%2F1");
		expect(peopleChatId(locate(path)?.detail ?? [])).toBe(conversation.id);
	}
	for (const path of [
		"contacts",
		"contacts/profile/a",
		"contacts/requests/r",
		"group",
		"add",
		"contacts/chat/id/extra",
	]) {
		expect(peopleChatId(locate(`/people/${path}`)?.detail ?? [])).toBeUndefined();
	}
});

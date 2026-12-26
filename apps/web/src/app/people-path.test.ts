// @vitest-environment jsdom
import type { Conversation } from "@yonder/protocol";
import { locate, MOBILE_TABS } from "@yonder/ui-shell";
import { expect, test, vi } from "vitest";
import { conversationPath, isPeopleConversation } from "./conversation-path.ts";

vi.hoisted(() => vi.stubEnv("VITE_YONDER_PREVIEW", "1"));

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

test("Preview routes human messages to the People tab and preserves escaped ids", () => {
	expect(MOBILE_TABS).toContain("people");
	expect(locate("/people/contacts/requests/r1")).toEqual({ tab: "people", detail: ["contacts", "requests", "r1"] });
	for (const chat of [conversation, { ...conversation, kind: "group" as const }]) {
		const path = conversationPath(chat, context);
		expect(path).toBe("/people/chat%2F1");
		expect(locate(path)).toEqual({ tab: "people", detail: ["chat/1"] });
	}
});

test("People never accepts primary, system, incomplete or mixed Bot conversations", () => {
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

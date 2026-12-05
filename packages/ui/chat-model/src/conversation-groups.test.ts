import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { describe, expect, test } from "vitest";
import {
	aiBotChoices,
	aiConversations,
	aiUnread,
	classifyConversation,
	peoplePair,
	peopleRows,
	peopleUnread,
} from "./conversation-groups.ts";

const me: ConversationMember = { memberId: "me", kind: "person", handle: "me", displayName: "我", avatarUrl: null };
const person = (id: string, handle: string): ConversationMember => ({
	memberId: id,
	kind: "person",
	handle,
	displayName: handle,
	avatarUrl: null,
});
const bot = (id: string, owner?: string): ConversationMember => ({
	memberId: id,
	kind: "bot",
	handle: id,
	displayName: id,
	avatarUrl: null,
	...(owner ? { botOwner: { handle: owner, displayName: owner, avatarUrl: null } } : {}),
});
const chat = (id: string, peer: ConversationMember, extra: Partial<Conversation> = {}): Conversation => ({
	id,
	kind: "direct",
	title: null,
	members: [me, peer],
	lastMessageAt: null,
	unreadCount: 0,
	pinned: false,
	version: 1,
	...extra,
});

const mainBot = { id: "main-bot", kind: "bot", ownerId: "me" } as Member;
const secondBot = { id: "second-bot", kind: "bot", ownerId: "me" } as Member;
const ctx = { personId: "me", bot: mainBot, contacts: [secondBot] };
const at = (createdAt: string) => ({ lastMessage: { createdAt } }) as Partial<Conversation>;

const main = chat("main", bot("main-bot"), { isPrimary: true });
const second = chat("second", bot("second-bot"));
const alice = chat("alice", person("alice-id", "alice"), at("2026-01-01T10:00:00Z"));
const aliceBot = chat("alice-bot", bot("alice-ai", "alice"), at("2026-01-01T12:00:00Z"));
const stranger = chat("stranger", bot("stranger-ai", "someone"), {
	visit: { id: "v1", role: "visitor", state: "open", botId: "stranger-ai", trialSent: 0, trialLimit: 3 },
} as Partial<Conversation>);
const visitor = chat("visitor", person("v", "visitor"), {
	visit: { id: "v2", role: "host", state: "open", botId: "main-bot", trialSent: 0, trialLimit: 3 },
	unreadCount: 2,
} as Partial<Conversation>);
const group = chat("group", person("g", "g"), { kind: "group" });

describe("classifyConversation", () => {
	test("own Bots and visits belong to the AI page, everyone else to People", () => {
		expect(classifyConversation(main, ctx)).toBe("own-bot");
		expect(classifyConversation(second, ctx)).toBe("own-bot");
		expect(classifyConversation(visitor, ctx)).toBe("visit");
		expect(classifyConversation(alice, ctx)).toBe("person");
		expect(classifyConversation(aliceBot, ctx)).toBe("foreign-bot");
		expect(classifyConversation(group, ctx)).toBe("group");
	});
});

describe("peopleRows", () => {
	test("folds a friend's Bot into the friend's row and keeps own Bots and visits out", () => {
		const rows = peopleRows([main, second, visitor, alice, aliceBot, group], ctx);
		expect(rows.map((row) => [row.chat.id, row.pair?.id ?? null])).toEqual([
			["alice", "alice-bot"],
			["group", null],
		]);
	});

	test("a Bot whose owner is not a person in the list keeps its own row", () => {
		const rows = peopleRows([alice, stranger], ctx);
		expect(rows.map((row) => row.chat.id).sort()).toEqual(["alice", "stranger"]);
		expect(rows.find((row) => row.chat.id === "stranger")?.kind).toBe("foreign-bot");
	});

	test("pinned rows first, then the row whose newest half is most recent", () => {
		const bob = chat("bob", person("bob-id", "bob"), at("2026-01-01T11:00:00Z"));
		expect(peopleRows([bob, alice, aliceBot], ctx).map((row) => row.chat.id)).toEqual(["alice", "bob"]);
		expect(peopleRows([alice, aliceBot, { ...bob, pinned: true }], ctx).map((row) => row.chat.id)).toEqual([
			"bob",
			"alice",
		]);
		expect(peopleRows([bob, alice, { ...aliceBot, pinned: true }], ctx).map((row) => row.chat.id)).toEqual([
			"alice",
			"bob",
		]);
	});
});

describe("peopleRows with an unspoken chat", () => {
	const quiet = chat("quiet", person("quiet-id", "quiet"));
	const quietBot = chat("quiet-bot", bot("quiet-ai", "quiet"));

	test("a direct chat with no message and no unread stays out until someone speaks", () => {
		expect(peopleRows([quiet, alice], ctx).map((row) => row.chat.id)).toEqual(["alice"]);
		expect(peopleRows([{ ...quiet, unreadCount: 1 }], ctx).map((row) => row.chat.id)).toEqual(["quiet"]);
		expect(peopleRows([{ ...quiet, ...at("2026-01-01T09:00:00Z") }], ctx)).toHaveLength(1);
	});

	test("an unspoken chat whose Bot has spoken keeps the shared row", () => {
		const rows = peopleRows([quiet, { ...quietBot, ...at("2026-01-01T09:00:00Z") }], ctx);
		expect(rows.map((row) => [row.chat.id, row.pair?.id])).toEqual([["quiet", "quiet-bot"]]);
		expect(peopleRows([quiet, quietBot], ctx)).toEqual([]);
	});
});

describe("peoplePair and unread", () => {
	test("finds the pair from either half", () => {
		for (const id of ["alice", "alice-bot"])
			expect(peoplePair([alice, aliceBot], ctx, id)).toEqual({ person: alice, bot: aliceBot });
		expect(peoplePair([alice], ctx, "alice")).toBeNull();
	});

	test("splits unread between the People mark and the AI mark", () => {
		const items = [
			{ ...main, unreadCount: 1 },
			{ ...second, unreadCount: 2 },
			visitor,
			{ ...alice, unreadCount: 4 },
			{ ...aliceBot, unreadCount: 1 },
			{ ...group, unreadCount: 3, muted: true },
		];
		expect(aiUnread(items, ctx)).toEqual({ count: 5, dot: false });
		expect(peopleUnread(items, ctx)).toEqual({ count: 5, dot: false });
		expect(peopleUnread([{ ...group, unreadCount: 3, muted: true }], ctx)).toEqual({ count: 0, dot: true });
	});

	test("aiConversations lists the main chat, other own Bots and visits", () => {
		const result = aiConversations([alice, second, visitor, main], ctx);
		expect(result.main?.id).toBe("main");
		expect(result.others.map((item) => item.id)).toEqual(["second"]);
		expect(result.visits.map((item) => item.id)).toEqual(["visitor"]);
	});
});

test("the Bot picker chooses one chat per Bot, keeping the primary and newest eligible chats", () => {
	const duplicateMain = chat("main-history", bot("main-bot"), at("2026-01-02T10:00:00Z"));
	const newerSecond = chat("second-new", bot("second-bot"), at("2026-01-03T10:00:00Z"));
	const rows = aiConversations([second, newerSecond, duplicateMain, main, visitor, stranger], ctx);
	expect(aiBotChoices(rows, ctx).map(({ id }) => id)).toEqual(["main", "second-new"]);
});

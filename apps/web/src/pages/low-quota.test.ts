import type { QuotaResponse } from "@yonder/protocol";
import { type CachedMessage, createMemoryStorage } from "@yonder/ui-data";
import { expect, test } from "vitest";
import { quotaMarker } from "./low-quota.ts";

const now = Date.now();
const iso = (offset: number) => new Date(now + offset).toISOString();
const item = (id: string, conversationId = "chat"): CachedMessage => ({
	id,
	conversationId,
	body: "private text",
	senderId: "bot",
	senderKind: "bot",
	type: "text",
	streaming: false,
	attachments: [],
	replyToId: null,
	createdAt: iso(-1000),
	editedAt: null,
	version: 1,
});
function balance(remaining: number, usedToday = 0, extraRemaining = 0) {
	return {
		cycle: { start: iso(-10000), resetsAt: iso(86400000) },
		pools: { main: { remaining: remaining + extraRemaining, daily: { granted: 100, remaining, extraRemaining } } },
		resetCards: { usedToday },
	} as QuotaResponse;
}

test("thresholds stay at the original message across updates, chats and reloads", () => {
	const storage = createMemoryStorage();
	const mark = (n: number, id: string, chat = "chat") =>
		quotaMarker(storage, "owner", balance(n), [item(id, chat)], true);
	expect(mark(21, "a")).toBeUndefined();
	const first = mark(20, "b");
	expect(first).toMatchObject({ percent: 20, messageId: "b" });
	expect(mark(16, "c")).toEqual(first);
	expect(mark(6, "d", "other")).toEqual(first);
	const last = mark(3, "e");
	expect(last).toMatchObject({ percent: 3, messageId: "e", threshold: 5 });
	expect(mark(1, "f")).toEqual(last);
	expect(mark(0, "g")).toBeUndefined();
	expect(storage.get("quota-reminder:owner")).not.toContain("private text");
});
test("an extra reserve, inactive chat, expired cycle or stale messages never consume a reminder", () => {
	const storage = createMemoryStorage();
	const anchor = item("new");
	const q = balance(5);
	expect(quotaMarker(storage, "me", balance(5, 0, 10), [anchor], true)).toBeUndefined();
	expect(quotaMarker(storage, "me", q, [anchor], false)).toBeUndefined();
	expect(
		quotaMarker(storage, "me", { ...q, cycle: { ...q.cycle, resetsAt: iso(-100) } }, [anchor], true),
	).toBeUndefined();
	expect(
		quotaMarker(
			storage,
			"me",
			q,
			[
				{ ...anchor, createdAt: iso(-11000) },
				{ ...anchor, pending: true },
				{ ...anchor, streaming: true },
			],
			true,
		),
	).toBeUndefined();
	expect(storage.get("quota-reminder:me")).toBeNull();
	expect(quotaMarker(storage, "me", q, [anchor], true)).toMatchObject({ percent: 5, messageId: "new" });
});
test("a card does not re-arm spent thresholds but another owner or a fresh day can see them", () => {
	const storage = createMemoryStorage();
	const mark = (n: number, used: number, person = "me") =>
		quotaMarker(storage, person, balance(n, used), [item("a")], true);
	expect(mark(3, 0)?.percent).toBe(3);
	expect(mark(100, 1)).toBeUndefined();
	expect(mark(20, 1)).toBeUndefined();
	expect(mark(5, 1)).toBeUndefined();
	expect(mark(20, 0, "peer")?.percent).toBe(20);
	const next = balance(14);
	next.cycle.start = iso(-2000);
	expect(quotaMarker(storage, "me", next, [item("b")], true)).toMatchObject({ percent: 14, messageId: "b" });
});

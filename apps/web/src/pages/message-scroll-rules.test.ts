import type { Message } from "@yonder/protocol";
import { describe, expect, test } from "vitest";
import {
	distanceToEnd,
	isAtEnd,
	isLatestAway,
	isOwnMessage,
	messageArrivals,
	STICK_DISTANCE,
} from "./message-scroll-rules.ts";

const metrics = (scrollTop: number, scrollHeight = 1000, clientHeight = 200) => ({
	scrollHeight,
	clientHeight,
	scrollTop,
});

describe("stick to the end", () => {
	test("the end is within 48px, so late images and rounded layout keep the reader there", () => {
		expect(STICK_DISTANCE).toBe(48);
		expect(distanceToEnd(metrics(800))).toBe(0);
		expect(isAtEnd(metrics(800))).toBe(true);
		expect(isAtEnd(metrics(752))).toBe(true);
		expect(isAtEnd(metrics(751))).toBe(false);
	});

	test("a fractional scrollTop still counts as the end", () => {
		expect(isAtEnd(metrics(799.5))).toBe(true);
	});

	test("an empty viewport is never at the end", () => {
		expect(isAtEnd({ scrollHeight: 0, clientHeight: 0, scrollTop: 0 })).toBe(false);
	});

	test("the return button appears only after 120px away", () => {
		expect(isLatestAway(metrics(680))).toBe(false);
		expect(isLatestAway(metrics(679))).toBe(true);
	});
});

describe("own messages", () => {
	const own = { id: "temp_nonce", senderId: "me" };
	test("an optimistic or saved message from the reader is their own", () => {
		expect(isOwnMessage(own, "me")).toBe(true);
		expect(isOwnMessage({ id: "sent-1", senderId: "me" }, "me")).toBe(true);
	});

	test("an optimistic message is the reader's own even before the account has loaded", () => {
		expect(isOwnMessage(own, undefined)).toBe(true);
	});

	test("the server's copy replacing the optimistic one is not another send", () => {
		expect(isOwnMessage({ id: "sent-1", senderId: "me" }, "me", "temp_nonce")).toBe(false);
	});

	test("someone else's message or an unknown sender is not", () => {
		expect(isOwnMessage({ id: "m", senderId: "other" }, "me")).toBe(false);
		expect(isOwnMessage({ id: "m" }, "me")).toBe(false);
		expect(isOwnMessage(undefined, "me")).toBe(false);
	});
});

describe("readable arrivals", () => {
	const row = (id: string, extra: Partial<Message> = {}): Message => ({
		id,
		body: id,
		conversationId: "chat",
		senderId: "other",
		senderKind: "bot",
		type: "text",
		attachments: [],
		createdAt: id,
		replyToId: null,
		editedAt: null,
		streaming: false,
		version: 1,
		...extra,
	});
	const first = row("a");
	const temp = row("temp_nonce", { senderId: "me" });
	const saved = row("saved", { senderId: "me" });
	test("an older page, a replaced optimistic send and a live reply can arrive together", () => {
		const result = messageArrivals([first, temp], [row("past"), first, saved, row("b")], new Set(), "me");
		expect(result.own).toBe(false);
		expect([...result.pending]).toEqual(["b"]);
		expect(messageArrivals([first], [first, temp, row("b")], new Set(), "me").own).toBe(true);
	});
	test("blank rows and stream chunks count once, only when readable, in message order", () => {
		const empty = row("bot", { body: "" });
		const stream = row("bot", { streaming: true });
		const middle = row("middle");
		const before = [first, empty, middle];
		const after = [first, stream, middle];
		const initial = messageArrivals([first], before, new Set(), "me");
		expect([...initial.pending]).toEqual(["middle"]);
		const streaming = messageArrivals(before, after, initial.pending, "me");
		expect([...streaming.pending]).toEqual(["middle"]);
		expect(streaming.incoming).toBe(true);
		const next = [first, { ...stream, body: "continued" }, middle];
		expect(messageArrivals(after, next, streaming.pending, "me").incoming).toBe(false);
		const done = [first, row("bot"), middle];
		expect([...messageArrivals(after, done, streaming.pending, "me").pending]).toEqual(["bot", "middle"]);
		expect(messageArrivals(done, [first, row("bot", { version: 2 }), middle], new Set(), "me").pending.size).toBe(0);
	});
	test("a replacement page and hidden cards do not count", () => {
		const task = row("task", { body: null, taskSession: { id: "x", title: "x" } });
		expect(messageArrivals([first], [row("other")], new Set(), "me").pending.size).toBe(0);
		expect(messageArrivals([first], [first, task], new Set(), "me").pending.size).toBe(0);
		expect([...messageArrivals([first], [first, task], new Set(), "me", { taskSessions: true }).pending]).toEqual([
			"task",
		]);
	});
});

import { type InfiniteData, notifyManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import type { Message, MessagePage } from "@yonder/protocol";
import { expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import { editCachedMessage, updateMessage, updateRun } from "./message-cache.ts";

const key = keys.messages.latest("c");
function row(id: string, other: Partial<Message> = {}): Message {
	return {
		id,
		conversationId: "c",
		senderId: "person",
		senderKind: "person",
		type: "text",
		body: id,
		attachments: [],
		replyToId: null,
		createdAt: "2026-01-01T00:00:00Z",
		editedAt: null,
		streaming: false,
		version: 1,
		...other,
	};
}

function history(...pages: Message[][]) {
	const client = new QueryClient({ defaultOptions: { queries: { structuralSharing: false } } });
	client.setQueryData(key, {
		pages: pages.map((items, index) => ({
			items,
			hasMore: index + 1 < pages.length,
			nextCursor: index + 1 < pages.length ? String(index + 1) : null,
		})),
		pageParams: pages.map((_, index) => (index ? String(index) : undefined)),
	});
	const read = () => client.getQueryData<InfiniteData<MessagePage>>(key)?.pages ?? [];
	return { client, read };
}

test("one message updates history and the list synchronously and notifies both views together", async () => {
	const { client, read } = history([]);
	const list = keys.conversations.list();
	client.setQueryData(list, { items: [{ id: "c" }] });
	const changed = new Set<typeof key | typeof list>();
	const stops: (() => void)[] = [];
	// Use the same notification boundary as useQuery. The first delivery must include both keys.
	const firstBatch = new Promise<void>((resolve) => {
		for (const queryKey of [key, list]) {
			const observer = new QueryObserver(client, { queryKey, enabled: false });
			const notify = notifyManager.batchCalls(() => {
				changed.add(queryKey);
				resolve();
			});
			stops.push(observer.subscribe(notify));
		}
	});
	try {
		const message = row("new");
		updateMessage(client, message);
		expect(read()[0]?.items).toEqual([message]);
		expect(client.getQueryData(list)).toMatchObject({ items: [{ lastMessage: { body: message.body } }] });
		await firstBatch;
		expect(changed).toEqual(new Set([key, list]));
	} finally {
		for (const stop of stops) stop();
	}
});

test("new messages, streaming and run events leave older pages intact before structural sharing", () => {
	const { client, read } = history([row("first")], [row("older")], [row("oldest")]);
	const original = read();
	updateMessage(client, row("new"));
	updateMessage(client, row("new", { version: 2, body: "second" }));
	updateRun(client, { id: "r", conversationId: "c", messageId: "new", userMessageId: "first", status: "running" });
	expect(original[0]?.items).toHaveLength(1);
	expect(read()[0]?.items[1]).toMatchObject({ body: "second", run: { id: "r" } });
	expect(read()[1]).toBe(original[1]);
	expect(read()[2]).toBe(original[2]);
	const before = read();
	updateRun(client, { id: "r", conversationId: "c", messageId: "absent", userMessageId: "first", status: "completed" });
	expect(read()).toBe(before);
});

test("older receipt matches its optimistic row, then rejects late echoes while preserving unrelated senders", () => {
	const local = row("temp_local", { clientNonce: "same" });
	const other = row("other", { clientNonce: "same", senderId: "another" });
	const { client, read } = history([], [local], [other]);
	updateMessage(client, row("warm"));
	const receipt = row("server", { clientNonce: "same", version: 2 });
	updateMessage(client, receipt);
	updateMessage(client, { ...local, pending: true });
	updateMessage(client, row("server", { body: "stale" }));
	expect(read().flatMap((page) => page.items.map((item) => item.id))).toEqual(["warm", "server", "other"]);
	expect(read()[1]?.items[0]?.body).toBe("server");
	updateMessage(client, row("server", { version: 3, body: "changed" }));
	expect(read()[1]?.items[0]?.body).toBe("changed");
});

test("old duplicates update together; a recall also redacts quotes on nonmatching pages", () => {
	const source = row("s");
	const quote = row("q", { replyToId: "s", replyTo: { id: "s", senderId: "person", snippet: "original" } });
	const { client, read } = history([row("latest")], [source, source], [quote], [source]);
	updateMessage(client, row("warm"));
	editCachedMessage(client, "c", "s", (m) => ({ ...m, feedback: "up" }));
	const sources = () => read().flatMap((p) => p.items.filter((i) => i.id === "s"));
	expect(sources().map((m) => m.feedback)).toEqual(["up", "up", "up"]);
	updateMessage(client, { ...source, body: null, recalled: { at: source.createdAt, by: "owner" }, version: 2 });
	expect(sources().map((m) => m.body)).toEqual([null, null, null]);
	expect(read()[2]?.items[0]?.replyTo).toMatchObject({ snippet: "", recalled: true });
});

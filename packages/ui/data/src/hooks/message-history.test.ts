import { type InfiniteData, InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import type { Message, MessagePage, Run } from "@yonder/protocol";
import { expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import { applyChatHistoryClear, removeMessage, updateMessage, updateRun } from "../realtime/message-cache.ts";
import { fetchHistoryPage, shareMessageHistory } from "./message-history.ts";

const conversation = "chat";
const key = keys.messages.latest(conversation);
const row = (id: string, version = 1, createdAt = "2026-11-22T12:00:00.000Z"): Message => ({
	id,
	conversationId: conversation,
	senderId: "bot",
	senderKind: "bot",
	type: "text",
	body: `v${version}`,
	attachments: [],
	replyToId: null,
	createdAt,
	editedAt: null,
	streaming: version === 1,
	version,
});
const page = (items: Message[], nextCursor: string | null = null) => ({ items, nextCursor, hasMore: !!nextCursor });

function deferred<T = MessagePage>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function options(client: QueryClient, load: (cursor?: string) => Promise<MessagePage>) {
	return {
		queryKey: key,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam, signal }: { pageParam: string | undefined; signal: AbortSignal }) =>
			fetchHistoryPage(client, conversation, pageParam, signal, () => load(pageParam)),
		getNextPageParam: ({ nextCursor }: MessagePage) => nextCursor ?? undefined,
		structuralSharing: shareMessageHistory,
	};
}

test("a multi-page HTTP refresh keeps newer and newly arrived realtime messages at the final write", async () => {
	const client = new QueryClient();
	const first = page([row("same"), row("falls-out"), row("run")], "older");
	const older = deferred();
	const requested = deferred<void>();
	client.setQueryData(key, { pages: [first, page([row("old")])], pageParams: [undefined, "older"] });
	const refreshing = client.fetchInfiniteQuery(
		options(client, async (cursor) => {
			if (!cursor) return page([row("same"), row("run")], "older");
			requested.resolve();
			return older.promise;
		}),
	);
	await requested.promise;
	updateMessage(client, row("same", 2));
	updateMessage(client, row("new"));
	const run: Run = { id: "r", conversationId: conversation, messageId: "run", userMessageId: "u", status: "completed" };
	updateRun(client, run);
	older.resolve(page([row("old")]));
	await refreshing;
	const data = client.getQueryData<InfiniteData<MessagePage>>(key);
	expect(data?.pages[0]?.items).toEqual([row("same", 2), { ...row("run"), run }, row("new")]);
	expect(data?.pages[1]?.items).toEqual([row("old")]);
	expect(data?.pageParams).toEqual([undefined, "older"]);
	client.clear();
});

test("loading an older page cannot restore a copied stale latest page or duplicate a moved row", async () => {
	const client = new QueryClient();
	const older = deferred();
	const requested = deferred<void>();
	client.setQueryData(key, { pages: [page([row("same")], "older")], pageParams: [undefined] });
	const observer = new InfiniteQueryObserver(
		client,
		options(client, async () => {
			requested.resolve();
			return older.promise;
		}),
	);
	const fetching = observer.fetchNextPage();
	await requested.promise;
	updateMessage(client, row("same", 2));
	updateMessage(client, row("new"));
	older.resolve(page([row("same"), row("older")]));
	await fetching;
	const data = client.getQueryData<InfiniteData<MessagePage>>(key);
	expect(data?.pages.map(({ items }) => items)).toEqual([[row("same", 2), row("new")], [row("older")]]);
	expect(data?.pageParams).toEqual([undefined, "older"]);
	client.clear();
});

test("a delayed pre-clear page cannot restore hidden rows or old cursors", async () => {
	const client = new QueryClient();
	const cutoff = { createdAt: "2026-11-22T12:01:00.000000Z", messageId: "old" };
	const old = row("old");
	const earlier = row("current", 1, "2026-11-22T12:02:00.000Z");
	const current = { ...earlier, body: "v2", streaming: false, version: 2 };
	const late = deferred();
	client.setQueryData(key, { pages: [page([old, earlier], "old-cursor")], pageParams: [undefined] });
	const refreshing = client.fetchInfiniteQuery(options(client, () => late.promise)).catch(() => undefined);
	updateMessage(client, current);
	applyChatHistoryClear(client, conversation, cutoff);
	late.resolve(page([old], "old-cursor"));
	await refreshing;
	expect(client.getQueryData<InfiniteData<MessagePage>>(key)?.pages).toEqual([
		{ ...page([current]), historyClearedThrough: cutoff },
	]);
	await client.fetchInfiniteQuery(options(client, async () => page([old], "old-cursor")));
	expect(client.getQueryData<InfiniteData<MessagePage>>(key)?.pages).toEqual([
		{ ...page([current]), historyClearedThrough: cutoff },
	]);
	client.clear();
});

test("history already in flight cannot overwrite a same-version vote change or unredact a recalled reply", async () => {
	const client = new QueryClient();
	const voted = { ...row("vote"), feedback: "up" as const };
	const source = row("source");
	const reply = {
		...row("reply"),
		replyToId: source.id,
		replyTo: { id: source.id, senderId: source.senderId, snippet: "original" },
	};
	const stale = page([voted, source, reply]);
	client.setQueryData(key, { pages: [stale], pageParams: [undefined] });
	const late = deferred();
	const fetching = client.fetchInfiniteQuery(options(client, () => late.promise));
	updateMessage(client, row("vote"));
	updateMessage(client, {
		...source,
		recalled: { at: source.createdAt, by: "sender" },
		body: null,
		version: source.version + 1,
	});
	late.resolve(stale);
	await fetching;
	const items = client.getQueryData<InfiniteData<MessagePage>>(key)?.pages[0]?.items;
	expect(items?.[0]).not.toHaveProperty("feedback");
	expect(items?.[1]).toMatchObject({ body: null, recalled: { by: "sender" } });
	expect(items?.[2]?.replyTo).toMatchObject({ snippet: "", recalled: true });
	client.clear();
});

test.each([1, 5])("latest rows are readable before older responses with %i cached pages", async (count) => {
	const client = new QueryClient();
	const cursors = Array.from({ length: count }, (_, i) => (i ? String(i) : undefined));
	const pages = cursors.map((_, i) => page([row(`old-${i}`)], cursors[i + 1]));
	client.setQueryData(key, { pages, pageParams: cursors });
	const ids = () => client.getQueryData<InfiniteData<MessagePage>>(key)?.pages.flatMap((p) => p.items.map((m) => m.id));
	const second = deferred<void>();
	const resume = deferred<void>();
	const calls: (string | undefined)[] = [];
	const refreshing = client.fetchInfiniteQuery(
		options(client, async (cursor) => {
			calls.push(cursor);
			if (!cursor) return page([row("new"), row("old-0")], cursors[1]);
			if (cursor === "1") {
				second.resolve();
				await resume.promise;
			}
			const result = pages[Number(cursor)];
			if (!result) throw new Error("Unexpected cursor");
			return result;
		}),
	);
	if (count > 1) {
		await second.promise;
		const visible = ids();
		resume.resolve();
		expect(visible?.sort()).toEqual(["new", ...cursors.map((_, i) => `old-${i}`)]);
	}
	await refreshing;
	expect(calls).toEqual(cursors);
	expect(ids()).toEqual(["new", ...cursors.map((_, i) => `old-${i}`)]);
	client.clear();
});

function cachedChat() {
	const client = new QueryClient();
	client.setQueryData(key, {
		pages: [page([row("first")], "older"), page([row("last")])],
		pageParams: [undefined, "older"],
	});
	const items = () => client.getQueryData<InfiniteData<MessagePage>>(key)?.pages.flatMap((p) => p.items);
	return { client, items };
}

test("neither a preview nor the final write restores deletions, recalls, or duplicate replayed rows", async () => {
	const { client, items } = cachedChat();
	const newest = deferred();
	const older = deferred();
	const started = deferred<void>();
	const refreshing = client.fetchInfiniteQuery(
		options(client, async (cursor) => {
			if (!cursor) return newest.promise;
			started.resolve();
			return older.promise;
		}),
	);
	updateMessage(client, row("live", 3));
	updateMessage(client, { ...row("first", 2), recalled: { at: row("first").createdAt, by: "sender" }, body: null });
	removeMessage(client, conversation, "deleted");
	const reply = {
		...row("quote"),
		replyToId: "deleted",
		replyTo: { id: "deleted", senderId: "bot", snippet: "private" },
	};
	newest.resolve(page([row("first"), row("live"), row("deleted"), reply, row("remove-next")], "older"));
	await started.promise;
	expect(items()?.map((m) => m.id)).toEqual(["first", "live", "quote", "remove-next", "last"]);
	expect(items()?.[0]?.body).toBeNull();
	expect(items()?.[1]?.version).toBe(3);
	expect(items()?.[2]?.replyTo).toMatchObject({ snippet: "", missing: true });
	removeMessage(client, conversation, "remove-next");
	older.resolve(page([row("live"), row("last")]));
	await refreshing;
	expect(items()?.map((m) => m.id)).toEqual(["first", "live", "quote", "last"]);
	expect(items()?.[0]?.body).toBeNull();
	expect(items()?.[1]?.version).toBe(3);
	expect(items()?.[2]?.replyTo).toMatchObject({ snippet: "", missing: true });
	client.clear();
});

test.each(["switch account", "remove conversation", "clear history"])(
	"a late latest page cannot repopulate the cache after %s",
	async (action) => {
		const { client, items } = cachedChat();
		const late = deferred();
		const refreshing = client.fetchInfiniteQuery(options(client, () => late.promise)).catch(() => undefined);
		if (action === "switch account") {
			client.clear();
			client.setQueryData(key, { pages: [page([row("other")])], pageParams: [undefined] });
		} else if (action === "remove conversation") {
			client.removeQueries({ queryKey: key });
		} else {
			applyChatHistoryClear(client, conversation, { createdAt: "2026-11-22T12:01:00.000000Z", messageId: "first" });
		}
		const expected = items();
		late.resolve(page([row("late")], "older"));
		await refreshing;
		expect(items()).toEqual(expected);
		client.clear();
	},
);

test("failure after the latest page keeps the reading window; reconnect replaces pages and cursors once", async () => {
	const { client, items } = cachedChat();
	const sequence: (string | undefined)[] = [];
	const load = options(client, async (cursor) => {
		sequence.push(cursor);
		if (!cursor) return page([row("new"), row("first")], "next");
		if (sequence.length === 2) throw new Error("offline");
		return page([row("first"), row("last")]);
	});
	await expect(client.fetchInfiniteQuery(load)).rejects.toThrow("offline");
	expect(items()?.map((m) => m.id)).toEqual(["first", "new", "last"]);
	await client.fetchInfiniteQuery(load);
	expect(sequence).toEqual([undefined, "next", undefined, "next"]);
	expect(items()?.map((m) => m.id)).toEqual(["new", "first", "last"]);
	expect(client.getQueryData<InfiniteData<MessagePage>>(key)?.pageParams).toEqual([undefined, "next"]);
	client.clear();
});

test("leaving during a refresh retains live rows on reopening and the new cursor recovers the displaced row", async () => {
	const { client, items } = cachedChat();
	const older = deferred();
	const requested = deferred<void>();
	const observer = new InfiniteQueryObserver(
		client,
		options(client, async (cursor) => {
			if (!cursor) return page([row("live"), row("first")], "middle");
			requested.resolve();
			return older.promise;
		}),
	);
	const leave = observer.subscribe(() => {});
	updateMessage(client, row("live", 2));
	await requested.promise;
	updateMessage(client, row("late"));
	leave();
	older.resolve(page([row("first")], "end"));
	await Promise.resolve();
	expect(items()?.map((item) => item.id)).toEqual(["first", "live", "late", "last"]);
	const calls: (string | undefined)[] = [];
	const reopened = new InfiniteQueryObserver(
		client,
		options(client, async (cursor) => {
			calls.push(cursor);
			if (!cursor) return page([row("late"), row("live", 2)], "middle");
			if (cursor === "middle") return page([row("first")], "end");
			return page([row("last")]);
		}),
	);
	await reopened.refetch();
	await reopened.fetchNextPage();
	expect(calls).toEqual([undefined, "middle", "end"]);
	expect(items()?.map((item) => item.id)).toEqual(["late", "live", "first", "last"]);
	client.clear();
});

test("a previously unseen quote cannot reveal a recalled source during the first-page preview", async () => {
	const { client, items } = cachedChat();
	const older = deferred();
	const requested = deferred<void>();
	const refreshing = client.fetchInfiniteQuery(
		options(client, async (cursor) => {
			if (!cursor)
				return page(
					[{ ...row("quote"), replyToId: "first", replyTo: { id: "first", senderId: "bot", snippet: "private" } }],
					"older",
				);
			requested.resolve();
			return older.promise;
		}),
	);
	updateMessage(client, { ...row("first", 2), recalled: { at: row("first").createdAt, by: "sender" }, body: null });
	await requested.promise;
	const preview = items()?.find((m) => m.id === "quote");
	older.resolve(page([row("first"), row("last")]));
	await refreshing;
	expect(preview?.replyTo).toMatchObject({ snippet: "", recalled: true });
	expect(items()?.[0]?.replyTo).toMatchObject({ snippet: "", recalled: true });
	client.clear();
});

test.each(["failed", "cancelled"])(
	"a disconnected latest page resumes from its new cursor after a %s refresh",
	async (reason) => {
		const { client, items } = cachedChat();
		const requested = deferred<void>();
		const older = deferred();
		const observer = new InfiniteQueryObserver(
			client,
			options(client, async (cursor) => {
				if (!cursor) return page([row("new"), row("replayed")], "gap");
				requested.resolve();
				if (reason === "failed") throw new Error("offline");
				return older.promise;
			}),
		);
		const leave = observer.subscribe(() => {});
		const result = observer.refetch({ cancelRefetch: false });
		updateMessage(client, row("replayed", 2));
		updateMessage(client, row("another"));
		await requested.promise;
		if (reason === "cancelled") leave();
		older.resolve(page([row("gap")], "older"));
		await result;
		leave();
		const calls: (string | undefined)[] = [];
		const reading = new InfiniteQueryObserver(
			client,
			options(client, async (cursor) => {
				calls.push(cursor);
				if (cursor === "gap") return page([row("gap"), row("first")], "older");
				return page([row("last")]);
			}),
		);
		await reading.fetchNextPage();
		await reading.fetchNextPage();
		expect(calls).toEqual(["gap", "older"]);
		expect(items()?.map((m) => m.id)).toEqual(["new", "replayed", "another", "gap", "first", "last"]);
		expect(items()?.[1]?.version).toBe(2);
		client.clear();
	},
);

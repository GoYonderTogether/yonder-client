import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import type { Message, MessagePage } from "@yonder/protocol";
import { expect, test } from "vitest";
import { keys } from "../query/keys.ts";
import { reconcileRealtime } from "../realtime/events.ts";
import { fetchHistoryPage, readMessagePage, shareMessageHistory } from "./message-history.ts";

function history(count: number, ignoreLimit = false) {
	const rows = Array.from(
		{ length: count },
		(_, i) =>
			({
				id: String(i + 1),
				conversationId: "chat",
				senderId: "bot",
				senderKind: "bot",
				type: "text",
				attachments: [],
				replyToId: null,
				body: "body",
				version: 1,
				streaming: false,
				createdAt: new Date(1000 * i).toISOString(),
				editedAt: null,
			}) satisfies Message,
	);
	const limits: number[] = [];
	const api = createEndpoints(
		new ApiClient({
			baseUrl: "https://chat.test",
			appVersion: "test",
			clientKind: "shell",
			tokens: { getAccessToken: () => null, setAccessToken: () => {} },
			fetch: async (path) => {
				const params = new URL(path).searchParams;
				expect(params.get("markRead")).toBe("false");
				const requested = Number(params.get("limit") ?? 30);
				limits.push(requested);
				const end = params.has("cursor") ? rows.findIndex((row) => row.id === params.get("cursor")) : rows.length;
				const start = Math.max(0, end - (ignoreLimit ? 30 : requested));
				const items = rows.slice(start, end);
				return Response.json({ items, hasMore: start > 0, nextCursor: start ? items[0]?.id : null });
			},
		}),
	);
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const observer = new InfiniteQueryObserver(client, {
		queryKey: keys.messages.latest("chat"),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam, signal }) =>
			fetchHistoryPage(client, "chat", pageParam, signal, () =>
				readMessagePage(api, client, "chat", pageParam, signal),
			),
		getNextPageParam: (page: MessagePage) => page.nextCursor ?? undefined,
		structuralSharing: shareMessageHistory,
		staleTime: Infinity,
	});
	const stop = observer.subscribe(() => {});
	const loaded = () => observer.getCurrentResult().data;
	const idle = async () => {
		if (observer.getCurrentResult().isFetching)
			await new Promise<void>((resolve) => {
				const unsubscribe = observer.subscribe((result) => {
					if (!result.isFetching) {
						unsubscribe();
						resolve();
					}
				});
			});
		expect(observer.getCurrentResult().error).toBeNull();
	};
	return {
		rows,
		limits,
		loaded,
		idle,
		next: () => observer.fetchNextPage(),
		reconnect: async () => {
			limits.length = 0;
			reconcileRealtime(client);
			await idle();
		},
		close() {
			stop();
			client.clear();
		},
	};
}

test.each([1, 2, 3, 4, 6, 36])("reconnect preserves %i pages and their cursors on consecutive refreshes", async (n) => {
	const h = history(30 * n + 12);
	await h.idle();
	for (let j = 1; j < n; j++) await h.next();
	expect(h.limits).toEqual(Array(n).fill(30));
	const before = h.loaded();
	for (let i = 0; i < 2; i++) {
		await h.reconnect();
		expect(h.limits).toHaveLength(Math.ceil(n / 3));
		expect(h.limits.reduce((a, b) => a + b, 0)).toEqual(n * 30);
		expect(h.loaded()).toEqual(before);
	}
	await h.next();
	expect(h.limits.at(-1)).toBe(30);
	expect(h.loaded()?.pages.at(-1)).toEqual({ items: h.rows.slice(0, 12), nextCursor: null, hasMore: false });
	h.close();
});

test.each([true, false])(
	"short tail and changed older rows survive refresh (server ignores limit: %s)",
	async (ignore) => {
		const h = history(72, ignore);
		await h.idle();
		await h.next();
		await h.next();
		h.rows.splice(1, 1);
		const changed = h.rows[4];
		if (!changed) throw new Error("missing test row");
		h.rows.splice(4, 1, { ...changed, body: "updated", version: 2 });
		await h.reconnect();
		expect(h.limits).toEqual(ignore ? [90, 60, 30] : [90]);
		expect(h.loaded()?.pages.map((p) => p.items.length)).toEqual([30, 30, 11]);
		expect(
			h
				.loaded()
				?.pages.toReversed()
				.flatMap((p) => p.items),
		).toEqual(h.rows);
		expect(h.loaded()?.pages.at(-1)?.nextCursor).toBeNull();
		h.close();
	},
);

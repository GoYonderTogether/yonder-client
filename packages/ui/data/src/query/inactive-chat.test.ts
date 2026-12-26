import { onlineManager, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyChatHistoryClear, removeMessage, updateMessage } from "../realtime/message-cache.ts";
import { CACHE_MAX_AGE_MS, createQueryClient } from "./client.ts";
import { keys } from "./keys.ts";

const key = keys.messages.latest("chat");
const idle = 5 * 60_000;
const row = (id: number) => ({
	id: String(id),
	conversationId: "chat",
	createdAt: new Date(1700000000000 + 1000 * id).toISOString(),
	version: 1,
	senderId: "bot",
	senderKind: "bot" as const,
	type: "text" as const,
	body: `body-${id}`,
	attachments: [],
	streaming: false,
	editedAt: null,
	replyToId: null,
});
const pending = { ...row(0), id: "temp_out", pending: true };
const failed = { ...row(1), id: "temp_retry", sendFailed: true };
function setup() {
	const client = createQueryClient();
	const initial = {
		pages: Array.from({ length: 36 }, (_, i) => ({
			items: Array.from({ length: 30 }, (_, j) => row((35 - i) * 30 + j)),
			nextCursor: String((35 - i) * 30),
			hasMore: true,
		})),
		pageParams: [undefined, ...Array.from({ length: 35 }, (_, i) => String(1050 - 30 * i))],
	};
	initial.pages[0]?.items.push(pending, failed);
	client.setQueryData(key, initial);
	const watch = () => new QueryObserver(client, { queryKey: key, enabled: false }).subscribe(() => {});
	const read = () => client.getQueryData<typeof initial>(key);
	return { client, watch, read, initial };
}
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	onlineManager.setOnline(true);
	vi.useRealTimers();
});

test("only the final observer leaving starts the grace period; returning cancels it and the original GC still wins", () => {
	const { client, watch, read, initial } = setup();
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	const one = watch();
	const two = watch();
	one();
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	two();
	vi.advanceTimersByTime(idle - 1);
	const back = watch();
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	back();
	const original = client.getQueryState(key)?.dataUpdatedAt;
	vi.advanceTimersByTime(idle);
	expect(read()?.pages).toEqual(initial.pages.slice(0, 1));
	expect(read()?.pageParams).toEqual([undefined]);
	expect(client.getQueryState(key)).toMatchObject({ isInvalidated: true, dataUpdatedAt: original });
	vi.advanceTimersByTime(CACHE_MAX_AGE_MS - idle);
	expect(read()).toBeUndefined();
	client.clear();
});

test("late events neither restart the timer nor revive removed or recalled content; another inactive burst can shrink again", () => {
	const { client, watch, read } = setup();
	watch()();
	vi.advanceTimersByTime(idle - 1);
	removeMessage(client, "chat", "1075");
	updateMessage(client, { ...row(1076), body: "", version: 2, recalled: { by: "owner", at: row(1080).createdAt } });
	updateMessage(client, row(1080));
	vi.advanceTimersByTime(1);
	expect(read()?.pages).toHaveLength(1);
	const items = read()?.pages[0]?.items;
	expect(items).toEqual(expect.arrayContaining([pending, failed, row(1080)]));
	expect(items?.find((m) => m.id === "1075")).toBeUndefined();
	expect(items?.find((m) => m.id === "1076")?.body).toBe("");
	for (let n = 1081; n < 1121; n++) updateMessage(client, row(n));
	vi.advanceTimersByTime(idle);
	expect(read()?.pages[0]?.items).toHaveLength(32);
	expect(read()?.pages[0]?.nextCursor).toBe("1091");
	applyChatHistoryClear(client, "chat", { messageId: "1120", createdAt: row(1120).createdAt });
	vi.advanceTimersByTime(idle * 2);
	expect(read()?.pages[0]?.items).toEqual([pending, failed]);
	client.clear();
});

test("offline, paused and fetching histories survive until online and idle", () => {
	const { client, watch, read, initial } = setup();
	const query = client.getQueryCache().find({ queryKey: key });
	watch()();
	onlineManager.setOnline(false);
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	query?.setState({ fetchStatus: "paused" });
	onlineManager.setOnline(true);
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	query?.setState({ fetchStatus: "fetching" });
	vi.advanceTimersByTime(idle);
	expect(read()).toBe(initial);
	query?.setState({ fetchStatus: "idle" });
	vi.advanceTimersByTime(idle);
	expect(read()?.pages).toHaveLength(1);
	client.clear();
});

test("clearing a session cancels work, including while waiting for connectivity", () => {
	for (const offline of [false, true]) {
		const { client, watch, initial, read } = setup();
		watch()();
		if (offline) {
			onlineManager.setOnline(false);
			vi.advanceTimersByTime(idle);
		}
		client.clear();
		expect(vi.getTimerCount()).toBe(0);
		client.setQueryData(key, initial);
		onlineManager.setOnline(true);
		vi.advanceTimersByTime(idle * 2);
		expect(read()).toBe(initial);
		client.clear();
	}
});

test.each([true, false])(
	"browser offline with initial manager online=%s resumes without re-entering notification",
	(online) => {
		const { client, watch, read, initial } = setup();
		const network = { onLine: false };
		vi.stubGlobal("window", Object.assign(new EventTarget(), { navigator: network }));
		try {
			onlineManager.setOnline(online);
			watch()();
			vi.advanceTimersByTime(idle);
			onlineManager.setOnline(true);
			expect(read()).toBe(initial);
			window.dispatchEvent(new Event("online"));
			expect(read()).toBe(initial);
			network.onLine = true;
			window.dispatchEvent(new Event("online"));
			expect(read()?.pages).toHaveLength(1);
		} finally {
			client.clear();
			vi.unstubAllGlobals();
		}
	},
);

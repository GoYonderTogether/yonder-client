// @vitest-environment jsdom
import { type InfiniteData, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Message, MessagePage } from "@yonder/protocol";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { reconcileRealtime } from "../realtime/events.ts";
import { updateMessage } from "../realtime/message-cache.ts";
import { outboxCacheKey } from "../storage/chat-cache.ts";
import { mergeOutbox, useMessages } from "./chat.ts";
import { outgoingMessage } from "./chat-outbox.ts";
import { useDeleteMessage } from "./message-actions.ts";

const mock = vi.hoisted(() => ({
	api: { messages: vi.fn(), deleteMessage: vi.fn(async () => ({ ok: true })) },
	flushQueryCache: vi.fn(),
	remove: vi.fn(async (_key: string) => {}),
	list: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({ useApi: () => mock.api, useData: () => mock }));
vi.mock("./account.ts", () => ({ usePerson: () => ({ id: "me" }) }));
vi.mock("../storage/chat-cache.ts", async (original) => ({
	...(await original<typeof import("../storage/chat-cache.ts")>()),
	removeChatCache: mock.remove,
	listChatCache: mock.list,
}));
afterEach(() => vi.clearAllMocks());

const request = { type: "text", body: "mine", clientNonce: "shared" } as const;
const pending = outgoingMessage("chat", "me", request);
const record = { message: pending, request, files: [] };
const receipt = { ...pending, pending: false, id: "confirmed", version: 1 };
const peer = { ...receipt, id: "peer-row", senderId: "peer", body: "theirs" };
const bot = { ...receipt, id: "bot-row", senderKind: "bot" as const };
const key = keys.messages.latest("chat");
const page = (items: Message[], nextCursor: string | null = null) => ({ items, nextCursor, hasMore: !!nextCursor });

function setup(items: Message[]) {
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "me" } });
	client.setQueryData(key, { pages: [page(items)], pageParams: [undefined] });
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const rows = () => client.getQueryData<InfiniteData<MessagePage>>(key)?.pages.flatMap((p) => p.items);
	return { client, wrapper, rows };
}

test("only the matching sender, kind and conversation confirm a pending row", () => {
	const other = { ...receipt, id: "elsewhere", conversationId: "other" };
	expect(mergeOutbox([peer, bot, other], [record])).toEqual([peer, bot, other, pending]);
	expect(mergeOutbox([peer, receipt], [record])).toEqual([peer, receipt]);
});

test("realtime keeps two senders and a bot separate and confirms the local row once", () => {
	const { client, rows } = setup([pending]);
	updateMessage(client, peer);
	updateMessage(client, bot);
	expect(rows()).toEqual([pending, peer, bot]);
	updateMessage(client, receipt);
	updateMessage(client, receipt);
	expect(rows()).toEqual([receipt, peer, bot]);
	client.clear();
});

test("history retains the local send through pagination and removes it only on our own receipt", async () => {
	const { client, rows, wrapper } = setup([pending]);
	mock.list.mockResolvedValue([record]);
	mock.api.messages.mockResolvedValueOnce(page([peer], "older")).mockResolvedValueOnce(page([bot]));
	const hook = renderHook(() => useMessages("chat", true), { wrapper });
	await waitFor(() => expect(hook.result.current.isFetching).toBe(false));
	expect(mock.remove).not.toHaveBeenCalled();
	expect(rows()).toEqual([peer, pending]);
	await act(async () => {
		await hook.result.current.fetchNextPage();
	});
	expect(rows()).toEqual([peer, pending, bot]);
	mock.api.messages.mockResolvedValueOnce(page([peer, receipt], "older")).mockResolvedValueOnce(page([bot]));
	await act(async () => {
		await hook.result.current.refetch();
	});
	expect(mock.remove).toHaveBeenCalledExactlyOnceWith(outboxCacheKey("me", "chat", "shared"));
	expect(rows()).toEqual([peer, receipt, bot]);
	hook.unmount();
	client.clear();
});

test.each([peer, bot, receipt])("deleting $id only clears the owner's send when appropriate", async (item) => {
	const { client, wrapper } = setup([item]);
	const hook = renderHook(() => useDeleteMessage("chat"), { wrapper });
	await act(async () => {
		await hook.result.current.mutateAsync(item.id);
	});
	expect(mock.remove).toHaveBeenCalledTimes(item === receipt ? 1 : 0);
	hook.unmount();
	client.clear();
});

test("a receipt on page two replaces the temporary id on load and reconnect", async () => {
	const { client, rows, wrapper } = setup([pending]);
	mock.list.mockResolvedValue([record]);
	mock.api.messages.mockImplementation(async (_chat, cursor) =>
		cursor ? page([bot, receipt]) : page([peer], "older"),
	);
	const hook = renderHook(() => useMessages("chat", true), { wrapper });
	await waitFor(() => expect(hook.result.current.isFetching).toBe(false));
	await act(async () => {
		await hook.result.current.fetchNextPage();
	});
	expect(
		rows()
			?.map((item) => item.id)
			.sort(),
	).toEqual(["bot-row", "confirmed", "peer-row"]);
	expect(mock.remove).toHaveBeenCalledExactlyOnceWith(outboxCacheKey("me", "chat", "shared"));
	act(() => reconcileRealtime(client));
	await waitFor(() => expect(client.isFetching({ queryKey: key })).toBe(0));
	expect(
		rows()
			?.map((item) => item.id)
			.sort(),
	).toEqual(["bot-row", "confirmed", "peer-row"]);
	expect(mock.api.messages).toHaveBeenCalledTimes(4);
	hook.unmount();
	client.clear();
});

test("a pre-clear event only settles its own local row", () => {
	const { client, rows } = setup([pending]);
	client.setQueryData(key, {
		pages: [{ ...page([pending]), historyClearedThrough: { createdAt: "2039-01-01T00:00:00.000Z", messageId: "cut" } }],
		pageParams: [undefined],
	});
	updateMessage(client, peer);
	updateMessage(client, bot);
	expect(rows()).toEqual([pending]);
	updateMessage(client, receipt);
	expect(rows()).toEqual([]);
	client.clear();
});

test("a late response after a switch cannot remove the other account's pending data", async () => {
	const { client, rows, wrapper } = setup([pending]);
	let respond!: (value: MessagePage) => void;
	mock.api.messages.mockImplementationOnce(
		() =>
			new Promise<MessagePage>((resolve) => {
				respond = resolve;
			}),
	);
	mock.list.mockResolvedValue([]);
	const hook = renderHook(() => useMessages("chat", true), { wrapper });
	await waitFor(() => expect(mock.api.messages).toHaveBeenCalledTimes(1));
	hook.unmount();
	client.clear();
	client.setQueryData(keys.me(), { member: { id: "peer" } });
	const other = { ...pending, senderId: "peer" };
	client.setQueryData(key, { pages: [page([other])], pageParams: [undefined] });
	await act(async () => {
		respond(page([receipt]));
	});
	expect(mock.remove).not.toHaveBeenCalled();
	expect(rows()).toEqual([other]);
	client.clear();
});

test("an open streaming reply gains its late summary without reloading earlier pages or marking read", async () => {
	const streaming = { ...bot, streaming: true, version: 2 };
	const final = { ...streaming, streaming: false, body: "full reply", version: 3 };
	const { client, wrapper, rows } = setup([streaming]);
	client.setQueryData(key, { pages: [page([streaming], "older"), page([peer])], pageParams: [undefined, "older"] });
	mock.list.mockResolvedValue([]);
	mock.api.messages.mockResolvedValueOnce(page([{ ...final, briefSummary: "short" }]));
	const hook = renderHook(({ summary }: { summary: string }) => useMessages("chat", false, undefined, summary), {
		wrapper,
		initialProps: { summary: "" },
	});
	expect(mock.api.messages).not.toHaveBeenCalled();
	act(() => updateMessage(client, final));
	await waitFor(() => expect(hook.result.current.data?.pages[0]?.items[0]?.streaming).toBe(false));
	hook.rerender({ summary: "short" });
	await waitFor(() => expect(rows()?.[0]?.briefSummary).toBe("short"));
	expect(rows()).toEqual([{ ...final, briefSummary: "short" }, peer]);
	expect(mock.api.messages).toHaveBeenCalledExactlyOnceWith("chat", undefined, { markRead: false });
	hook.unmount();
	client.clear();
});

test("an identical reply body and timestamp cannot attach another message's brief", async () => {
	const final = { ...bot, streaming: false, version: 3 };
	const { client, wrapper, rows } = setup([final]);
	mock.list.mockResolvedValue([]);
	mock.api.messages.mockResolvedValueOnce(
		page([
			{ ...final, id: "different", briefSummary: "short" },
			{ ...final, version: 2, briefSummary: "short" },
		]),
	);
	const hook = renderHook(() => useMessages("chat", false, undefined, "short"), { wrapper });
	await act(async () => {
		await mock.api.messages.mock.results[0]?.value;
	});
	expect(mock.api.messages).toHaveBeenCalledTimes(1);
	expect(rows()).toEqual([final]);
	hook.unmount();
	client.clear();
});

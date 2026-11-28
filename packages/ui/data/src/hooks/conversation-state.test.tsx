// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { useConversationListActions, useMarkConversationRead } from "./conversation-state.ts";

const api = vi.hoisted(() => ({
	markConversationRead: vi.fn(),
	markConversationUnread: vi.fn(),
	messages: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

test("pane and focus changes preserve a pending and acknowledged read; a failed request can retry", async () => {
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "owner" } });
	const refresh = vi.spyOn(client, "invalidateQueries");
	let acknowledge = () => {};
	let fail = () => {};
	api.markConversationRead
		.mockReturnValueOnce(new Promise((resolve) => (acknowledge = () => resolve({ ok: true }))))
		.mockReturnValueOnce(new Promise((_resolve, reject) => (fail = () => reject(new Error("offline")))));
	api.markConversationRead.mockResolvedValue({ ok: true });
	const { result, rerender } = renderHook<() => void, { messageId: string | undefined; auto?: boolean }>(
		({ messageId, auto = true }) => useMarkConversationRead("owner", "conversation", messageId, () => auto),
		{
			initialProps: { messageId: "card" },
			wrapper: ({ children }: { children: ReactNode }) => (
				<QueryClientProvider client={client}>{children}</QueryClientProvider>
			),
		},
	);
	rerender({ messageId: undefined });
	rerender({ messageId: "card" });
	expect(api.markConversationRead).toHaveBeenCalledExactlyOnceWith("conversation", "card");
	rerender({ messageId: undefined });
	await act(async () => acknowledge());
	expect(refresh).toHaveBeenCalledExactlyOnceWith({ queryKey: keys.conversations.list() });
	rerender({ messageId: "card" });
	expect(api.markConversationRead).toHaveBeenCalledTimes(1);

	rerender({ messageId: "later", auto: false });
	expect(api.markConversationRead).toHaveBeenCalledTimes(1);
	act(() => result.current());
	rerender({ messageId: "later" });
	expect(api.markConversationRead).toHaveBeenCalledTimes(2);
	await act(async () => fail());
	await act(async () => rerender({ messageId: "later" }));
	expect(api.markConversationRead.mock.calls).toEqual([
		["conversation", "card"],
		["conversation", "later"],
		["conversation", "later"],
	]);
});

test("the row's mark-read reads up to the newest readable message without opening the chat; mark-unread calls the server", async () => {
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "owner" } });
	const message = (id: string, createdAt: string, senderId: string) => ({
		id,
		conversationId: "c1",
		senderId,
		senderKind: "person",
		type: "text",
		body: id,
		attachments: [],
		replyToId: null,
		createdAt,
		editedAt: null,
		streaming: false,
		version: 1,
	});
	api.messages.mockResolvedValue({
		items: [
			message("old", "2026-11-29T01:00:00.000Z", "friend"),
			message("new", "2026-11-29T01:00:05.000Z", "friend"),
			message("mine", "2026-11-29T01:00:09.000Z", "owner"),
		],
		nextCursor: null,
		hasMore: false,
	});
	api.markConversationRead.mockResolvedValue({ ok: true });
	api.markConversationUnread.mockResolvedValue({ ok: true });
	const { result } = renderHook(() => useConversationListActions(), {
		wrapper: ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={client}>{children}</QueryClientProvider>
		),
	});
	await act(async () => result.current.markRead.mutateAsync("c1"));
	expect(api.messages).toHaveBeenCalledWith("c1", undefined, { markRead: false });
	expect(api.markConversationRead).toHaveBeenLastCalledWith("c1", "new");
	await act(async () => result.current.markUnread.mutateAsync("c1"));
	expect(api.markConversationUnread).toHaveBeenCalledWith("c1");
});

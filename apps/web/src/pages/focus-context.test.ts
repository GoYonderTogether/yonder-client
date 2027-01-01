// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import type { Conversation, ItemDetail } from "@yonder/protocol";
import type { CachedMessage } from "@yonder/ui-data";
import { expect, test, vi } from "vitest";
import { useFocusedChat } from "./focus-context.ts";

type History = Parameters<typeof useFocusedChat>[2];
const main = { id: "main", kind: "direct", members: [{ memberId: "bot", kind: "bot" }] } as Conversation;
const row = (id: string, extra: Partial<CachedMessage> = {}) =>
	({
		id,
		createdAt: id,
		conversationId: "main",
		senderKind: "person",
		type: "text",
		body: id,
		attachments: [],
		...extra,
	}) as CachedMessage;
const focus = {
	id: "item",
	item: { id: "item", botMemberId: "bot", relatedMessages: [row("02")] } as ItemDetail,
	failed: false,
	retry: vi.fn(),
};
function history(fetchNextPage: ReturnType<typeof vi.fn>, ...pages: CachedMessage[][]) {
	return {
		data: { pages: pages.map((items) => ({ items })) },
		hasNextPage: true,
		isFetching: false,
		isError: false,
		isPlaceholderData: false,
		fetchNextPage,
	} as unknown as History;
}

test("fills only the gap to the first source, in visible chat order, and leaves the reply target unchanged", () => {
	const fetch = vi.fn();
	const recent = [
		row("09"),
		row("08"),
		row("07", { type: "task_notice" }),
		row("06", { type: "system" }),
		row("05", { body: null }),
		row("04", { conversationId: "somewhere-else" }),
	];
	const { result, rerender } = renderHook((h: History) => useFocusedChat(focus, main, h), {
		initialProps: history(fetch, recent),
	});
	expect(fetch).toHaveBeenCalledExactlyOnceWith({ cancelRefetch: false });
	const additional = [
		row("01"),
		row("02"),
		row("03", { replyToId: "02" }),
		row("08"),
		row("00", { recalled: { at: "01", by: "owner" } }),
	];
	rerender(history(fetch, recent, additional));
	expect(result.current?.context?.messages.map((m) => m.id)).toEqual(["01", "02", "03", "08", "09"]);
	expect(result.current?.messages.map((m) => m.id)).toEqual(["02"]);
	expect(result.current?.anchor?.id).toBe("02");
	expect(fetch).toHaveBeenCalledTimes(1);
	rerender(history(fetch, [...recent, row("10", { replyToId: "02" })], additional));
	expect(result.current?.anchor?.id).toBe("10");
});

test("very old history is bounded, manual paging continues, and loading or errors never drain more pages", () => {
	const fetch = vi.fn();
	const { result, rerender } = renderHook((h: History) => useFocusedChat(focus, main, h), {
		initialProps: history(fetch, [row("06")]),
	});
	const next = history(fetch, [row("06")], [row("05")]);
	rerender({ ...next, isFetching: true });
	expect(result.current?.context?.loadEarlier).toBeUndefined();
	rerender({ ...next, isError: true });
	expect(fetch).toHaveBeenCalledTimes(1);
	rerender(next);
	rerender(history(fetch, [row("06")], [row("05")], [row("04")]));
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(result.current?.context?.hasEarlier).toBe(true);
	result.current?.context?.loadEarlier?.();
	expect(fetch).toHaveBeenCalledTimes(3);
	rerender({ ...next, hasNextPage: false });
	expect(result.current?.context?.loadEarlier).toBeUndefined();
});

test("no focus or a different Bot never exposes or requests conversation context", () => {
	const fetch = vi.fn();
	const h = history(fetch, [row("08")]);
	const { result } = renderHook(() => useFocusedChat(focus, { ...main, members: [] }, h));
	expect(result.current?.messages).toEqual([]);
	expect(result.current?.context).toBeUndefined();
	expect(result.current?.anchor).toBeUndefined();
	expect(renderHook(() => useFocusedChat(undefined, main, h)).result.current).toBeUndefined();
	expect(fetch).not.toHaveBeenCalled();
});

test("only explicit legacy task notices explain a result, never a reply, and a later recall wins", () => {
	const notice = row("03", {
		type: "task_notice",
		body: null,
		taskNotice: { id: focus.id, title: "Report", status: "completed" },
	});
	const task = { ...focus.item, source: "subtask" as const, relatedMessages: [notice] };
	const { result, rerender } = renderHook(
		({ item, messages }: { item: ItemDetail; messages: CachedMessage[] }) =>
			useFocusedChat({ ...focus, item }, main, history(vi.fn(), messages)),
		{ initialProps: { item: task, messages: [notice] } },
	);
	expect(result.current?.legacyNotice).toBe(true);
	expect(result.current?.anchor).toBeUndefined();
	expect(result.current?.messages).toEqual([]);
	const recalled = { ...notice, recalled: { at: "05", by: "owner" as const } };
	rerender({ item: task, messages: [recalled] });
	expect(result.current?.legacyNotice).toBe(false);
	for (const relatedMessages of [
		[recalled],
		[notice, row("04", { body: null })],
		[row("05", { type: "system" })],
		[row("06", { type: "task_notice", taskNotice: { id: "other", title: "Report", status: "completed" } })],
	]) {
		rerender({ item: { ...task, relatedMessages }, messages: [] });
		expect(result.current?.legacyNotice).toBe(false);
		expect(result.current?.anchor).toBeUndefined();
	}
});

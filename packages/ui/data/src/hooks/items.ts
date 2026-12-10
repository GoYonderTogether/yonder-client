import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { findPendingBotReply } from "@yonder/chat-model";
import type {
	ItemDetail,
	ItemSummary,
	MeResponse,
	MessagePage,
	SendMessageRequest,
	UpdateItemRequest,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import { usePerson } from "./account.ts";
import { useMessages } from "./chat.ts";

/**
 * The items list (16-3 第八节): one merged, newest-first page over subtasks, schedule firings and
 * meeting processing. `botId` narrows it to one Bot's items; the page shows all of them.
 */
export function useItems(botId?: string | null, archived = false, enabled = true) {
	const api = useApi();
	return useInfiniteQuery({
		enabled,
		queryKey: archived ? keys.items.archived() : keys.items.list(botId ?? null),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			api.items(pageParam, { ...(botId ? { botId } : {}), ...(archived ? { archived } : {}) }),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		staleTime: 15_000,
		refetchOnWindowFocus: true,
		refetchInterval: (query) =>
			query.state.data?.pages.some((page) =>
				page.items.some(
					(item) => (item.source === "conversation" || item.source === "meeting") && item.state === "running",
				),
			)
				? 3000
				: false,
	});
}

export function useUnreadItems() {
	const api = useApi();
	return useQuery({
		queryKey: keys.items.unread(),
		queryFn: ({ signal }) => api.unreadItems(signal),
		select: (result) => new Map(result.items.map(({ itemId, unreadCount }) => [itemId, unreadCount])),
	});
}

/** The archived task sessions, newest first. Nothing is requested until `enabled`, so a folded section costs no call. */
export function useArchivedItems(enabled: boolean) {
	const api = useApi();
	return useInfiniteQuery({
		queryKey: keys.items.archived(),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => api.items(pageParam, { archived: "only" }),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		enabled,
		staleTime: 15_000,
	});
}

type ItemListChange = { id: string; upcoming: boolean } & ({ patch: UpdateItemRequest } | { remove: true });

export function useItemListAction() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (change: ItemListChange) => {
			const { id, upcoming } = change;
			if ("remove" in change) return upcoming ? api.deleteUpcomingItem(id) : api.deleteItem(id);
			return upcoming ? api.updateUpcomingItem(id, change.patch) : api.updateItem(id, change.patch);
		},
		onMutate: () => client.getQueryData<MeResponse>(keys.me())?.member.id,
		onSuccess: async (_, { id, upcoming }, personId) => {
			if (client.getQueryData<MeResponse>(keys.me())?.member.id !== personId) return;
			await Promise.all([
				client.invalidateQueries({ queryKey: keys.items.lists() }),
				upcoming
					? client.invalidateQueries({ queryKey: keys.schedules.all() })
					: Promise.all([
							client.invalidateQueries({ queryKey: keys.items.detail(id) }),
							client.invalidateQueries({ queryKey: keys.items.session(id) }),
						]),
			]);
		},
	});
}

export function useActiveBotSubtasks(botId: string | undefined) {
	const api = useApi();
	return useQuery({
		queryKey: keys.items.activeSubtasks(botId ?? ""),
		queryFn: ({ signal }) => api.activeBotSubtasks(botId ?? "", signal),
		enabled: Boolean(botId),
		staleTime: 0,
		refetchOnWindowFocus: true,
	});
}

/** One item's detail: what was asked, what it produced, and the steps the source recorded. */
export function useItem(id: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.items.detail(id ?? ""),
		queryFn: () => api.item(id ?? ""),
		enabled: Boolean(id),
		staleTime: 10_000,
		refetchInterval: (query) => (query.state.data?.state === "running" ? 3000 : false),
	});
}

export function useItemSession(id: string | null, enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.items.session(id ?? ""),
		queryFn: () => api.openItemSession(id ?? ""),
		enabled: enabled && Boolean(id),
		staleTime: 60_000,
	});
}

/** Watch each item's own chat without opening sessions or fetching idle histories from the list. */
export function useItemPendingReply(item: ItemSummary) {
	const person = usePerson();
	const { data: session } = useItemSession(item.id, false);
	const conversationId = session?.conversation.id ?? (item.source === "conversation" ? item.id : null);
	const pendingReply = (history: InfiniteData<MessagePage> | undefined) =>
		person &&
		findPendingBotReply(
			history?.pages.flatMap((page) => page.items),
			item.botMemberId,
			person.id,
		);
	// Keep pending histories active so realtime reconnect can reconcile them after leaving the detail.
	const { data } = useMessages(conversationId, false, (history) => Boolean(pendingReply(history)));
	return pendingReply(data);
}

export function useRenameItemSession(personId: string | undefined) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ id, title }: { id: string; title: string }) => api.renameItemSession(id, title),
		onSuccess: (session, { id }) => {
			if (client.getQueryData<MeResponse>(keys.me())?.member.id !== personId) return;
			client.setQueryData(keys.items.session(id), session);
			const title = session.conversation.title;
			if (title) client.setQueryData<ItemDetail>(keys.items.detail(id), (item) => item && { ...item, title });
			void client.invalidateQueries({ queryKey: keys.items.detail(id) });
			void client.invalidateQueries({ queryKey: keys.items.lists() });
			void client.invalidateQueries({ queryKey: keys.meetings.detail(id) });
		},
	});
}

export function useCreateItem(personId: string | undefined) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (input: SendMessageRequest) => api.createItem(input),
		onSuccess: ({ item, conversation }) => {
			if (client.getQueryData<MeResponse>(keys.me())?.member.id !== personId) return;
			client.setQueryData(keys.items.session(item.id), { conversation });
			void client.invalidateQueries({ queryKey: keys.items.lists() });
		},
	});
}

/** The same subtask lifecycle as `task_manage`. The list and the detail are both refetched. */
export function useItemActions() {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.items.all() });
	return {
		cancel: useMutation({ mutationFn: (id: string) => api.cancelItem(id), onSuccess: refresh }),
		subtask: useMutation({
			mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" }) =>
				action === "pause" ? api.pauseItem(id) : api.resumeItem(id),
			onSuccess: refresh,
		}),
	};
}

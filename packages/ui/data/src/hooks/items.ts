import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateItemRequest, ItemDetail, MeResponse } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/**
 * The items list (16-3 第八节): one merged, newest-first page over subtasks, schedule firings and
 * meeting processing. `botId` narrows it to one Bot's items; the page shows all of them.
 */
export function useItems(botId?: string | null, enabled = true) {
	const api = useApi();
	return useInfiniteQuery({
		enabled,
		queryKey: keys.items.list(botId ?? null),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => api.items(pageParam, botId ? { botId } : {}),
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

// The envelope describes the item. Old links always identify an original execution,
// including when the first execution doubles as the stable item ID.
export function executionDetail(detail: ItemDetail, id: string): ItemDetail {
	if (!detail.executions) return detail;
	const executions = detail.executions.filter(
		(row) => row.botMemberId === detail.botMemberId && row.source === detail.source && !row.archived,
	);
	const selected = executions.find((row) => row.id === id);
	if (!selected) throw new Error("Execution missing from item");
	return {
		...selected,
		groupId: detail.id,
		executionId: id,
		executionIds: executions.map((row) => row.id),
		executions,
	};
}

/** One item's detail: what was asked, what it produced, and the steps the source recorded. */
export function useItem(id: string | null, overview = false) {
	const api = useApi();
	return useQuery({
		queryKey: keys.items.detail(id ?? ""),
		queryFn: () => api.item(id ?? ""),
		select: (item) => (overview && item.id === id ? item : executionDetail(item, id ?? "")),
		enabled: Boolean(id),
		staleTime: 10_000,
		refetchInterval: (query) =>
			query.state.data?.state === "running" || query.state.data?.executions?.some((row) => row.state === "running")
				? 3000
				: false,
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

export function useRenameItemSession(personId: string | undefined) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ id, title }: { id: string; title: string }) => api.renameItemSession(id, title),
		onSuccess: (session, { id }) => {
			if (client.getQueryData<MeResponse>(keys.me())?.member.id !== personId) return;
			client.setQueryData(keys.items.session(id), session);
			const title = session.conversation.title;
			if (title)
				client.setQueryData<ItemDetail>(keys.items.detail(id), (item) => {
					if (!item) return item;
					const renamed = { ...item, title };
					delete renamed.briefTitle;
					return renamed;
				});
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
		mutationFn: (input: CreateItemRequest) => api.createItem(input),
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
		split: useMutation({
			mutationFn: ({ id, executionId }: { id: string; executionId: string }) => api.splitItem(id, executionId),
			onSuccess: () => Promise.all([refresh(), client.invalidateQueries({ queryKey: keys.botStatus.all() })]),
		}),
		cancel: useMutation({ mutationFn: (id: string) => api.cancelItem(id), onSuccess: refresh }),
		subtask: useMutation({
			mutationFn: ({ id, action }: { id: string; action: "pause" | "resume" }) =>
				action === "pause" ? api.pauseItem(id) : api.resumeItem(id),
			onSuccess: refresh,
		}),
	};
}

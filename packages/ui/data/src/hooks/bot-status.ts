import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { keys } from "../query/keys.ts";
import { useApi, useData } from "../query/provider.tsx";

const statusEvents = new Set([
	"agent-card.updated",
	"message.created",
	"message.updated",
	"run.updated",
	"subtask.updated",
	"schedule.changed",
	"memory.changed",
	"goals.changed",
	"connectors.changed",
	"connector_request.updated",
	"conversation.state_changed",
	"visits.changed",
]);

export function useBotStatus(botId: string, conversationId: string | undefined, since: string, enabled: boolean) {
	const api = useApi();
	const { realtime } = useData();
	const query = useQuery({
		queryKey: keys.botStatus.view(botId, conversationId ?? null, since),
		queryFn: () => api.botStatus(botId, conversationId, since),
		enabled,
		staleTime: 15_000,
		refetchOnWindowFocus: true,
		refetchInterval: 30_000,
	});
	const refetch = query.refetch;
	useEffect(() => {
		if (!enabled) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const unsubscribe = realtime.subscribeEvents((event) => {
			// Item changes already invalidate both the live view and affected older pages.
			if (event.type === "conversation.state_changed" && event.itemId) return;
			if (!statusEvents.has(event.type) || timer !== undefined) return;
			timer = setTimeout(() => {
				timer = undefined;
				void refetch();
			}, 750);
		});
		return () => {
			clearTimeout(timer);
			unsubscribe();
		};
	}, [enabled, realtime, refetch]);
	// Refresh the live window independently. Revisiting a long feed must not poll its entire history.
	const cursor = query.data?.nextBefore;
	const history = useInfiniteQuery({
		queryKey: [...keys.botStatus.view(botId, conversationId ?? null, since), "history", cursor],
		// Fetch history only on demand. Once loaded, allow explicit invalidations.
		enabled: (snapshot: { state: { data: unknown } }) => enabled && !!cursor && !!snapshot.state.data,
		staleTime: Infinity,
		initialPageParam: cursor,
		queryFn: ({ pageParam }) => api.botStatus(botId, conversationId, since, pageParam ?? undefined),
		getNextPageParam: (page, _pages, before) =>
			page.nextBefore && before && page.nextBefore < before ? page.nextBefore : undefined,
	});
	return {
		...query,
		older: history.data?.pages ?? [],
		loadOlder: enabled && cursor && (!history.data || history.hasNextPage) ? history.fetchNextPage : undefined,
		loadingOlder: history.isFetching,
		olderError: history.isError,
	};
}

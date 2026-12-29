import {
	type InfiniteData,
	type QueryClient,
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import type {
	CreatePersonalRecordRequest,
	PersonalRecordPage,
	PersonalRecordQuery,
	RecordTagChange,
	UpdatePersonalRecordRequest,
} from "@yonder/protocol";
import { useMemo } from "react";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import { usePerson } from "./account.ts";

export function useRecords(options: Omit<PersonalRecordQuery, "cursor">, enabled = true) {
	const api = useApi();
	const owner = usePerson()?.id ?? "";
	const page = useInfiniteQuery({
		queryKey: keys.memory.recordList(owner, options),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam, signal }) => api.records(pageParam ? { ...options, cursor: pageParam } : options, signal),
		getNextPageParam: (p) => p.nextCursor ?? undefined,
		enabled: enabled && !!owner,
		staleTime: 15_000,
		refetchInterval: options.view === "home" ? 60_000 : false,
	});
	const records = useMemo(() => page.data?.pages.flatMap((p) => p.items) ?? [], [page.data]);
	return { ...page, records };
}

export function useRecord(id?: string | null) {
	const api = useApi();
	const owner = usePerson()?.id ?? "";
	return useQuery({
		queryKey: keys.memory.record(owner, id ?? ""),
		queryFn: ({ signal }) => api.record(id ?? "", signal),
		enabled: !!id && !!owner,
		retry: false,
	});
}

// Removing a mounted query makes its observer build it again on the next render.
// Keep its last frame until navigation closes it, then discard the cached detail.
function forgetDeletedRecord(client: QueryClient, owner: string, id: string) {
	const cache = client.getQueryCache();
	const query = cache.find({ queryKey: keys.memory.record(owner, id), exact: true });
	if (!query) return;
	if (!query.getObserversCount()) return cache.remove(query);
	const unsubscribe = cache.subscribe((event) => {
		if (event.query !== query) return;
		if (event.type === "removed") unsubscribe();
		if (event.type === "observerRemoved" && !query.getObserversCount()) {
			unsubscribe();
			cache.remove(query);
		}
	});
}

export function useRecordActions() {
	const client = useQueryClient();
	const api = useApi();
	const owner = usePerson()?.id ?? "";
	const refresh = () => client.invalidateQueries({ queryKey: keys.memory.records(owner) });
	const create = useMutation({
		mutationKey: keys.memory.records(owner),
		mutationFn: (body: CreatePersonalRecordRequest) => api.createRecord(body),
		onSuccess: refresh,
	});
	const change = useMutation({
		mutationKey: keys.memory.records(owner),
		mutationFn: ({ id, ...body }: UpdatePersonalRecordRequest & { id: string }) => api.updateRecord(id, body),
		onSuccess: refresh,
	});
	const remove = useMutation({
		mutationKey: keys.memory.records(owner),
		mutationFn: (id: string) => api.deleteRecord(id),
		onSuccess: async (_result, id) => {
			const lists = { queryKey: keys.memory.recordList(owner, {}) };
			const detail = { queryKey: keys.memory.record(owner, id), exact: true };
			await Promise.all([client.cancelQueries(lists), client.cancelQueries(detail)]);
			client.setQueriesData<InfiniteData<PersonalRecordPage>>(
				lists,
				(data) =>
					data && {
						...data,
						pages: data.pages.map((page) => ({ ...page, items: page.items.filter((item) => item.id !== id) })),
					},
			);
			forgetDeletedRecord(client, owner, id);
			void client.invalidateQueries(lists);
			void client.invalidateQueries({ queryKey: [...keys.memory.records(owner), "tags"] });
		},
	});
	return { change, create, remove };
}

export function useRecordTags() {
	const api = useApi();
	const client = useQueryClient();
	const owner = usePerson()?.id ?? "";
	const queryKey = [...keys.memory.records(owner), "tags"];
	const query = useQuery({
		queryKey,
		queryFn: ({ signal }) => api.recordTags(signal),
		enabled: !!owner,
		staleTime: 15000,
		refetchInterval: 60000,
		retry: false,
	});
	const changeTag = useMutation({
		mutationFn: (body: RecordTagChange) => api.changeRecordTag(body),
		onSuccess: () => client.invalidateQueries({ queryKey }),
	});
	return { ...query, tags: query.data?.items ?? [], changeTag };
}

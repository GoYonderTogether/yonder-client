import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreatePersonalRecordRequest, PersonalRecordQuery, UpdatePersonalRecordRequest } from "@yonder/protocol";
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
		onSuccess: refresh,
	});
	return { change, create, remove };
}

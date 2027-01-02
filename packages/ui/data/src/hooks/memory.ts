import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AnswerMemoryQuestionRequest, EntityContactKind, MeResponse, PersonLinkDecision } from "@yonder/protocol";
import { useEffect } from "react";
import { keys } from "../query/keys.ts";
import { invalidateMemoryFiles } from "../query/memory-files.ts";
import { useApi, useData } from "../query/provider.tsx";
import { deviceTimeZone, timelineBlockEntries, timelineSnapshot } from "../query/timeline-snapshot.ts";
import { chatCacheGeneration } from "../storage/chat-cache.ts";
import { discardMedia } from "../storage/media-cache.ts";

export { deviceTimeZone } from "../query/timeline-snapshot.ts";

/** The memory timeline, newest day first; `fetchNextPage` loads older days. */
export function useMemoryDays({ spans = false } = {}) {
	const api = useApi();
	const client = useQueryClient();
	const timeZone = deviceTimeZone();
	useEffect(() => {
		const queryKey = keys.memory.days(spans);
		const cached = timelineSnapshot(client.getQueryData(queryKey));
		if (cached?.pages.some((page) => page.cacheTimeZone !== (timeZone ?? null)))
			void client.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false });
	}, [client, spans, timeZone]);
	return useInfiniteQuery({
		queryKey: keys.memory.days(spans),
		initialPageParam: undefined as string | undefined,
		placeholderData: () => {
			if (!spans) return;
			const flat = timelineSnapshot(client.getQueryData(keys.memory.days()));
			if (flat?.pages.every((page) => page.cacheTimeZone === (timeZone ?? null))) return flat;
		},
		queryFn: async ({ pageParam }) => ({
			...(await (spans ? api.memoryDays(pageParam, timeZone, { spans }) : api.memoryDays(pageParam, timeZone))),
			cacheTimeZone: timeZone ?? null,
		}),
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		staleTime: Infinity,
	});
}

export function useMemoryActions() {
	const { api, flushQueryCache } = useData();
	const client = useQueryClient();
	return {
		remove: useMutation({
			mutationKey: keys.memory.all(),
			mutationFn: (id: string) => api.deleteMemory(id),
			onMutate: chatCacheGeneration,
			onSuccess: (_response, id, generation) => {
				if (generation !== chatCacheGeneration()) return;
				const queryKey = keys.memory.days();
				const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
				const entry = client
					.getQueriesData({ queryKey })
					.flatMap(([, data]) => timelineSnapshot(data)?.pages ?? [])
					.flatMap((page) => page.items.flatMap((day) => day.blocks.flatMap(timelineBlockEntries)))
					.find((entry) => entry.id === id);
				if (owner && entry) {
					const attachments = [...entry.media, ...entry.materials].flatMap(({ attachment }) =>
						attachment ? [{ attachmentId: attachment.id }] : [],
					);
					discardMedia(owner, attachments);
				}
				return client.invalidateQueries({ queryKey });
			},
		}),
		/** Answering an entry's question rewrites that card, so the days list is read again. */
		answer: useMutation({
			mutationKey: keys.memory.all(),
			mutationFn: ({ id, answer }: { id: string; answer: AnswerMemoryQuestionRequest }) =>
				api.answerMemoryQuestion(id, answer),
			onMutate: chatCacheGeneration,
			onSuccess: async (entry, _input, generation) => {
				if (generation !== chatCacheGeneration()) return;
				const refresh = [client.invalidateQueries({ queryKey: keys.memory.days() })];
				if (entry.question?.entityId)
					refresh.push(client.invalidateQueries({ queryKey: keys.memory.entity(entry.question.entityId) }));
				await Promise.all(refresh);
				if (generation === chatCacheGeneration()) flushQueryCache();
			},
		}),
	};
}

export function useMemoryFiles(prefix = "") {
	const api = useApi();
	return useQuery({ queryKey: keys.memory.files(prefix), queryFn: () => api.memoryFiles(prefix || undefined) });
}

/** Every folder the account has, each with the name the server gives it (D1, README 11-25 6.2). */
export function useMemoryFolders() {
	const api = useApi();
	return useQuery({ queryKey: keys.memory.folders(), queryFn: () => api.memoryFolders(), staleTime: 60_000 });
}

export function useMemoryFile(path?: string) {
	const api = useApi();
	return useQuery({ queryKey: keys.memory.file(path ?? ""), queryFn: path ? () => api.memoryFile(path) : skipToken });
}

export function useMemoryFileRevisions(path?: string) {
	const api = useApi();
	return useQuery({
		queryKey: keys.memory.revisions(path ?? ""),
		queryFn: path ? () => api.memoryFileRevisions(path) : skipToken,
	});
}

/**
 * One entity as an `entity:<id>` link names it (02 链接): the name, the page to open and the picture.
 * Read when a link is drawn or clicked; an old id of a merged entity answers with the survivor, so
 * this is fetched by id rather than kept in a list.
 */
export function useEntityProfile(id?: string | null) {
	const api = useApi();
	return useQuery({
		queryKey: keys.memory.entity(id ?? ""),
		queryFn: id ? () => api.entity(id) : skipToken,
		staleTime: 60_000,
	});
}

export function usePeopleDirectory(query = "", enabled = true) {
	const api = useApi();
	const normalized = query.trim();
	return useQuery({
		queryKey: keys.memory.people(normalized),
		queryFn: enabled ? () => api.people(normalized) : skipToken,
		staleTime: 60_000,
	});
}

export function useEntityIdentity(id?: string | null, reveal?: EntityContactKind) {
	const api = useApi();
	return useQuery({
		queryKey: keys.memory.entityIdentity(id ?? "", reveal),
		queryFn: id ? () => api.entityIdentity(id, reveal) : skipToken,
		staleTime: reveal ? 0 : 30_000,
	});
}

export function useUpdateEntityLink(entityId: string) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (decision: PersonLinkDecision) => api.updateEntityLink(entityId, decision),
		onSuccess: (updated) => {
			client.setQueryData(keys.memory.entityIdentity(entityId, undefined), updated);
			void Promise.all([
				client.invalidateQueries({ queryKey: keys.memory.entityIdentityRoot(entityId) }),
				client.invalidateQueries({ queryKey: keys.memory.entity(entityId) }),
				client.invalidateQueries({ queryKey: keys.memory.peopleRoot() }),
				client.invalidateQueries({ queryKey: keys.messages.personReferencesRoot() }),
				client.invalidateQueries({ queryKey: keys.meetings.all() }),
			]);
		},
	});
}

export function useMemoryFileActions() {
	const api = useApi();
	const client = useQueryClient();
	const mutationKey = keys.memory.all();
	const refresh = (_response: { ok: true }, { path }: { path: string }) => invalidateMemoryFiles(client, [path]);
	return {
		update: useMutation({ mutationKey, mutationFn: api.updateMemoryFile, onSuccess: refresh }),
		setVisibility: useMutation({ mutationKey, mutationFn: api.updateMemoryFileVisibility, onSuccess: refresh }),
		release: useMutation({ mutationKey, mutationFn: api.updateMemoryFileProtection, onSuccess: refresh }),
		remove: useMutation({
			mutationKey,
			mutationFn: api.deleteMemoryFile,
			// The file is gone: refetching its open page would only answer 404 and unmount the page
			// before it can leave. Lists refresh now; the file's own queries are only marked stale.
			onSuccess: (_response, path) => invalidateMemoryFiles(client, [path], { deleted: true }),
		}),
		revert: useMutation({ mutationKey, mutationFn: api.revertMemoryFile, onSuccess: refresh }),
		// Both paths change: the file leaves the one it was under and joins the one it moves to.
		move: useMutation({
			mutationKey,
			mutationFn: api.moveMemoryFile,
			onSuccess: (_response, { from, to }) => invalidateMemoryFiles(client, [from, to]),
		}),
	};
}

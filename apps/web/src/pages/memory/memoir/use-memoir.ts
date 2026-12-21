import { useQueries } from "@tanstack/react-query";
import type { MemoryFileContent } from "@yonder/protocol";
import { keys, useApi, useMemoryFile, useMemoryFiles } from "@yonder/ui-data";
import { useMemo } from "react";
import {
	MEMOIR_PREFIX,
	type MemoirEvent,
	type MemoirTheme,
	memoirEvents,
	memoirMetadata,
	parseMemoir,
} from "./memoir-data.ts";

function selectMemoirFile(data: MemoryFileContent) {
	const meta = memoirMetadata(data.content);
	const isEvents = Boolean(meta?.type?.toString().startsWith("memoir-events"));
	const d = meta?.type === "memoir-theme" || meta?.type === "memoir-period" ? parseMemoir(data, meta) : null;
	return {
		path: data.path,
		theme: d?.type === "memoir-theme" ? d : null,
		fallback: !isEvents && !d,
		events: memoirEvents(meta?.events),
	};
}

export function useMemoir() {
	const api = useApi();
	const files = useMemoryFiles(MEMOIR_PREFIX);
	const items = files.data?.items;
	const path = useMemo(
		() =>
			items?.filter((f) => /\/index\.(?:json|md)$/u.test(f.path)).sort((a, b) => b.path.localeCompare(a.path))[0]?.path,
		[items],
	);
	const query = useMemoryFile(path);
	const parsed = useMemo(() => (query.data ? parseMemoir(query.data) : null), [query.data]);
	const period = parsed?.type === "memoir-period" ? parsed : null;
	const paths = useMemo(() => {
		if (!period || !items) return [];
		const available = new Set(items.map((f) => f.path));
		return [...new Set([...period.themes, ...(period.eventFiles ?? [])])].filter((p) => available.has(p));
	}, [items, period]);
	const themes = useQueries({
		queries: paths.map((p) => ({
			queryKey: keys.memory.file(p),
			queryFn: () => api.memoryFile(p),
			select: selectMemoirFile,
		})),
	});
	const results: MemoirTheme[] = [];
	const fallbacks: string[] = [];
	const events: Record<string, MemoirEvent> = {};
	let loading = files.isPending || (Boolean(path) && query.isPending);
	let themeError: (typeof themes)[number]["error"] | undefined;
	for (const q of themes) {
		if (q.isPending) loading = true;
		if (!themeError && q.error) themeError = q.error;
		if (!q.data) continue;
		if (q.data.theme) results.push(q.data.theme);
		else if (q.data.fallback) fallbacks.push(q.data.path);
		Object.assign(events, q.data.events);
	}
	results.sort((a, b) => b.last.localeCompare(a.last));
	return {
		fallbacks,
		period: period ? { ...period, events: { ...period.events, ...events } } : null,
		themes: results,
		path,
		file: query.data,
		loading,
		error: files.error ?? query.error ?? themeError,
	};
}

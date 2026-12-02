import { useQueries } from "@tanstack/react-query";
import { keys, useApi, useMemoryFile, useMemoryFiles } from "@yonder/ui-data";
import { useMemo } from "react";
import { MEMOIR_PREFIX, type MemoirTheme, memoirEvents, memoirMetadata, parseMemoir } from "./memoir-data.ts";

export function useMemoir() {
	const api = useApi();
	const files = useMemoryFiles(MEMOIR_PREFIX);
	const path = files.data?.items
		.filter((f) => /\/index\.(?:json|md)$/u.test(f.path))
		.sort((a, b) => b.path.localeCompare(a.path))[0]?.path;
	const query = useMemoryFile(path);
	const parsed = useMemo(() => (query.data ? parseMemoir(query.data) : null), [query.data]);
	const period = parsed?.type === "memoir-period" ? parsed : null;
	const paths = [...(period?.themes ?? []), ...(period?.eventFiles ?? [])].filter((p) =>
		files.data?.items.some((f) => f.path === p),
	);
	const themes = useQueries({
		queries: paths.map((p) => ({ queryKey: keys.memory.file(p), queryFn: () => api.memoryFile(p) })),
	});
	const results = useMemo(
		() =>
			themes
				.flatMap((q) => {
					const d = q.data && parseMemoir(q.data);
					return d?.type === "memoir-theme" ? [d as MemoirTheme] : [];
				})
				.sort((a, b) => b.last.localeCompare(a.last)),
		[themes],
	);
	const fallbacks = themes.flatMap((q) =>
		q.data && !memoirMetadata(q.data.content)?.type?.toString().startsWith("memoir-events") && !parseMemoir(q.data)
			? [q.data.path]
			: [],
	);
	return {
		fallbacks,
		period: period
			? {
					...period,
					events: Object.assign(
						{},
						period.events,
						...themes.map((q) => (q.data ? memoirEvents(memoirMetadata(q.data.content)?.events) : {})),
					),
				}
			: null,
		themes: results,
		path,
		file: query.data,
		loading: files.isPending || (Boolean(path) && query.isPending) || themes.some((q) => q.isPending),
		error: files.error ?? query.error ?? themes.find((q) => q.error)?.error,
	};
}

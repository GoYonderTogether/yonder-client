import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@yonder/ui-components";
import { useApi, usePerson } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** Mounted only if the initial evidence list may have another page. */
export function EarlierEvidence<T>({
	scope,
	initial,
	fetch,
	render,
}: {
	scope: string[];
	initial: string;
	fetch: (api: ReturnType<typeof useApi>, cursor: string) => Promise<{ items: T[]; next: string | null }>;
	render: (items: T[]) => ReactNode;
}) {
	const api = useApi();
	const { t } = useTranslation();
	const owner = usePerson()?.id;
	const pages = useInfiniteQuery({
		queryKey: ["earlier-evidence", owner, ...scope, initial],
		initialPageParam: initial,
		enabled: false,
		gcTime: 0,
		queryFn: ({ pageParam }) => fetch(api, pageParam),
		getNextPageParam: (last) => last.next,
	});
	if (!owner) return null;
	return (
		<>
			{!pages.isError && pages.data && render(pages.data.pages.flatMap((page) => page.items))}
			{!pages.data || pages.hasNextPage || pages.isError ? (
				<li>
					<Button variant="link" disabled={pages.isFetching} onClick={() => void pages.fetchNextPage()}>
						{t(pages.isFetching ? "app.loading" : pages.isError ? "app.retry" : "app.more")}
					</Button>
				</li>
			) : null}
		</>
	);
}

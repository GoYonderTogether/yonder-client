import { useQuery } from "@tanstack/react-query";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/**
 * The watch tab's read: the connectors, plans and goals that keep running in the background
 * (tasks-redesign SPEC §3.1). A check lands on its own clock, so the tab refetches when it is
 * focused rather than polling.
 */
export function useWatches(enabled = true) {
	const api = useApi();
	return useQuery({
		enabled,
		queryKey: keys.watches(),
		queryFn: ({ signal }) => api.watches(signal),
		staleTime: 30_000,
		refetchOnWindowFocus: true,
	});
}

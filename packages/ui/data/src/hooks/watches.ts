import { useQuery } from "@tanstack/react-query";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/**
 * The watch tab's read: the connectors, plans and goals that keep running in the background
 * (tasks-redesign SPEC §3.1). A check lands on its own clock, so the tab refetches when it is
 * focused. Visible plans also recheck the associated device receipts, including empty and failed polls.
 */
export function useWatches(enabled = true, { livePlans = false } = {}) {
	const api = useApi();
	return useQuery({
		enabled,
		queryKey: keys.watches(),
		queryFn: ({ signal }) => api.watches(signal),
		staleTime: 30_000,
		refetchOnWindowFocus: true,
		refetchInterval: ({ state }) => (livePlans && state.data?.recordBindings?.length ? 60_000 : false),
		refetchIntervalInBackground: false,
	});
}

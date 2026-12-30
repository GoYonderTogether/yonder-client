import { skipToken, useQuery } from "@tanstack/react-query";
import type { ConnectorInstance } from "@yonder/protocol";
import { useApi } from "@yonder/ui-data";

/** One receipt belongs to a single approved revision. Never reuse a previous grant's status. */
export function useCustomConnectorReceipt(item: ConnectorInstance | undefined, live = false) {
	const api = useApi();
	return useQuery({
		queryKey: ["custom-connector-details", item?.id, item?.revision],
		queryFn: item ? () => api.customConnectorDetails(item.id) : skipToken,
		retry: false,
		gcTime: 0,
		refetchInterval: live
			? ({ state }) => (state.data?.historyPending ? 15_000 : state.data?.manifest.poll ? 60_000 : false)
			: false,
	});
}

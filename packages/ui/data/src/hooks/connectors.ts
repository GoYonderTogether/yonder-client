import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateConnectorRequest, UpdateConnectorRequest } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

function unsupported(error: Error | null) {
	return error && "status" in error && (error.status === 404 || error.status === 405 || error.status === 501);
}

export function useExternalConnectors(enabled: boolean) {
	const api = useApi();
	const client = useQueryClient();
	const queryKey = keys.connectors.external();
	const query = useQuery({ queryKey, queryFn: () => api.externalConnectors(), enabled, retry: false, gcTime: 0 });
	// Keep credentials out of React Query mutation variables and persistent storage.
	async function change(...params: Parameters<typeof api.changeExternalConnector>) {
		const result = await api.changeExternalConnector(...params);
		if (result.ok !== true) throw new Error("not_confirmed");
		await client.invalidateQueries({ queryKey });
	}
	async function importConfig(body: Parameters<typeof api.importExternalConnector>[0]) {
		const result = await api.importExternalConnector(body);
		if (result.ok !== true || !result.item?.connected) throw new Error("not_confirmed");
		await client.invalidateQueries({ queryKey });
		return result.item;
	}
	return { query, change, importConfig, unavailable: unsupported(query.error) };
}

// This query is mounted only for the signed-in owner's visible primary conversation.
export function useExternalApprovals(conversationId: string) {
	const api = useApi();
	const query = useQuery({
		queryKey: keys.connectors.approvals(conversationId),
		queryFn: ({ signal }) => api.externalApprovals(conversationId, signal),
		gcTime: 0,
		retry: false,
		refetchInterval: (q) => (unsupported(q.state.error) ? false : q.state.status === "error" ? 30000 : 5000),
		refetchIntervalInBackground: false,
	});
	return {
		query,
		decide: (id: string, decision: "approve" | "reject") => api.decideExternalApproval(id, conversationId, decision),
	};
}

export function useConnectorCatalog(apple = false, android = false, appleFiles = false) {
	const api = useApi();
	return useQuery({
		queryKey: [
			...keys.connectors.catalog(),
			...(apple ? ["apple"] : []),
			...(android ? ["android"] : []),
			...(appleFiles ? ["appleFiles"] : []),
		],
		queryFn: () => api.connectorCatalog(apple, android, appleFiles),
		staleTime: 5 * 60_000,
	});
}

export function useConnectors(
	options: {
		enabled?: boolean;
		apple?: boolean;
		android?: boolean;
		appleFiles?: boolean;
		appleLocation?: boolean;
	} = {},
) {
	const api = useApi();
	return useQuery({
		queryKey: [
			...keys.connectors.list(),
			...(options.apple ? ["apple"] : []),
			...(options.android ? ["android"] : []),
			...(options.appleFiles ? ["appleFiles"] : []),
			...(options.appleLocation ? ["appleLocation"] : []),
		],
		queryFn: () => api.connectors(options.apple, options.android, options.appleFiles, options.appleLocation),
		staleTime: 30_000,
		enabled: options.enabled ?? true,
	});
}

export function useConnectorActions({ deferRefresh = false } = {}) {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.connectors.list() });
	// A device grant is usable only after its local receipt. Refresh after that transaction.
	const onSuccess = () => {
		if (!deferRefresh) return refresh();
	};
	return {
		refresh,
		update: useMutation({
			mutationFn: ({ id, ...body }: UpdateConnectorRequest & { id: string }) => api.updateConnector(id, body),
			onSuccess,
		}),
		create: useMutation({
			mutationFn: (body: CreateConnectorRequest) => api.createConnector(body),
			onSuccess,
		}),
		remove: useMutation({ mutationFn: (id: string) => api.deleteConnector(id), onSuccess }),
	};
}

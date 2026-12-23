import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CreateConnectorRequest, UpdateConnectorRequest } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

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
	options: { enabled?: boolean; apple?: boolean; android?: boolean; appleFiles?: boolean } = {},
) {
	const api = useApi();
	return useQuery({
		queryKey: [
			...keys.connectors.list(),
			...(options.apple ? ["apple"] : []),
			...(options.android ? ["android"] : []),
			...(options.appleFiles ? ["appleFiles"] : []),
		],
		queryFn: () => api.connectors(options.apple, options.android, options.appleFiles),
		staleTime: 30_000,
		enabled: options.enabled ?? true,
	});
}

export function useConnectorActions() {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.connectors.list() });
	return {
		update: useMutation({
			mutationFn: ({ id, ...body }: UpdateConnectorRequest & { id: string }) => api.updateConnector(id, body),
			onSuccess: refresh,
		}),
		create: useMutation({
			mutationFn: (body: CreateConnectorRequest) => api.createConnector(body),
			onSuccess: refresh,
		}),
		remove: useMutation({ mutationFn: (id: string) => api.deleteConnector(id), onSuccess: refresh }),
	};
}

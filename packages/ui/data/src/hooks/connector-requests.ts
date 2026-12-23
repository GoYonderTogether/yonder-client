import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConfirmConnectorRequest, ConnectorRequestView, LocalConfirmHandoffRequest } from "@yonder/protocol";
import { beginProductAction, captureProductEvent } from "../product-events.ts";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/** One authorization card. The server pushes every state change into the same cache entry. */
export function useConnectorRequest(id: string) {
	const api = useApi();
	return useQuery({ queryKey: keys.connectorRequest(id), queryFn: () => api.connectorRequest(id) });
}

/** Devices a pending request could be allowed on; only fetched when the user has to choose. */
export function useConnectorRequestDevices(id: string, enabled: boolean) {
	const api = useApi();
	return useQuery({
		queryKey: keys.connectorRequestDevices(id),
		queryFn: () => api.connectorRequestDevices(id),
		enabled,
	});
}

export function useConnectorRequestActions() {
	const api = useApi();
	const client = useQueryClient();
	const actions = {
		onMutate: (input: string | { id: string }) =>
			client.getQueryData<ConnectorRequestView>(keys.connectorRequest(typeof input === "string" ? input : input.id)),
		onSuccess: (view: ConnectorRequestView, _input: unknown, previous: ConnectorRequestView | undefined) => {
			const filter = { queryKey: keys.connectorRequest(view.id), exact: true };
			// A socket update or another request may have settled the card during this mutation.
			if (client.getQueryData(filter.queryKey) !== previous) return client.invalidateQueries(filter);
			void client.cancelQueries(filter);
			client.setQueryData(filter.queryKey, view);
		},
	};
	return {
		confirm: useMutation({
			...actions,
			mutationFn: async ({ id, ...body }: ConfirmConnectorRequest & { id: string }) => {
				const finish = beginProductAction("device_grant");
				try {
					const view = await api.confirmConnectorRequest(id, body);
					// Dispatch is a handoff, not a grant. The destination records the local outcome.
					if (view.state === "failed" || view.state === "expired") finish("failed");
					else if (view.state === "cancelled") finish("cancelled");
					else if (view.state === "granted") finish("success");
					return view;
				} catch (error) {
					finish("failed");
					throw error;
				}
			},
		}),
		cancel: useMutation({
			...actions,
			mutationFn: async (id: string) => {
				const finish = captureProductEvent("device_grant");
				const view = await api.cancelConnectorRequest(id);
				if (view.state === "cancelled") finish("cancelled");
				return view;
			},
		}),
		resume: useMutation({
			...actions,
			mutationFn: (id: string) => api.continueConnectorRequest(id),
			onError: (_error, id) => client.invalidateQueries({ queryKey: keys.connectorRequest(id), exact: true }),
		}),
		handoffLocal: useMutation({
			mutationFn: ({ id, body }: { id: string; body: LocalConfirmHandoffRequest }) =>
				api.handoffLocalConnectorRequest(id, body),
		}),
	};
}

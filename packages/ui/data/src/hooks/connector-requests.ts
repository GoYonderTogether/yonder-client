import { onlineManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	ConfirmConnectorRequest,
	ConnectorFollowUp,
	ConnectorFollowUpsResponse,
	ConnectorRequestView,
	LocalConfirmHandoffRequest,
	MeResponse,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import { chatCacheGeneration } from "../storage/chat-cache.ts";
import { usePerson } from "./account.ts";
import { chatOutbox } from "./chat-outbox.ts";

function sameFollowUp(row: ConnectorFollowUp, previous: ConnectorFollowUp) {
	if (
		row.kind !== previous.kind ||
		row.conversationId !== previous.conversationId ||
		row.messageId !== previous.messageId
	)
		return false;
	if (
		row.kind !== "request" &&
		previous.kind !== "request" &&
		(row.connectionId !== previous.connectionId ||
			row.connectorId !== previous.connectorId ||
			row.deviceId !== previous.deviceId ||
			row.revision !== previous.revision ||
			row.requestId !== previous.requestId ||
			row.scopePlan?.scheduleId !== previous.scopePlan?.scheduleId ||
			row.scopePlan?.goalId !== previous.scopePlan?.goalId)
	)
		return false;
	if (row.kind === "continuation" || previous.kind === "continuation")
		return (
			row.kind === "continuation" && previous.kind === "continuation" && row.continuation === previous.continuation
		);
	return row.source === previous.source && row.clientNonce === previous.clientNonce;
}

function requireOnline() {
	if (!onlineManager.isOnline() || globalThis.navigator?.onLine === false) throw new Error("offline");
}

/** Displaying a suggestion never writes. The explicit action rechecks the original target, then
 * either continues the existing grant or delivers one ordinary, quoted reply without an outbox retry. */
export function useConnectorFollowUps() {
	const api = useApi();
	const client = useQueryClient();
	const owner = usePerson()?.id;
	const generation = chatCacheGeneration();
	const { resume } = useConnectorRequestActions();
	const queryKey = keys.connectors.followUps();
	const query = useQuery({
		queryKey,
		queryFn: ({ signal }) => api.connectorFollowUps(signal),
		enabled: Boolean(owner),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: "always",
		refetchOnReconnect: "always",
		refetchInterval: (entry) => (entry.state.data?.items.length ? 60_000 : false),
	});
	async function act(item: ConnectorFollowUp, body: string, signal: AbortSignal) {
		if (!owner || !body || (item.kind === "continuation" && item.continuation !== "failed")) return false;
		const current = () =>
			generation === chatCacheGeneration() &&
			!signal.aborted &&
			client.getQueryData<MeResponse>(keys.me())?.member.id === owner;
		requireOnline();
		if (!current()) return false;
		const fresh = await api.connectorFollowUps(signal);
		if (!current()) return false;
		if (!fresh.items.some((row) => sameFollowUp(row, item))) {
			void client.resetQueries({ queryKey, exact: true });
			return false;
		}
		requireOnline();
		try {
			if (item.kind === "continuation") {
				await resume.mutateAsync(item.requestId);
				return false;
			}
			const { message } = await chatOutbox(client, api).sendDirect(
				item.conversationId,
				owner,
				generation,
				{
					type: "text",
					body,
					replyToId: item.messageId,
					clientNonce: item.clientNonce,
				},
				"draft",
			);
			if (!current() || message.replyToId !== item.messageId) return false;
			void client.cancelQueries({ queryKey, exact: true });
			client.setQueryData<ConnectorFollowUpsResponse>(
				queryKey,
				(data) => data && { items: data.items.filter((row) => !sameFollowUp(row, item)) },
			);
			return true;
		} finally {
			if (current()) void client.invalidateQueries({ queryKey, exact: true });
		}
	}
	return { query, act };
}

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
			mutationFn: ({ id, ...body }: ConfirmConnectorRequest & { id: string }) => api.confirmConnectorRequest(id, body),
		}),
		cancel: useMutation({
			...actions,
			mutationFn: (id: string) => api.cancelConnectorRequest(id),
		}),
		resume: useMutation({
			...actions,
			networkMode: "always",
			retry: false,
			mutationFn: (id: string) => {
				requireOnline();
				return api.continueConnectorRequest(id);
			},
			onError: (_error, id) => client.invalidateQueries({ queryKey: keys.connectorRequest(id), exact: true }),
		}),
		handoffLocal: useMutation({
			mutationFn: ({ id, body }: { id: string; body: LocalConfirmHandoffRequest }) =>
				api.handoffLocalConnectorRequest(id, body),
		}),
	};
}

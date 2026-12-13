import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@yonder/api-client";
import type { AgentCard, AgentCardActionRequest, MeResponse } from "@yonder/protocol";
import { latestAgentCard, writeAgentCard } from "../query/agent-cards.ts";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

/** One owner-only Agent card. The server pushes every state change into the same cache entry. */
export function useAgentCard(id: string, enabled: boolean) {
	const api = useApi();
	return useQuery({
		queryKey: keys.agentCards.detail(id),
		queryFn: ({ signal }) => api.agentCard(id, signal),
		enabled,
		refetchOnMount: "always",
		retry: (count, error) => count < 1 && !(error instanceof ApiError && [401, 403, 404].includes(error.status)),
		structuralSharing: (previous, incoming) =>
			latestAgentCard(previous as AgentCard | undefined, incoming as AgentCard),
	});
}

export function useAgentCardActions(id: string, personId: string | undefined) {
	const api = useApi();
	const client = useQueryClient();
	const mutationKey = keys.agentCards.detail(id);
	const current = () => Boolean(personId) && client.getQueryData<MeResponse>(keys.me())?.member.id === personId;
	const mutation = useMutation({
		mutationKey,
		// Do not queue a decision for automatic replay when the connection comes back.
		networkMode: "always",
		retry: false,
		mutationFn: (input: AgentCardActionRequest) => {
			if (!current()) throw new Error("session_changed");
			return api.actOnAgentCard(id, input);
		},
		onSuccess: ({ card }) => {
			if (current() && card.id === id) writeAgentCard(client, card);
		},
		onError: async () => {
			// A reply may have committed before the connection failed. Reconcile before enabling retry.
			if (current()) await client.invalidateQueries({ queryKey: mutationKey, exact: true });
		},
	});
	return {
		isPending: mutation.isPending,
		error: mutation.error,
		variables: mutation.variables,
		mutate: (input: AgentCardActionRequest) => {
			// React can render twice for the same reference. The cache locks both synchronously.
			const card = client.getQueryData<AgentCard>(mutationKey);
			if (
				!current() ||
				card?.id !== id ||
				card.state !== "open" ||
				card.version !== input.version ||
				client.isMutating({ mutationKey, exact: true })
			)
				return;
			mutation.mutate(input);
		},
	};
}

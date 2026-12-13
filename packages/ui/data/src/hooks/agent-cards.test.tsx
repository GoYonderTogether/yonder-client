// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AgentCard } from "@yonder/protocol";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import { useAgentCard, useAgentCardActions } from "./agent-cards.ts";

const api = vi.hoisted(() => ({ actOnAgentCard: vi.fn(), agentCard: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

const card: AgentCard = { id: "acd_1", kind: "confirm", title: "Proceed?", version: 1, state: "open" };
const key = keys.agentCards.detail(card.id);
const answer = { actionId: "wait", version: 1 };
function setup() {
	const client = new QueryClient();
	client.setQueryData(keys.me(), { member: { id: "owner" } });
	client.setQueryData(key, card);
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	return { client, wrapper };
}

test("one submission per card, even across two mounts, and a late response cannot undo another device's answer", async () => {
	const { client, wrapper } = setup();
	const first = renderHook(() => useAgentCardActions(card.id, "owner"), { wrapper });
	const second = renderHook(() => useAgentCardActions(card.id, "owner"), { wrapper });
	const latest = { ...card, state: "expired", version: 3 };
	api.actOnAgentCard.mockResolvedValueOnce({ card: { ...card, state: "done", version: 2 } });
	act(() => {
		first.result.current.mutate(answer);
		second.result.current.mutate({ ...answer, actionId: "switch" });
		client.setQueryData(key, latest);
	});
	await waitFor(() => expect(client.isMutating()).toBe(0));
	second.result.current.mutate(answer);
	expect(api.actOnAgentCard).toHaveBeenCalledExactlyOnceWith(card.id, answer);
	expect(client.getQueryData(key)).toEqual(latest);
});

test("a lost reply is reconciled by GET and cannot be replayed after signing out", async () => {
	const { client, wrapper } = setup();
	api.actOnAgentCard.mockReset().mockRejectedValueOnce(new Error("lost reply"));
	const resolved = { ...card, state: "done", version: 2 };
	api.agentCard.mockResolvedValueOnce(card).mockResolvedValueOnce(resolved);
	const query = renderHook(() => useAgentCard(card.id, true), { wrapper });
	await waitFor(() => expect(query.result.current.isFetching).toBe(false));
	const actions = renderHook(() => useAgentCardActions(card.id, "owner"), { wrapper });
	act(() => actions.result.current.mutate(answer));
	await waitFor(() => expect(query.result.current.data).toEqual(resolved));
	client.removeQueries({ queryKey: keys.me() });
	client.setQueryData(key, card);
	actions.result.current.mutate(answer);
	expect(api.actOnAgentCard).toHaveBeenCalledExactlyOnceWith(card.id, answer);
	expect(api.agentCard).toHaveBeenCalledTimes(2);
});

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { applyServerEvent } from "../realtime/events.ts";
import { useBotStatus } from "./bot-status.ts";

const api = vi.hoisted(() => ({ botStatus: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({
	useApi: () => api,
	useData: () => ({ realtime: { subscribeEvents: () => () => {} } }),
}));

test("history stays lazy and a display update refreshes already visible older items", async () => {
	const client = new QueryClient();
	let title = "旧标题";
	api.botStatus.mockImplementation(async (_bot, _scope, _since, before) =>
		before ? { items: [{ id: "past", briefTitle: title }] } : { items: [], nextBefore: "previous" },
	);
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const view = renderHook(() => useBotStatus("bot", undefined, "today", true), { wrapper });
	await waitFor(() => expect(view.result.current.loadOlder).toBeDefined());
	expect(api.botStatus).toHaveBeenCalledTimes(1);
	await act(async () => {
		await view.result.current.loadOlder?.();
	});
	await waitFor(() => expect(view.result.current.older[0]?.items?.[0]?.briefTitle).toBe("旧标题"));
	title = "新标题";
	act(() =>
		applyServerEvent(client, {
			type: "conversation.state_changed",
			conversationId: "task",
			itemId: "past",
			eventId: "brief",
			at: "2026-12-29T10:00:00Z",
		}),
	);
	await waitFor(() => expect(view.result.current.older[0]?.items?.[0]?.briefTitle).toBe("新标题"));
	expect(api.botStatus).toHaveBeenCalledTimes(4);
	view.unmount();
	client.clear();
});

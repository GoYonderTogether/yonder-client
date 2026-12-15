// @vitest-environment jsdom
import { dehydrate, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApiError, NetworkError } from "@yonder/api-client";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { createQueryClient, dehydrateOptions } from "../query/client.ts";
import { useInspiration, useRateInspiration } from "./inspiration.ts";

const api = vi.hoisted(() => ({ inspiration: vi.fn(), rateInspiration: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

function setup() {
	const client = createQueryClient();
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	const { result } = renderHook(() => ({ feed: useInspiration(), feedback: useRateInspiration() }), { wrapper });
	return { client, result };
}

test("only a missing endpoint falls back to the goals-only page", async () => {
	api.inspiration.mockRejectedValueOnce(new ApiError({ status: 404, code: "internal", message: "missing" }));
	const { result } = setup();
	await waitFor(() => expect(result.current.feed.data?.items).toEqual([]));
	api.inspiration.mockRejectedValueOnce(new ApiError({ status: 500, code: "internal", message: "failed" }));
	await act(async () => {
		await expect(result.current.feed.refetch({ throwOnError: true })).rejects.toMatchObject({ status: 500 });
	});
});

test("feedback waits for the account API, supports undo, and leaves no persisted feed", async () => {
	const item = { id: "story", vote: null };
	api.inspiration.mockResolvedValueOnce({ items: [item] });
	const { client, result } = setup();
	const vote = () => result.current.feed.data?.items[0]?.vote;
	await waitFor(() => expect(vote()).toBeNull());
	api.rateInspiration.mockRejectedValueOnce(new NetworkError("offline"));
	const like = () => result.current.feedback.mutateAsync({ id: item.id, vote: "like" });
	await act(async () => {
		await expect(like()).rejects.toThrow();
	});
	expect(vote()).toBeNull();
	await act(like);
	await waitFor(() => expect(vote()).toBe("like"));
	await act(() => result.current.feedback.mutateAsync(item));
	await waitFor(() => expect(vote()).toBeNull());
	expect(api.rateInspiration).toHaveBeenLastCalledWith(item.id, "clear");
	expect(dehydrate(client, dehydrateOptions).queries).toEqual([]);
});

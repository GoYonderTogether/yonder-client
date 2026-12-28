// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { ApiError } from "@yonder/api-client";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { useModelPolicy, useSaveModelPolicy } from "./providers.ts";

const api = vi.hoisted(() => ({ modelPolicy: vi.fn(), setModelPolicy: vi.fn() }));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));
function setup() {
	const client = new QueryClient();
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	return renderHook(() => ({ policy: useModelPolicy(), save: useSaveModelPolicy() }), { wrapper });
}
test("an older gateway does not expose invented policy defaults", async () => {
	api.modelPolicy.mockRejectedValueOnce(new ApiError({ status: 404, code: "not_found", message: "not found" }));
	const hook = setup();
	await waitFor(() => expect(hook.result.current.policy.data).toBeNull());
	hook.unmount();
});
test("a stale revision reloads the current snapshot without retrying a write", async () => {
	const original = {
		revision: 0,
		fallback: "official",
		allowExtra: false,
		allowCloud: false,
		backgroundOrder: null,
	} as const;
	const latest = { ...original, revision: 1, allowCloud: true };
	api.modelPolicy.mockResolvedValueOnce(original).mockResolvedValueOnce(latest);
	api.setModelPolicy.mockRejectedValueOnce(
		new ApiError({ status: 409, code: "conflict_version", message: "conflict" }),
	);
	const hook = setup();
	await waitFor(() => expect(hook.result.current.policy.data).toEqual(original));
	act(() => hook.result.current.save.mutate({ ...original, allowExtra: true }));
	await waitFor(() => expect(hook.result.current.policy.data).toEqual(latest));
	expect(api.setModelPolicy).toHaveBeenCalledTimes(1);
	const saved = { ...latest, allowExtra: true, revision: 2 };
	api.setModelPolicy.mockResolvedValueOnce(saved);
	act(() => hook.result.current.save.mutate({ ...latest, allowExtra: true }));
	await waitFor(() => expect(hook.result.current.policy.data).toEqual(saved));
	hook.unmount();
});

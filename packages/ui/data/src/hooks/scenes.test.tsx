// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";
import { keys } from "../query/keys.ts";
import {
	useProviderReferences,
	useProviderTest,
	useSceneActions,
	useSceneModels,
	useTaskSessionModelActions,
} from "./scenes.ts";

const api = vi.hoisted(() => ({
	scenes: vi.fn(),
	updateScene: vi.fn(),
	testProviderModel: vi.fn(),
	providerReferences: vi.fn(),
	updateTaskSessionModel: vi.fn(),
}));
vi.mock("../query/provider.tsx", () => ({ useApi: () => api }));

function setup() {
	const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
	const wrapper = ({ children }: { children: ReactNode }) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	return { client, wrapper };
}

test("an edit replaces only its own scene with the single scene the server returns", async () => {
	const { client, wrapper } = setup();
	const chat = {
		scene: "chat",
		choice: null,
		payer: "platform",
		effective: { providerId: "p", model: "m", payer: "platform" },
	};
	const task = {
		scene: "task",
		choice: null,
		payer: "platform",
		effective: { providerId: "p", model: "m", payer: "platform" },
	};
	const list = { scenes: [chat, task] };
	const edited = { ...chat, choice: "mdl_x" };
	api.scenes.mockResolvedValue(list);
	// The PUT answers one SceneModel, not a list; the follow-up refresh sees the same server state.
	api.updateScene.mockImplementation(async () => {
		api.scenes.mockResolvedValue({ scenes: [edited, task] });
		return edited;
	});
	const { result } = renderHook(() => ({ list: useSceneModels(), actions: useSceneActions() }), { wrapper });
	await waitFor(() => expect(result.current.list.data).toEqual(list));
	expect(api.scenes).toHaveBeenCalledTimes(1);
	result.current.actions.save.mutate({ scene: "chat", body: { choice: "mdl_x" } });
	await waitFor(() => expect(api.updateScene).toHaveBeenCalledWith("chat", { choice: "mdl_x" }));
	await waitFor(() => expect(client.getQueryData(keys.scenes())).toEqual({ scenes: [edited, task] }));
});

test("a payer change sends the current choice with the new payer", async () => {
	const { wrapper } = setup();
	api.updateScene.mockResolvedValue({
		scene: "memory",
		choice: null,
		payer: "quota",
		effective: { providerId: "p", model: "m", payer: "quota" },
	});
	const { result } = renderHook(() => useSceneActions(), { wrapper });
	result.current.save.mutate({ scene: "memory", body: { choice: null, payer: "quota" } });
	await waitFor(() => expect(api.updateScene).toHaveBeenCalledWith("memory", { choice: null, payer: "quota" }));
});

test("an upstream that answered nothing comes back with a null status", async () => {
	const { wrapper } = setup();
	const answer = { ok: false, model: "m", firstTokenMs: null, error: { status: null, body: "provider_unavailable" } };
	api.testProviderModel.mockResolvedValue(answer);
	const { result } = renderHook(() => useProviderTest(), { wrapper });
	expect(await result.current.mutateAsync({ id: "prv_1", model: "m" })).toEqual(answer);
});

test("trying a provider passes the model and resolves the server's real answer", async () => {
	const { wrapper } = setup();
	const answer = { ok: false, model: "m", firstTokenMs: null, error: { status: 401, body: "bad key" } };
	api.testProviderModel.mockResolvedValue(answer);
	const { result } = renderHook(() => useProviderTest(), { wrapper });
	const returned = await result.current.mutateAsync({ id: "prv_1", model: "m" });
	expect(api.testProviderModel).toHaveBeenCalledWith("prv_1", "m");
	expect(returned).toEqual(answer);
});

test("references are only fetched for a provider that has an id", async () => {
	const { wrapper } = setup();
	const empty = { references: { scenes: [], bots: [], taskSessions: [] } };
	api.providerReferences.mockResolvedValue(empty);
	const some = renderHook(() => useProviderReferences("prv_1"), { wrapper });
	await waitFor(() => expect(some.result.current.data).toEqual(empty));
	expect(api.providerReferences).toHaveBeenCalledWith("prv_1");
	api.providerReferences.mockClear();
	const none = renderHook(() => useProviderReferences(null), { wrapper });
	expect(none.result.current.data).toBeUndefined();
	expect(api.providerReferences).not.toHaveBeenCalled();
});

test("a task session's choice saves as null to follow its Bot again", async () => {
	const { wrapper } = setup();
	api.updateTaskSessionModel.mockResolvedValue({
		choice: null,
		effective: { providerId: "p", model: "m", payer: "platform" },
	});
	const { result } = renderHook(() => useTaskSessionModelActions("cnv_task"), { wrapper });
	await result.current.save.mutateAsync({ choice: null });
	expect(api.updateTaskSessionModel).toHaveBeenCalledWith("cnv_task", { choice: null });
});

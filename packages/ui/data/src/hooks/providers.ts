import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@yonder/api-client";
import type { DiscoverModelsRequest, ModelPolicySnapshot, SaveProviderRequest } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

export function useModelPolicy(enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.modelPolicy(),
		queryFn: async ({ signal }) => {
			try {
				return await api.modelPolicy(signal);
			} catch (error) {
				if (error instanceof ApiError && [404, 405].includes(error.status)) return null;
				throw error;
			}
		},
		enabled,
		retry: false,
		refetchOnMount: "always",
	});
}

export function useSaveModelPolicy() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationKey: keys.modelPolicy(),
		retry: false,
		onError: async (error) => {
			if (error instanceof ApiError && error.status === 409)
				await client.invalidateQueries({ queryKey: keys.modelPolicy() });
		},
		mutationFn: (body: ModelPolicySnapshot) => api.setModelPolicy(body),
		onSuccess: async (policy) => {
			await client.cancelQueries({ queryKey: keys.modelPolicy() });
			client.setQueryData(keys.modelPolicy(), policy);
			await Promise.all([
				client.invalidateQueries({ queryKey: keys.scenes() }),
				client.invalidateQueries({ queryKey: keys.taskSessionModels() }),
			]);
		},
	});
}

export function useProviders(options: { enabled?: boolean; liveDevices?: boolean } = {}) {
	const api = useApi();
	return useQuery({
		queryKey: keys.providers(),
		queryFn: () => api.providers(),
		staleTime: options.liveDevices ? 15_000 : 60_000,
		refetchOnMount: options.liveDevices ? "always" : true,
		refetchInterval: (query) =>
			options.liveDevices &&
			typeof document !== "undefined" &&
			document.visibilityState === "visible" &&
			query.state.data?.items.some((provider) => provider.origin === "device")
				? 15_000
				: false,
		enabled: options.enabled ?? true,
	});
}

export function useProviderActions() {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.providers() });
	const refreshInheritedModels = () =>
		Promise.all([
			client.invalidateQueries({ queryKey: keys.scenes() }),
			client.invalidateQueries({ queryKey: keys.taskSessionModels() }),
		]);
	return {
		readDevices: () => api.devices(),
		// Discovery can also carry a just-entered key: keep it out of the mutation cache.
		discoverModels: (body: DiscoverModelsRequest) => api.discoverModels(body),
		// Do not put a key into the mutation cache or its persisted state.
		async save(id: string | undefined, body: SaveProviderRequest) {
			const result = id ? await api.updateProvider(id, body) : await api.createProvider(body);
			await Promise.all([refresh(), refreshInheritedModels()]);
			if (body.origin === "device" && body.endpointId) void client.invalidateQueries({ queryKey: keys.devices() });
			return result;
		},
		remove: useMutation({ mutationFn: (id: string) => api.deleteProvider(id), onSuccess: refresh }),
		setDefault: useMutation({
			mutationFn: (id: string) => api.setDefaultProvider(id),
			onSuccess: () => Promise.all([refresh(), refreshInheritedModels()]),
		}),
		setDefaultOrder: useMutation({
			mutationFn: (order: Parameters<typeof api.setDefaultModelOrder>[0]) => api.setDefaultModelOrder(order),
			onSuccess: async (list) => {
				await client.cancelQueries({ queryKey: keys.providers() });
				client.setQueryData(keys.providers(), list);
				await refreshInheritedModels();
			},
		}),
		test: useMutation({ mutationFn: ({ id, model }: { id: string; model?: string }) => api.testProvider(id, model) }),
		// A model turned off leaves every picker at once, and a default that named it may move, so
		// the inherited scene and task-session reads are refreshed with the provider list.
		setModelEnabled: useMutation({
			mutationFn: ({ providerId, model, enabled }: { providerId: string; model: string; enabled: boolean }) =>
				api.setModelEnabled(providerId, model, enabled),
			onSuccess: () => Promise.all([refresh(), refreshInheritedModels()]),
		}),
	};
}

export function useProviderActivity(id: string) {
	const api = useApi();
	return useQuery({
		queryKey: [...keys.providers(), id, "insights"],
		queryFn: ({ signal }) => api.providerInsights(id, signal),
		staleTime: 60_000,
		retry: false,
		refetchOnWindowFocus: false,
	});
}

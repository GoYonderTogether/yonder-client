import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, type Inspiration } from "@yonder/api-client";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

export function useInspiration(enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.inspiration(),
		enabled,
		staleTime: 0,
		networkMode: "always",
		queryFn: async ({ signal }) => {
			try {
				return await api.inspiration(signal);
			} catch (error) {
				// Older gateways only offer proposed goals.
				if (error instanceof ApiError && error.status === 404) return { items: [] };
				throw error;
			}
		},
	});
}

export function useRateInspiration() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		networkMode: "always",
		mutationFn: ({ id, vote }: Pick<Inspiration, "id" | "vote">) => api.rateInspiration(id, vote ?? "clear"),
		onSuccess: async (_, { id, vote }) => {
			const queryKey = keys.inspiration();
			await client.cancelQueries({ queryKey });
			// Keep the current row in place for undo. The next refresh applies the Bot’s selection.
			client.setQueryData<{ items: Inspiration[] }>(
				queryKey,
				(data) =>
					data && {
						items: data.items.map((item) => (item.id === id ? { ...item, vote } : item)),
					},
			);
		},
	});
}

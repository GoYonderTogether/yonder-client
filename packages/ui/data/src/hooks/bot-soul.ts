import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

export function useBotSoul(id: string) {
	const api = useApi();
	return useQuery({ queryKey: keys.botSoul(id), queryFn: () => api.botSoul(id), staleTime: 0 });
}

export function useSaveBotSoul(id: string) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (content: string) => api.updateBotSoul(id, content),
		onSuccess: (soul) => client.setQueryData(keys.botSoul(id), soul),
	});
}

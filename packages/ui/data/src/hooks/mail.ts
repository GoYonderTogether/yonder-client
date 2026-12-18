import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	ConnectMailAccountRequest,
	MailAuthAttemptView,
	StartMailOAuthRequest,
	UpdateMailAccountRequest,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";

export function useMailProviders(enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.mail.providers(),
		queryFn: () => api.mailProviders(),
		staleTime: 5 * 60_000,
		retry: false,
		enabled,
	});
}

export function useMailAccounts(enabled = true) {
	const api = useApi();
	return useQuery({
		queryKey: keys.mail.accounts(),
		queryFn: () => api.mailAccounts(),
		staleTime: 30_000,
		retry: false,
		enabled,
	});
}

export function useMailActions() {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.mail.accounts() });
	return {
		connect: useMutation({
			mutationFn: (body: ConnectMailAccountRequest) => api.connectMailAccount(body),
			onSuccess: refresh,
		}),
		update: useMutation({
			mutationFn: ({ id, ...body }: UpdateMailAccountRequest & { id: string }) => api.updateMailAccount(id, body),
			onSuccess: refresh,
		}),
		verify: useMutation({
			mutationFn: (id: string) => api.verifyMailAccount(id),
			onSuccess: refresh,
		}),
		remove: useMutation({
			mutationFn: (id: string) => api.deleteMailAccount(id),
			onSuccess: refresh,
		}),
		startOAuth: useMutation({
			mutationFn: (body: StartMailOAuthRequest) => api.startMailOAuth(body),
		}),
		cancelOAuth: useMutation({
			mutationFn: (id: string) => api.cancelMailOAuthAttempt(id),
		}),
		pollOAuthAttempt: (id: string): Promise<MailAuthAttemptView> => api.mailOAuthAttempt(id),
		refresh,
	};
}

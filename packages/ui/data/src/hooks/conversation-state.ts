import { useMutation, useQueryClient } from "@tanstack/react-query";
import { newestReadableMessage } from "@yonder/chat-model";
import type { MeResponse } from "@yonder/protocol";
import { useEffect, useRef } from "react";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import { applyChatHistoryClear, discardQueuedOutgoingMessages } from "../realtime/message-cache.ts";

export function useSetConversationMuted(conversationId: string) {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: (muted: boolean) => api.setConversationMuted(conversationId, muted),
		onSuccess: () => client.invalidateQueries({ queryKey: keys.conversations.list() }),
	});
}

export function useConversationListActions() {
	const api = useApi();
	const client = useQueryClient();
	const refresh = () => client.invalidateQueries({ queryKey: keys.conversations.list() });
	return {
		pin: useMutation({
			mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => api.setConversationPinned(id, pinned),
			onSuccess: refresh,
		}),
		markRead: useMutation({
			// The row carries no message id, so read the newest page without side effects and mark up to its newest message.
			mutationFn: async (id: string) => {
				const personId = client.getQueryData<MeResponse>(keys.me())?.member.id;
				if (!personId) return;
				const page = await api.messages(id, undefined, { markRead: false });
				const newest = newestReadableMessage(page.items, personId, { agentCards: true });
				if (newest) await api.markConversationRead(id, newest);
			},
			onSuccess: refresh,
		}),
		markUnread: useMutation({
			mutationFn: (id: string) => api.markConversationUnread(id),
			onSuccess: refresh,
		}),
		remove: useMutation({
			mutationFn: (id: string) => api.removeConversationFromMessages(id),
			onSuccess: refresh,
		}),
	};
}

export function useResetBotConversation(conversationId: string) {
	const api = useApi();
	const client = useQueryClient();
	const personId = () => client.getQueryData<MeResponse>(keys.me())?.member.id;
	return useMutation({
		mutationFn: (clearHistory: boolean) => api.resetConversation(conversationId, clearHistory),
		onMutate: () => ({ owner: personId(), startedAt: new Date().toISOString() }),
		onSuccess: (result, clearHistory, context) => {
			if (!clearHistory || !context?.owner || personId() !== context.owner) return;
			discardQueuedOutgoingMessages(client, conversationId, context.startedAt);
			if (result.historyClearedThrough) applyChatHistoryClear(client, conversationId, result.historyClearedThrough);
			void client.invalidateQueries({ queryKey: keys.conversations.list() });
		},
	});
}

/** A history fetch is side-effect free. Only a foreground view that reached the latest message calls this. */
export function useMarkConversationRead(
	personId: string | undefined,
	conversationId: string | null,
	messageId: string | undefined,
	canRead: () => boolean,
) {
	const api = useApi();
	const client = useQueryClient();
	const latestRead = useRef<{ scope: string } | undefined>(undefined);
	useEffect(() => {
		if (!personId || !conversationId || !messageId || !canRead()) return;
		const scope = `${personId}:${conversationId}:${messageId}`;
		if (latestRead.current?.scope === scope) return;
		// Keep the request across focus and pane changes until the latest message advances or it fails.
		const request = { scope };
		latestRead.current = request;
		void api
			.markConversationRead(conversationId, messageId)
			.then(() => {
				if (client.getQueryData<MeResponse>(keys.me())?.member.id === personId)
					void client.invalidateQueries({ queryKey: keys.conversations.list() });
			})
			.catch(() => {
				if (latestRead.current === request) latestRead.current = undefined;
			});
	}, [api, canRead, client, conversationId, messageId, personId]);
}

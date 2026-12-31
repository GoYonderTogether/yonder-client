import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MeResponse, Message, MessagePage } from "@yonder/protocol";
import { useEffect } from "react";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import type { CachedMessage } from "../realtime/cached-message.ts";
import { deletedMessageIds, isReceiptFor, updateMessage } from "../realtime/message-cache.ts";
import { stageSentPreviews } from "../realtime/sent-previews.ts";
import {
	chatCacheGeneration,
	listChatCache,
	outboxCacheKey,
	readChatCache,
	removeChatCache,
} from "../storage/chat-cache.ts";
import { usePerson } from "./account.ts";
import {
	chatOutbox,
	type ForegroundLocation,
	type OutboxRecord,
	type SendInput,
	showOutgoingMessage,
} from "./chat-outbox.ts";
import { fetchHistoryPage, readMessagePage, shareMessageHistory } from "./message-history.ts";

export type { CachedMessage };

/** Nonces whose request is still in flight in this tab; a history refresh must not call those failed. */
const inFlightSends = new Set<string>();

export function mergeOutbox(
	server: Message[],
	outbox: (CachedMessage | OutboxRecord)[],
	inFlight: ReadonlySet<string> = inFlightSends,
): CachedMessage[] {
	return [
		...server,
		...outbox.flatMap((record) => {
			const local = "request" in record ? record.message : record;
			if (server.some((item) => isReceiptFor(item, local))) return [];
			if ("request" in record) return [record.message];
			return [
				record.clientNonce && inFlight.has(record.clientNonce)
					? { ...record, pending: true, sendFailed: false }
					: { ...record, pending: false, sendFailed: true },
			];
		}),
	];
}

export function useConversations() {
	const api = useApi();
	return useQuery({ queryKey: keys.conversations.list(), queryFn: () => api.conversations(), staleTime: 60_000 });
}

export function useMessages(
	conversationId: string | null,
	refreshOnMount = false,
	observeWhile?: (history: InfiniteData<MessagePage> | undefined) => boolean,
) {
	const api = useApi();
	const client = useQueryClient();
	const personId = usePerson()?.id;
	useEffect(() => {
		if (!conversationId || !personId) return;
		let active = true;
		const generation = chatCacheGeneration();
		void listChatCache<OutboxRecord | CachedMessage>(outboxCacheKey(personId, conversationId))
			.then((outbox) => {
				if (!active || generation !== chatCacheGeneration()) return;
				for (const record of outbox) {
					if ("request" in record) showOutgoingMessage(client, record.message);
				}
			})
			.catch(() => {});
		return () => {
			active = false;
		};
	}, [client, conversationId, personId]);
	return useInfiniteQuery({
		queryKey: keys.messages.latest(conversationId ?? ""),
		queryFn: ({ pageParam, signal }) =>
			fetchHistoryPage(client, conversationId ?? "", pageParam, signal, async () => {
				const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
				const generation = chatCacheGeneration();
				const page = await readMessagePage(api, client, conversationId ?? "", pageParam, signal);
				signal.throwIfAborted();
				if (!owner || !conversationId) return page;
				// Older pages can contain the receipt too. The latest page already holds the local
				// rows, so only a matching attachment receipt needs a point lookup on older pages.
				const outbox = pageParam
					? (client
							.getQueryData<InfiniteData<MessagePage>>(keys.messages.latest(conversationId))
							?.pages[0]?.items.filter((item) => item.id.startsWith("temp_")) ?? [])
					: await listChatCache<CachedMessage | OutboxRecord>(outboxCacheKey(owner, conversationId)).catch(() => []);

				signal.throwIfAborted();
				const key = keys.messages.latest(conversationId);
				const query = client.getQueryCache().find({ queryKey: key, exact: true });
				const findMessage = (id: string) => {
					for (const cached of client.getQueryData<InfiniteData<MessagePage>>(key)?.pages ?? []) {
						const hit = cached.items.find((item) => item.id === id);
						if (hit) return hit;
					}
				};
				const active = () =>
					generation === chatCacheGeneration() && client.getQueryData<MeResponse>(keys.me())?.member.id === owner;
				for (const item of page.items) {
					if (!item.recalled || !active()) continue;
					const old = findMessage(item.id);
					if (old && !old.recalled && old.version <= item.version) updateMessage(client, item);
				}
				for (const record of outbox) {
					const local = "request" in record ? record.message : record;
					if (
						!local.clientNonce ||
						local.senderId !== owner ||
						local.senderKind !== "person" ||
						local.conversationId !== conversationId ||
						!active()
					)
						continue;
					const receipt = page.items.find((item) => isReceiptFor(item, local));
					if (!receipt) continue;
					const pendingKey = outboxCacheKey(owner, conversationId, local.clientNonce);
					if (receipt.attachments.length && !receipt.recalled) {
						const stored =
							"request" in record ? record : await readChatCache<OutboxRecord>(pendingKey).catch(() => undefined);
						signal.throwIfAborted();
						if (!active()) continue;
						const live = findMessage(receipt.id);
						if (stored && !live?.recalled && !(query && deletedMessageIds(query)?.has(receipt.id)))
							stageSentPreviews(owner, live && live.version > receipt.version ? live : receipt, stored);
					}
					void removeChatCache(pendingKey).catch(() => {});
				}
				return pageParam ? page : { ...page, items: mergeOutbox(page.items, outbox) };
			}),
		structuralSharing: shareMessageHistory,
		initialPageParam: undefined as string | undefined,
		getNextPageParam: ({ nextCursor }, _pages, _last, cursors) =>
			nextCursor && !cursors.includes(nextCursor) ? nextCursor : undefined,
		enabled: (query) => Boolean(conversationId) && (observeWhile?.(query.state.data) ?? true),
		staleTime: Infinity,
		refetchOnMount: refreshOnMount ? "always" : true,
		refetchOnWindowFocus: false,
		refetchOnReconnect: "always",
	});
}

export function useSendMessage(conversationId: string | null, personId: string | undefined) {
	const api = useApi();
	const client = useQueryClient();
	const outbox = chatOutbox(client, api);
	const generation = chatCacheGeneration();
	const mutation = useMutation({
		mutationKey: ["send-message", personId, conversationId, generation],
		// Direct answers expire. Never let Query pause and run them on reconnect.
		networkMode: "always",
		retry: false,
		mutationFn: async (body: SendInput) => {
			if (!conversationId || !personId) throw new Error("outbox_conversation_missing");
			return outbox.sendDirect(conversationId, personId, generation, body, inFlightSends);
		},
	});
	return {
		...mutation,
		// A quoted topic is a destination, not a second copy of a main-chat turn.
		sendToItem: async (itemId: string, body: SendInput, onDelivered?: () => void, mode?: "interrupted") => {
			if (!conversationId || !personId || generation !== chatCacheGeneration()) throw new Error("session_changed");
			const { conversation } = await api.openItemSession(itemId);
			if (generation !== chatCacheGeneration()) throw new Error("session_changed");
			if (
				!conversation?.id ||
				conversation.id === conversationId ||
				conversation.isPrimary ||
				conversation.closedReason ||
				conversation.kind !== "direct" ||
				conversation.visit ||
				!conversation.members.some((member) => member.memberId === personId && member.kind === "person")
			)
				throw new Error("item_conversation_unavailable");
			// The original message and recording are scoped to the main conversation.
			const { replyToId: _replyId, replyTo: _reply, recordingId: _recording, ...input } = body;
			if (mode || input.files?.length)
				return outbox.enqueue(conversation.id, personId, input, onDelivered, undefined, mode);
			await outbox.sendDirect(conversation.id, personId, generation, input, inFlightSends);
			onDelivered?.();
		},
		enqueueInterrupted: async (body: SendInput) => {
			if (!conversationId || !personId) throw new Error("outbox_conversation_missing");
			if (generation !== chatCacheGeneration()) throw new Error("session_changed");
			await outbox.enqueue(conversationId, personId, body, undefined, undefined, "interrupted");
		},
		enqueue: async (body: SendInput, onDelivered?: () => void, location?: ForegroundLocation) => {
			if (!conversationId || !personId) throw new Error("outbox_conversation_missing");
			if (generation !== chatCacheGeneration()) throw new Error("session_changed");
			await outbox.enqueue(conversationId, personId, body, onDelivered, location);
		},
		resolveQueued: (choice: Parameters<typeof outbox.resolve>[0], action: "continue" | "discard") =>
			conversationId === choice.conversation && personId === choice.owner && generation === choice.generation
				? outbox.resolve(choice, action)
				: Promise.resolve(false),
		retryQueued: (nonce: string, onDelivered?: () => void, onChoice?: Parameters<typeof outbox.retry>[4]) =>
			conversationId && personId && generation === chatCacheGeneration()
				? outbox.retry(conversationId, personId, nonce, onDelivered, onChoice)
				: Promise.resolve(false),
	};
}

export function useRunActions() {
	const api = useApi();
	const client = useQueryClient();
	return {
		retry: useMutation({
			networkMode: "always",
			retry: false,
			mutationFn: (target: string | { messageId: string; runId: string }) =>
				typeof target === "string"
					? api.retryMessage(target, crypto.randomUUID())
					: api.retryMessage(target.messageId, target.runId),
			onSuccess: (result) => {
				updateMessage(client, result.message);
			},
		}),
	};
}

export function useStopReply() {
	const api = useApi();
	const client = useQueryClient();
	return useMutation({
		mutationFn: ({ messageId }: { messageId: string; conversationId: string }) => api.stopMessage(messageId),
		onSuccess: (_, { conversationId }) => client.invalidateQueries({ queryKey: keys.messages.latest(conversationId) }),
	});
}

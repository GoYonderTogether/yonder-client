import { type InfiniteData, notifyManager, type Query, type QueryClient } from "@tanstack/react-query";
import { chatHistoryTimeOffset, isNewChatHistoryCutoff, mergeMessage } from "@yonder/chat-model";
import type {
	ChatHistoryCutoff,
	Conversation,
	MeetingRecord,
	MeResponse,
	Message,
	MessagePage,
	Run,
} from "@yonder/protocol";
import type { OutboxRecord } from "../hooks/chat-outbox.ts";
import { keys } from "../query/keys.ts";
import { discardOutgoingDraftRecords } from "../storage/chat-cache.ts";
import { discardMedia, type MediaResource } from "../storage/media-cache.ts";
import type { CachedMessage } from "./cached-message.ts";
import { stageSentPreviews } from "./sent-previews.ts";

type ConversationList = { items: Conversation[] };
// Scope deleted ids to the cached history's lifetime so delayed events cannot restore the row.
const deletedMessages = new WeakMap<Query, Set<string>>();

export function deletedMessageIds(query: Query): ReadonlySet<string> | undefined {
	return deletedMessages.get(query);
}

export function discardMessageMedia(
	client: QueryClient,
	messages: readonly Pick<Message, "attachments" | "meeting">[],
) {
	const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
	if (!owner) return;
	const resources: MediaResource[] = [];
	for (const message of messages) {
		for (const attachment of message.attachments) resources.push({ attachmentId: attachment.id });
		if (message.meeting) {
			const meetingId = message.meeting.id;
			const meeting = client.getQueryData<MeetingRecord>(keys.meetings.detail(meetingId));
			for (const photo of meeting?.photos ?? []) resources.push({ meetingId, photoId: photo.clientPhotoId });
			for (const part of meeting?.segments ?? []) resources.push({ meetingId, segmentIndex: part.index });
		}
	}
	discardMedia(owner, resources);
}

export function withFeedback(message: Message, value: Message["feedback"] | null): Message {
	const { feedback: _feedback, ...rest } = message;
	return value ? { ...rest, feedback: value } : rest;
}

// The first page changes on every streaming event. Older pages are immutable snapshots:
// cache a negative lookup only for their lifetime. A hit still requires the full receipt check.
const historyKeys = new WeakMap<Message[], Set<string>>();

function mayContain(items: Message[], pageIndex: number, id: string, nonce?: string | null) {
	if (pageIndex === 0) return true;
	let keys = historyKeys.get(items);
	if (!keys) {
		keys = new Set<string>();
		for (const item of items) {
			keys.add(item.id);
			if (item.clientNonce) keys.add(item.clientNonce);
		}
		historyKeys.set(items, keys);
	}
	return keys.has(id) || (!!nonce && keys.has(nonce));
}

export function editCachedMessage(
	client: QueryClient,
	conversationId: string,
	messageId: string,
	edit: (message: Message) => Message,
): Message | undefined {
	let previous: Message | undefined;
	client.setQueryData<InfiniteData<MessagePage>>(keys.messages.latest(conversationId), (current) => {
		if (!current) return current;
		const pages = current.pages.map((page, index) => {
			if (!mayContain(page.items, index, messageId)) return page;
			const items = page.items.map((item) => {
				if (item.id !== messageId) return item;
				previous ??= item;
				return edit(item);
			});
			return { ...page, items };
		});
		return previous ? { ...current, pages } : undefined;
	});
	return previous;
}

export function markUnavailableReply(message: Message, sourceId: string, kind: "recalled" | "missing"): Message {
	const reply = message.replyTo;
	if (!reply || reply.id !== sourceId) return message;
	return { ...message, replyTo: { id: reply.id, senderId: reply.senderId, snippet: "", [kind]: true } };
}

export function removeMessage(client: QueryClient, conversationId: string, messageId: string): Message | undefined {
	const historyKey = keys.messages.latest(conversationId);
	const query = client.getQueryCache().find({ queryKey: historyKey, exact: true });
	if (query) {
		const deleted = deletedMessages.get(query) ?? new Set<string>();
		deleted.add(messageId);
		deletedMessages.set(query, deleted);
	}

	let removed: Message | undefined;
	client.setQueryData<InfiniteData<MessagePage>>(historyKey, (current) => {
		if (!current) return current;
		return {
			...current,
			pages: current.pages.map((page) => ({
				...page,
				items: page.items.flatMap((item) => {
					if (item.id === messageId) {
						removed ??= item;
						return [];
					}
					return [markUnavailableReply(item, messageId, "missing")];
				}),
			})),
		};
	});

	const removedAt = removed?.createdAt;
	if (removed) discardMessageMedia(client, [removed]);
	client.setQueryData<ConversationList>(
		keys.conversations.list(),
		(current) =>
			current && {
				items: current.items.map((item) =>
					item.id === conversationId && removedAt && item.lastMessage?.createdAt === removedAt
						? { ...item, lastMessage: null }
						: item,
				),
			},
	);
	return removed;
}

function cachedConversation(client: QueryClient, id: string) {
	return client.getQueryData<ConversationList>(keys.conversations.list())?.items.find((item) => item.id === id);
}

export function discardQueuedOutgoingMessages(client: QueryClient, conversation: string, through?: string) {
	const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
	if (!owner) return;
	void discardOutgoingDraftRecords(owner, conversation, through).catch(() => {});
	const history = client.getQueryData<InfiniteData<MessagePage>>(keys.messages.latest(conversation));
	for (const page of history?.pages ?? []) {
		for (const message of page.items as CachedMessage[]) {
			if (message.queuedLocally && (!through || message.createdAt <= through))
				removeMessage(client, conversation, message.id);
		}
	}
}

export function applyChatHistoryClear(client: QueryClient, id: string, cutoff: ChatHistoryCutoff): void {
	const listKey = keys.conversations.list();
	const historyKey = keys.messages.latest(id);
	const conversation = cachedConversation(client, id);
	if (conversation && isNewChatHistoryCutoff(cutoff, conversation.historyClearedThrough)) {
		void client.cancelQueries({ queryKey: listKey });
		client.setQueryData<ConversationList>(
			listKey,
			(current) =>
				current && {
					items: current.items.map((item) => {
						if (item.id !== id) return item;
						const last = item.lastMessage?.createdAt;
						return {
							...item,
							historyClearedThrough: cutoff,
							...(!last || chatHistoryTimeOffset(last, cutoff) <= 0
								? { lastMessage: null, lastMessageAt: null, unreadCount: 0 }
								: {}),
						};
					}),
				},
		);
	}
	const current = client.getQueryData<InfiniteData<MessagePage>>(historyKey);
	if (!isNewChatHistoryCutoff(cutoff, current?.pages[0]?.historyClearedThrough)) return;
	const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
	const beforeCutoff = (message: CachedMessage) => chatHistoryTimeOffset(message.createdAt, cutoff) <= 0;
	const shouldKeep = (message: CachedMessage) =>
		(!message.queuedLocally && (message.pending || message.sendFailed)) || !beforeCutoff(message);
	if (owner) void discardOutgoingDraftRecords(owner, id, cutoff.createdAt).catch(() => {});
	discardMessageMedia(
		client,
		(current?.pages ?? []).flatMap((page) => page.items.filter((message) => !shouldKeep(message))),
	);
	void client.cancelQueries({ queryKey: historyKey });
	// TanStack cancellation restores the fetch-start snapshot; clear the latest realtime state instead.
	client.setQueryData<InfiniteData<MessagePage>>(historyKey, () => {
		if (!current) return current;
		const pages = current.pages.map((page) => {
			const items = page.items.filter(shouldKeep);
			return {
				...page,
				items,
				historyClearedThrough: cutoff,
				...(items.length < page.items.length ? { nextCursor: null, hasMore: false } : {}),
			};
		});
		const end = pages.findIndex((page) => !page.hasMore);
		return end < 0
			? { ...current, pages }
			: { pages: pages.slice(0, end + 1), pageParams: current.pageParams.slice(0, end + 1) };
	});
	void client.invalidateQueries({ queryKey: historyKey });
}

/** A nonce links a local row to its own receipt. Persisted rows have independent server ids. */
export function isReceiptFor(receipt: Message, local: Message): boolean {
	return (
		!!receipt.clientNonce &&
		receipt.clientNonce === local.clientNonce &&
		receipt.conversationId === local.conversationId &&
		receipt.senderKind === local.senderKind &&
		receipt.senderId === local.senderId &&
		local.id.startsWith("temp_") &&
		!receipt.id.startsWith("temp_")
	);
}

/** Keep one message per server id (or client nonce while a send is being confirmed). */
export function updateMessage(client: QueryClient, message: CachedMessage, submitted?: OutboxRecord): void {
	// History and the list preview share a message. Notify their React subscribers in one turn.
	notifyManager.batch(() => writeMessage(client, message, submitted));
}

function writeMessage(client: QueryClient, message: CachedMessage, submitted?: OutboxRecord): void {
	const queryKey = keys.messages.latest(message.conversationId);
	const query = client.getQueryCache().find({ queryKey, exact: true });
	if (query && deletedMessages.get(query)?.has(message.id)) return;
	const history = client.getQueryData<InfiniteData<MessagePage>>(queryKey);
	let previous: Message | undefined;
	for (const [index, page] of history?.pages.entries() ?? []) {
		if (!mayContain(page.items, index, message.id)) continue;
		previous = page.items.find((item) => item.id === message.id);
		if (previous) break;
	}
	if (previous && (previous.version > message.version || (previous.recalled && !message.recalled))) return;
	const cutoff = history?.pages[0]?.historyClearedThrough;
	const listedCutoff = cachedConversation(client, message.conversationId)?.historyClearedThrough;
	const latest = listedCutoff && isNewChatHistoryCutoff(listedCutoff, cutoff) ? listedCutoff : cutoff;
	if (latest && !message.pending && !message.sendFailed) {
		const time = chatHistoryTimeOffset(message.createdAt, latest);
		if (time <= 0 && message.clientNonce)
			client.setQueryData<InfiniteData<MessagePage>>(
				queryKey,
				(current) =>
					current && {
						...current,
						pages: current.pages.map((page) => ({
							...page,
							items: page.items.filter((item) => !isReceiptFor(message, item)),
						})),
					},
			);
		if (time === 0 && message.id !== latest.messageId) {
			void client.invalidateQueries({ queryKey });
			void client.invalidateQueries({ queryKey: keys.conversations.list() });
		}
		if (time <= 0) return;
	}
	if (
		message.clientNonce &&
		message.attachments.length &&
		!message.id.startsWith("temp_") &&
		(submitted || !previous)
	) {
		const owner = client.getQueryData<MeResponse>(keys.me())?.member.id;
		if (owner) stageSentPreviews(owner, message, submitted);
	}
	client.setQueryData<InfiniteData<MessagePage>>(queryKey, (current) => {
		// Do not create an incomplete history cache for a conversation that is not open.
		if (!current) return current;
		const pages = current.pages.slice();
		let found = false;
		if (previous || message.clientNonce || message.recalled) {
			for (const [index, page] of current.pages.entries()) {
				// A recall also redacts quotes in pages that do not contain the source message.
				if (!message.recalled && !mayContain(page.items, index, message.id, message.clientNonce)) continue;
				const items = page.items.map((old) => {
					if (isReceiptFor(old, message)) {
						found = true;
						return old;
					}
					if (old.id !== message.id && !isReceiptFor(message, old))
						return message.recalled ? markUnavailableReply(old, message.id, "recalled") : old;
					found = true;
					return mergeMessage(old, message);
				});
				pages[index] = { ...page, items };
			}
		}
		const first = pages[0];
		if (!found && first) pages[0] = { ...first, items: [...first.items, message] };
		return { ...current, pages };
	});

	if (previous && message.recalled && !previous.recalled) discardMessageMedia(client, [previous]);
	if (message.pending || message.sendFailed) return;
	// A group lifecycle message has no body but still belongs in the list preview: the row renders it
	// from `system` in the reader's language (19 第三节).
	const isSystem = message.type === "system";
	if (!isSystem && !message.recalled && !message.voice && !message.meeting && !message.body?.trim()) return;
	// A reply in a hidden conversation (清空历史) brings the conversation list back in step, so the row
	// does not keep showing an older preview than the message that just landed.
	const conversation = cachedConversation(client, message.conversationId);
	const listKey = keys.conversations.list();
	if (message.recalled && conversation?.lastMessage?.createdAt === message.createdAt)
		void client.cancelQueries({ queryKey: listKey });
	if (!message.streaming && conversation?.hiddenFromMessages) void client.invalidateQueries({ queryKey: listKey });
	client.setQueryData<ConversationList>(listKey, (current) => {
		if (!current) return current;
		return {
			items: current.items.map((conversation) => {
				if (
					conversation.id !== message.conversationId ||
					(conversation.lastMessage?.createdAt && conversation.lastMessage.createdAt > message.createdAt)
				)
					return conversation;
				return {
					...conversation,
					lastMessageAt: message.createdAt,
					lastMessage: {
						body: message.body,
						...(!message.recalled && message.delegatedByBot ? { delegatedByBot: message.delegatedByBot } : {}),
						...(!message.recalled && !message.streaming && message.briefSummary
							? { briefSummary: message.briefSummary }
							: {}),
						senderKind: message.senderKind,
						createdAt: message.createdAt,
						type: message.type,
						...(message.system ? { system: message.system } : {}),
						...(!message.recalled && message.voice ? { voice: message.voice } : {}),
						...(!message.recalled && message.meeting ? { recordingNote: true } : {}),
					},
				};
			}),
		};
	});
}

export function updateRun(client: QueryClient, run: Run): void {
	editCachedMessage(client, run.conversationId, run.messageId, (message) => ({
		...message,
		run: {
			...run,
			...(run.activity || message.run?.id !== run.id || !message.run.activity
				? {}
				: { activity: message.run.activity }),
		},
	}));
}

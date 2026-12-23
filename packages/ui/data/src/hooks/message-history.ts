import { type InfiniteData, type Query, type QueryClient, replaceEqualDeep } from "@tanstack/react-query";
import { chatHistoryTimeOffset, isNewChatHistoryCutoff, mergeMessage } from "@yonder/chat-model";
import type { ChatHistoryCutoff, MessagePage } from "@yonder/protocol";
import { keys } from "../query/keys.ts";
import type { CachedMessage } from "../realtime/cached-message.ts";
import { deletedMessageIds, isReceiptFor, markUnavailableReply, withFeedback } from "../realtime/message-cache.ts";

type History = InfiniteData<MessagePage, string | undefined>;
type Request = { before: History | undefined; query: Query };
const fetchedPages = new WeakMap<MessagePage, Request>();

/** Mark network pages, not local writes. TanStack commits the entire InfiniteData only after all pages resolve. */
export async function fetchHistoryPage(
	client: QueryClient,
	conversationId: string,
	cursor: string | undefined,
	signal: AbortSignal,
	load: () => Promise<MessagePage>,
): Promise<MessagePage> {
	const key = keys.messages.latest(conversationId);
	const query = client.getQueryCache().find({ queryKey: key, exact: true });
	const before = client.getQueryData<History>(key);
	const page = { ...(await load()) };
	signal.throwIfAborted();
	if (!query) return page;
	const request = { before, query };
	// Publish just the latest changes while TanStack refreshes the remaining pages. Keep the
	// loaded rows and cursors together until the replacement pagination window is complete.
	if (!cursor && page.nextCursor && before && before.pages.length > 1) {
		client.setQueryData<History>(
			key,
			(current) => current && mergeHistory(current, { pages: [page], pageParams: [undefined] }, 0, request, true),
		);
	}
	fetchedPages.set(page, request);
	return page;
}

function indexMessages(pages: readonly MessagePage[] = []) {
	const ids = new Map<string, CachedMessage>();
	const receipts = new Map<string, CachedMessage[]>();
	for (const page of pages) {
		for (const item of page.items) {
			ids.set(item.id, item);
			if (!item.clientNonce || item.id.startsWith("temp_")) continue;
			const matches = receipts.get(item.clientNonce);
			if (matches) matches.push(item);
			else receipts.set(item.clientNonce, [item]);
		}
	}
	const receiptFor = (item: CachedMessage) =>
		item.clientNonce && item.id.startsWith("temp_")
			? receipts.get(item.clientNonce)?.find((candidate) => isReceiptFor(candidate, item))
			: undefined;
	return { ids, receiptFor, find: (item: CachedMessage) => receiptFor(item) ?? ids.get(item.id) };
}

function newestCutoff(pages: MessagePage[]): ChatHistoryCutoff | undefined {
	return pages.reduce<ChatHistoryCutoff | undefined>(
		(latest, { historyClearedThrough: cutoff }) => (cutoff && isNewChatHistoryCutoff(cutoff, latest) ? cutoff : latest),
		undefined,
	);
}

export function shareMessageHistory(oldData: unknown, newData: unknown): unknown {
	const current = oldData as History | undefined;
	const incoming = newData as History;
	const first = incoming.pages.find((page) => fetchedPages.has(page));
	if (!first) return replaceEqualDeep(current, incoming);

	const fetched = incoming.pages.indexOf(first);
	const request = fetchedPages.get(first);
	for (const page of incoming.pages) fetchedPages.delete(page);
	if (!request) return incoming;
	return mergeHistory(current, incoming, fetched, request);
}

function mergeHistory(
	current: History | undefined,
	incoming: History,
	fetched: number,
	{ before, query }: Request,
	preview = false,
): History {
	const deleted = deletedMessageIds(query);
	if (!current && !deleted?.size) return incoming;
	current ??= { pages: [], pageParams: [] };

	const currentCutoff = newestCutoff(current.pages);
	const incomingCutoff = newestCutoff(incoming.pages);
	// A pre-clear request has stale rows and cursors. The clear path already requests fresh history.
	if (currentCutoff && isNewChatHistoryCutoff(currentCutoff, incomingCutoff)) return current;

	const original = indexMessages(before?.pages);
	const live = indexMessages(current.pages);
	const network = indexMessages(incoming.pages.slice(fetched));
	const ids = new Set<string>();
	const remember = (item: CachedMessage) => {
		if (deleted?.has(item.id) || ids.has(item.id) || network.receiptFor(item)) return false;
		ids.add(item.id);
		return true;
	};
	const keepAfterClear = (item: CachedMessage) =>
		!incomingCutoff ||
		(!item.queuedLocally && (item.pending || item.sendFailed)) ||
		chatHistoryTimeOffset(item.createdAt, incomingCutoff) > 0;
	const reconcile = (item: CachedMessage, latest: CachedMessage | undefined) => {
		if (!latest) return item;
		if (item.id.startsWith("temp_"))
			return latest.id.startsWith("temp_") && latest === original.find(latest) ? item : latest;
		let merged = latest.recalled && !item.recalled ? latest : mergeMessage(latest, item);
		const originalMessage = original.find(latest);
		// Feedback is viewer state and can change at the same message version.
		if (originalMessage && latest.version >= item.version && latest.feedback !== originalMessage.feedback)
			merged = withFeedback(merged, latest.feedback);
		const updatedReply = latest.replyTo;
		if ((updatedReply?.recalled || updatedReply?.missing) && updatedReply.id === merged.replyTo?.id) {
			merged = { ...merged, replyTo: updatedReply };
		}
		// A run-only event does not bump the message version. Keep a live run changed during this request.
		if (
			latest.run &&
			latest.run !== originalMessage?.run &&
			latest.version >= item.version &&
			(!item.run || latest.run.id === item.run.id)
		) {
			return { ...merged, run: latest.run };
		}
		return merged;
	};
	// Without an overlap, keeping the old last cursor would skip the gap on a failed refresh.
	// Only rows from before the request can establish continuity, never a concurrent replay.
	const keepWindow =
		preview &&
		!(incomingCutoff && isNewChatHistoryCutoff(incomingCutoff, currentCutoff)) &&
		incoming.pages[0]?.items.some((item) => !item.id.startsWith("temp_") && original.ids.has(item.id));
	const history = keepWindow ? current : incoming;
	const pages = history.pages.map((page, index) => {
		// Loading older history must use the current contents of pages TanStack copied before awaiting HTTP.
		const copied = keepWindow || index < fetched;
		if (copied && !keepWindow) {
			const currentIndex = current.pageParams.indexOf(incoming.pageParams[index]);
			if (currentIndex >= 0) page = current.pages[currentIndex] ?? page;
		}
		const items = page.items.map((item) => {
			if (!copied) return reconcile(item, live.find(item));
			const fetchedItem = network.find(item);
			return fetchedItem ? reconcile(fetchedItem, item) : item;
		});
		const needsCutoff = incomingCutoff && isNewChatHistoryCutoff(incomingCutoff, page.historyClearedThrough);
		return { ...page, items: items.filter((item) => (!needsCutoff || keepAfterClear(item)) && remember(item)) };
	});
	if (keepWindow) {
		for (const item of network.ids.values()) {
			if (remember(item)) pages[0]?.items.push(item);
		}
	} else if (fetched === 0) {
		// Keep rows delivered after the refresh began; do not union old snapshots into the new pagination window.
		for (const item of live.ids.values()) {
			if (item !== original.find(item) && keepAfterClear(item) && remember(item)) pages[0]?.items.push(item);
		}
	}
	// A delayed page can introduce a quote that was not in cache when its source disappeared.
	for (const page of pages) {
		page.items = page.items.map((item) => {
			const source = item.replyTo?.id;
			if (!source) return item;
			if (deleted?.has(source)) return markUnavailableReply(item, source, "missing");
			if (live.ids.get(source)?.recalled || network.ids.get(source)?.recalled)
				return markUnavailableReply(item, source, "recalled");
			return item;
		});
	}
	return replaceEqualDeep(current, { ...history, pages });
}

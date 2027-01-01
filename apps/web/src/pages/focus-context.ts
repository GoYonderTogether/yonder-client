import type { Conversation } from "@yonder/protocol";
import type { CachedMessage, useMessages } from "@yonder/ui-data";
import { useEffect, useMemo, useRef } from "react";
import { type FocusedChat, focusAnchor, hasLegacyTaskNotice, type ItemFocus, relatedMessages } from "./item-focus.ts";

// The first page is already displayed by the main chat. Two more pages are enough
// to bridge recent items without silently walking years of conversation history.
const AUTO_PAGE_LIMIT = 3;
type History = Pick<
	ReturnType<typeof useMessages>,
	"data" | "hasNextPage" | "isFetching" | "isError" | "isPlaceholderData" | "fetchNextPage"
>;

function visibleHistory(rows: readonly CachedMessage[]) {
	const byId = new Map(rows.map((message) => [message.id, message]));
	return [...byId.values()]
		.filter(
			(message) =>
				message.type === "text" &&
				!message.recalled &&
				!message.pending &&
				!message.sendFailed &&
				!message.id.startsWith("temp_") &&
				(message.body?.trim() || message.attachments.length || message.voice),
		)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function useFocusedChat(
	focus: ItemFocus | undefined,
	target: Conversation | undefined,
	history: History,
): FocusedChat | undefined {
	const item = focus?.item;
	const conversationId =
		item &&
		item.id === focus?.id &&
		target?.kind === "direct" &&
		!target.visit &&
		target.members.some((member) => member.kind === "bot" && member.memberId === item.botMemberId)
			? target.id
			: undefined;
	const pages = conversationId && !history.isPlaceholderData ? history.data?.pages : undefined;
	const pageCount = pages?.length ?? 0;
	const key = conversationId && item ? `${conversationId}:${item.id}` : null;
	// A manual expansion may reveal other references to this item. Keep the original
	// reply scope and its live first page. Recalls still take precedence at every depth.
	const initial = useRef<{ key: string; count: number } | null>(null);
	useEffect(() => {
		if (!key || !pageCount) initial.current = null;
		else if (initial.current?.key !== key) initial.current = { key, count: pageCount };
	}, [key, pageCount]);
	const base = initial.current?.key === key ? initial.current.count : pageCount;
	const { messages, context, legacyNotice } = useMemo(() => {
		if (!conversationId || !item) return { messages: [], context: [], legacyNotice: false };
		const current: CachedMessage[] = [];
		const source: CachedMessage[] = [];
		for (let i = (pages?.length ?? 0) - 1; i >= 0; i--) {
			for (const message of pages?.[i]?.items ?? []) {
				if (message.conversationId !== conversationId) continue;
				current.push(message);
				if (i < base || message.recalled) source.push(message);
			}
		}
		return {
			messages: relatedMessages(item, source),
			context: visibleHistory(current),
			legacyNotice: hasLegacyTaskNotice(item, source),
		};
	}, [conversationId, item, pages, base]);
	const first = messages[0];
	const { fetchNextPage, hasNextPage, isFetching, isError } = history;
	const needsEarlier = first && (!context[0] || context[0].createdAt >= first.createdAt);
	useEffect(() => {
		if (needsEarlier && pageCount > 0 && pageCount < AUTO_PAGE_LIMIT && hasNextPage && !isFetching && !isError)
			void fetchNextPage({ cancelRefetch: false });
	}, [needsEarlier, hasNextPage, isFetching, isError, fetchNextPage, pageCount]);
	if (!focus) return;
	return {
		...focus,
		messages,
		legacyNotice,
		anchor: item && target && conversationId ? focusAnchor(item, target, messages) : undefined,
		...(first && conversationId
			? {
					context: {
						messages: context,
						hasEarlier: Boolean(hasNextPage),
						loading: Boolean(isFetching),
						...(hasNextPage && !isFetching ? { loadEarlier: () => void fetchNextPage({ cancelRefetch: false }) } : {}),
					},
				}
			: {}),
	};
}

import { skipToken, useQuery } from "@tanstack/react-query";
import type { MessagePersonReferences } from "@yonder/protocol";
import { useMemo } from "react";
import { keys } from "../query/keys.ts";
import { useApi } from "../query/provider.tsx";
import type { CachedMessage } from "./chat.ts";

const EMPTY_MAP: ReadonlyMap<string, MessagePersonReferences> = new Map();

/** Reads owner-private person references for visible text messages in the owner's main Bot chat. */
export function useConversationPersonReferences(
	conversationId: string | undefined,
	messages: readonly CachedMessage[],
	enabled: boolean,
): ReadonlyMap<string, MessagePersonReferences> {
	const api = useApi();
	const targets = useMemo(() => {
		if (!enabled || !conversationId) return [];
		return messages.filter((m) => m.type === "text" && !m.streaming && Boolean(m.body) && m.id.startsWith("msg_"));
	}, [conversationId, enabled, messages]);
	const requestKey = useMemo(() => targets.map((m) => `${m.id}:${m.version}`).join("|"), [targets]);
	const messageIds = useMemo(() => targets.map((m) => m.id), [targets]);
	const query = useQuery({
		queryKey: keys.messages.personReferences(conversationId ?? "", requestKey),
		queryFn:
			enabled && conversationId && messageIds.length > 0
				? ({ signal }) => api.conversationPersonReferences(conversationId, messageIds, signal)
				: skipToken,
		staleTime: 30_000,
	});
	return useMemo(() => {
		const items = query.data?.items;
		if (!items?.length) return EMPTY_MAP;
		const map = new Map<string, MessagePersonReferences>();
		for (const item of items) map.set(item.messageId, item);
		return map;
	}, [query.data]);
}

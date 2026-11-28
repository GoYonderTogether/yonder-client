import Taro, { useDidHide, useDidShow } from "@tarojs/taro";
import { newestReadableMessage } from "@yonder/chat-model";
import type { Message } from "@yonder/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/runtime";

export function useVisibleRead(
	conversationId: string,
	personId: string | undefined,
	items: readonly Message[],
	readingLatest: boolean,
) {
	const [visible, setVisible] = useState(false);
	const showing = useRef(false);
	const [scrollRevision, setScrollRevision] = useState(0);
	const sent = useRef<{ latest?: string; pending: Set<string> }>({ pending: new Set() });
	useDidShow(() => {
		showing.current = true;
		setVisible(true);
	});
	useDidHide(() => {
		showing.current = false;
		setVisible(false);
	});
	const messageId = useMemo(
		() => (visible && personId ? newestReadableMessage(items, personId, { agentCards: true }) : undefined),
		[visible, personId, items],
	);
	const scope = conversationId && personId && messageId ? `${personId}:${conversationId}:${messageId}` : undefined;
	const markRead = useCallback(() => {
		if (!showing.current || !scope || !messageId) return;
		const state = sent.current;
		if (state.latest === scope || state.pending.has(scope)) return;
		state.latest = scope;
		state.pending.add(scope);
		void api
			.markConversationRead(conversationId, messageId)
			.catch(() => {
				if (state.latest === scope) state.latest = undefined;
			})
			.finally(() => state.pending.delete(scope));
	}, [conversationId, messageId, scope]);
	useEffect(() => {
		void scrollRevision;
		if (!readingLatest || !scope || sent.current.latest === scope) return;
		let active = true;
		Taro.nextTick(() => {
			const query = Taro.createSelectorQuery();
			query.select(".mini-message-list").boundingClientRect();
			query.select("#message-end").boundingClientRect();
			query.exec(([viewport, end]) => {
				if (
					!active ||
					!showing.current ||
					!viewport?.height ||
					!end ||
					end.top < viewport.top ||
					end.bottom > viewport.bottom + 2
				)
					return;
				markRead();
			});
		});
		return () => {
			active = false;
		};
	}, [markRead, readingLatest, scope, scrollRevision]);
	return { markRead, reportEnd: () => setScrollRevision((revision) => revision + 1) };
}

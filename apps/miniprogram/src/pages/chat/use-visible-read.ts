import { useDidHide, useDidShow } from "@tarojs/taro";
import { messageToMarkRead } from "@yonder/chat-model";
import type { Message } from "@yonder/protocol";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/runtime";

/**
 * A chat page that is in front reads its conversation up to the newest message wherever the reader
 * has scrolled: the same rule as the web (`messageToMarkRead`). A page still loading never reads.
 */
export function useVisibleRead(
	conversationId: string,
	personId: string | undefined,
	items: readonly Message[],
	state: { loaded: boolean; unread: boolean },
) {
	const [foreground, setForeground] = useState(false);
	const ack = useRef<string>();
	useDidShow(() => setForeground(true));
	useDidHide(() => setForeground(false));
	const messageId = messageToMarkRead({
		active: true,
		foreground,
		...state,
		personId,
		items,
		support: { agentCards: true, miniProgram: true },
	});
	useEffect(() => {
		if (!conversationId || !personId || !messageId) return;
		const scope = `${personId}:${conversationId}:${messageId}`;
		if (scope === ack.current) return;
		let active = true;
		void api
			.markConversationRead(conversationId, messageId)
			.then(() => {
				if (active) ack.current = scope;
			})
			.catch(() => {});
		return () => {
			active = false;
		};
	}, [conversationId, personId, messageId]);
}

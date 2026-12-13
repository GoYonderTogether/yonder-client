import type { Message, Run } from "@yonder/protocol";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ListeningConversationContext } from "../app/pending-recordings.ts";
import type { BotAction } from "./bot-motion.tsx";

export interface BotActivity {
	status: "processing" | "typing" | undefined;
	run: Run | undefined;
	items: readonly Pick<Message, "id" | "run">[] | undefined;
	visible: boolean;
}

/** Only acknowledge a reply that was running on screen and then explicitly completed. */
export function useBotAction(conversationId: string, { status, run, items, visible }: BotActivity): BotAction {
	const listening = useContext(ListeningConversationContext) === conversationId;
	const previous = useRef<Run | undefined>(undefined);
	const [done, setDone] = useState<string>();
	const running = visible && !listening && run?.status === "running" ? run : undefined;
	useLayoutEffect(() => {
		const last = previous.current;
		previous.current = running;
		if (!visible || listening || run || status) {
			if (done) setDone(undefined);
		} else if (last?.conversationId === conversationId) {
			const settled = items?.find(({ id }) => id === last.messageId)?.run;
			if (settled?.id === last.id && settled.status === "completed") setDone(conversationId);
		}
	}, [visible, listening, run, status, conversationId, running, items, done]);
	useEffect(() => {
		if (!done) return;
		const timer = setTimeout(() => setDone(undefined), 1600);
		return () => clearTimeout(timer);
	}, [done]);
	if (listening) return "listening";
	if (status === "typing") return "typing";
	if (status === "processing" || run?.status === "running") return "working";
	if (run?.status === "queued") return "waiting";
	return done === conversationId ? "done" : "idle";
}

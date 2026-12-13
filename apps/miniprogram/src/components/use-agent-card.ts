import { choiceCardView } from "@yonder/chat-model";
import type { AgentCard } from "@yonder/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { newerCard } from "../lib/agent-card-view";
import { api, subscribeEvents, useRealtimeRevision } from "../lib/runtime";
import { errorText } from "./ui";

/** Mounted once per signed-in owner and card. Older fetches cannot undo an answer from another device. */
export function useAgentCard(id: string) {
	const revision = useRealtimeRevision();
	const [card, setCard] = useState<AgentCard | null>(null);
	const [error, setError] = useState("");
	const [failure, setFailure] = useState<{ version: number; conflict: boolean }>();
	const [pending, setPending] = useState<string | null>(null);
	const lock = useRef(false);
	const receive = useCallback(
		(value: AgentCard) => {
			if (value.id !== id) return;
			setCard((current) => newerCard(current, value));
			setError("");
		},
		[id],
	);

	const fail = useCallback((cause: unknown) => {
		const status = (cause as { status?: number })?.status;
		if (status && [401, 403, 404].includes(status)) {
			setCard(null);
			setError("");
		} else setError(errorText(cause));
	}, []);

	const reload = useCallback(() => api.agentCard(id).then(receive, fail), [id, receive, fail]);
	useEffect(() => {
		if (revision >= 0) void reload();
	}, [reload, revision]);
	useEffect(
		() =>
			subscribeEvents((event) => {
				if (event.type === "agent-card.updated") receive(event.card);
			}),
		[receive],
	);

	async function act(actionId: string) {
		if (lock.current || !card || !choiceCardView(card, !error)?.canChoose(actionId)) return;
		lock.current = true;
		setFailure(undefined);
		setPending(actionId);
		try {
			const result = await api.actOnAgentCard(id, { actionId, version: card.version });
			receive(result.card);
		} catch (cause) {
			const status = (cause as { status?: number })?.status;
			if (status && [401, 403, 404].includes(status)) fail(cause);
			else {
				// Resolve conflicts and lost replies by reading, never by replaying a decision.
				setFailure({ version: card.version, conflict: status === 409 });
				await reload();
			}
		} finally {
			lock.current = false;
			setPending(null);
		}
	}
	const failed = card?.state === "open" && failure?.version === card.version;
	return { card, error, failed, stale: failed && failure?.conflict, pending, reload, act };
}

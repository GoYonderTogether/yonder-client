import type { LocalTaskResultRequest, MeResponse } from "@yonder/protocol";
import { keys, type SessionSummary, useApi, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { useState } from "react";
import type { LocalFilesContext } from "./local-files.ts";
import type { LocalTask, LocalTaskHistory } from "./local-task-history.ts";

function excerpt(text: string, limit: number) {
	const chars = Array.from(text);
	if (chars.length <= limit) return text;
	const marker = "\n[…omitted…]\n";
	const keep = limit - marker.length;
	return chars.slice(0, Math.ceil(keep / 2)).join("") + marker + chars.slice(-Math.floor(keep / 2)).join("");
}

export function localTaskResult(context: LocalFilesContext, task: LocalTask): LocalTaskResultRequest | undefined {
	const first = task.messages[0];
	const latest = task.messages.at(-2);
	const reply = task.messages.at(-1);
	if (
		task.shareWithBot !== true ||
		first?.role !== "user" ||
		latest?.role !== "user" ||
		reply?.role !== "assistant" ||
		!reply.completedWith ||
		reply.shared
	)
		return;
	return {
		ownerId: context.ownerId,
		sessionId: context.sessionId,
		deviceId: context.deviceId,
		taskId: task.id,
		resultId: reply.id,
		turn: task.messages.length,
		model: excerpt(reply.completedWith, 200),
		request: excerpt(first.content, 4000),
		...(latest.content !== first.content ? { latestRequest: excerpt(latest.content, 4000) } : {}),
		result: excerpt(reply.content, 20000),
	};
}

/** A local run can finish after navigation or a new login. Read the current grant and identity at send time. */
export function useLocalTaskResult(context: LocalFilesContext, history: LocalTaskHistory, id: string) {
	const api = useApi();
	const query = useDataQueryClient();
	const [sending, setSending] = useState<string>();
	async function share(resultId: string) {
		const task = history.snapshot().find((item) => item.id === id);
		const body = task && localTaskResult(context, task);
		if (!body || body.resultId !== resultId) return;
		const session = query
			.getQueryData<{ items: SessionSummary[] }>(keys.sessions())
			?.items.find((item) => item.current);
		if (
			useSessionStore.getState().status !== "signed-in" ||
			query.getQueryData<MeResponse>(keys.me())?.member.id !== context.ownerId ||
			session?.id !== context.sessionId ||
			session.deviceId !== context.deviceId
		)
			return;
		setSending(resultId);
		try {
			const response = await api.shareLocalTaskResult(body);
			if (response.ok === true)
				history.update(id, (current) => {
					const latest = current?.messages.at(-1);
					if (!current || latest?.id !== resultId) return current;
					return { ...current, messages: [...current.messages.slice(0, -1), { ...latest, shared: true }] };
				});
		} catch {
			// A completed reply with no acknowledgement keeps its retry affordance, including after restart.
		} finally {
			setSending((pending) => (pending === resultId ? undefined : pending));
		}
	}
	return { share, sending };
}

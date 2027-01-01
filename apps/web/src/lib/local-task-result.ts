import type { LocalTaskResultRequest, MeResponse } from "@yonder/protocol";
import { keys, type SessionSummary, useApi, useDataQueryClient, useSessionStore } from "@yonder/ui-data";
import { useSyncExternalStore } from "react";
import type { LocalFilesContext } from "./local-files.ts";
import { type LocalTask, type LocalTaskHistory, notifyLocalTasks, subscribeLocalTasks } from "./local-task-history.ts";

export function localTaskResult(context: LocalFilesContext, task: LocalTask): LocalTaskResultRequest | undefined {
	const first = task.messages[0];
	const latest = task.messages.at(-2);
	const reply = task.messages.at(-1);
	if (
		task.shareWithBot === false ||
		first?.role !== "user" ||
		latest?.role !== "user" ||
		reply?.role !== "assistant" ||
		!reply.completedWith ||
		reply.shared
	)
		return;
	const originalLengths: NonNullable<LocalTaskResultRequest["originalLengths"]> = {};
	function excerpt(field: keyof typeof originalLengths, text: string, limit: number) {
		const chars = Array.from(text);
		if (chars.length <= limit) return text;
		originalLengths[field] = chars.length;
		const marker = "\n[…omitted…]\n";
		const keep = limit - marker.length;
		return chars.slice(0, Math.ceil(keep / 2)).join("") + marker + chars.slice(-Math.floor(keep / 2)).join("");
	}
	return {
		ownerId: context.ownerId,
		sessionId: context.sessionId,
		deviceId: context.deviceId,
		taskId: task.id,
		resultId: reply.id,
		turn: task.messages.length,
		model: excerpt("model", reply.completedWith, 200),
		request: excerpt("request", first.content, 4000),
		...(latest.content !== first.content ? { latestRequest: excerpt("latestRequest", latest.content, 4000) } : {}),
		result: excerpt("result", reply.content, 20000),
		originalLengths,
	};
}

// The composer may unmount before the task viewer mounts.
const inFlight = new Map<string, string>();
const keyFor = (context: LocalFilesContext, id: string) =>
	JSON.stringify([context.ownerId, context.deviceId, context.sessionId, id]);

/** A local run can finish after navigation or a new login. Check the current identity at send time. */
export function useLocalTaskResult(context: LocalFilesContext | null, history: LocalTaskHistory | null, id?: string) {
	const api = useApi();
	const query = useDataQueryClient();
	const sending = useSyncExternalStore(
		subscribeLocalTasks,
		() => (context && id ? inFlight.get(keyFor(context, id)) : undefined),
		() => undefined,
	);
	async function share(resultId: string, taskId = id) {
		if (!context || !history || !taskId) return;
		const task = history.snapshot().find((item) => item.id === taskId);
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
		const key = keyFor(context, taskId);
		if (inFlight.get(key) === resultId) return;
		inFlight.set(key, resultId);
		notifyLocalTasks();
		try {
			const response = await api.shareLocalTaskResult(body);
			if (response.ok === true)
				history.update(taskId, (current) => {
					const latest = current?.messages.at(-1);
					if (!current || latest?.id !== resultId) return current;
					return { ...current, messages: [...current.messages.slice(0, -1), { ...latest, shared: true }] };
				});
		} catch {
			// A completed reply with no acknowledgement keeps its retry affordance, including after restart.
		} finally {
			if (inFlight.get(key) === resultId) {
				inFlight.delete(key);
				notifyLocalTasks();
			}
		}
	}
	return { share, sending };
}

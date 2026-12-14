import { useSyncExternalStore } from "react";
import { notifyChatGptProviderChanged } from "./chatgpt-provider-native.ts";
import { waitForDeviceModelScope } from "./device-model-runtime.tsx";
import type { LocalChatGptChoice } from "./local-chatgpt-choices.ts";
import type { LocalFilesContext } from "./local-files.ts";
import type { LocalMessage, LocalTask, LocalTaskHistory } from "./local-task-history.ts";

type Request = {
	inProgress: true;
	scope: string;
	id: string;
	requestId: string;
	title: string;
	stopping: boolean;
	text: string;
	stop: (() => Promise<boolean>) | undefined;
	error?: string;
};

type Activity = Request | { inProgress: false; error: string };
const activity = new Map<string, Activity>();
const listeners = new Set<() => void>();
const promptLimit = 32 * 1024;
const historyLimit = 192 * 1024;
const encoder = new TextEncoder();
const scopeId = ({ ownerId, deviceId, sessionId }: LocalFilesContext) => `${ownerId}:${deviceId}:${sessionId}`;
const keyFor = (context: LocalFilesContext, id: string) => JSON.stringify([scopeId(context), id]);

function setActivity(key: string, next?: Activity) {
	if (next) activity.set(key, next);
	else activity.delete(key);
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => void listeners.delete(listener);
}

function requestHistory(messages: LocalMessage[]) {
	const tail: LocalMessage[] = [];
	let bytes = 0;
	for (const message of messages.slice(-64).reverse()) {
		bytes += encoder.encode(message.content).length;
		if (bytes > historyLimit) break;
		tail.push(message);
	}
	return tail.reverse().map(({ role, content }) => ({ role, content }));
}

export function useLocalTaskActivity(context: LocalFilesContext, id: string) {
	const key = keyFor(context, id);
	return useSyncExternalStore(
		subscribe,
		() => activity.get(key),
		() => undefined,
	);
}

export function clearLocalTaskActivity(context: LocalFilesContext, id: string) {
	setActivity(keyFor(context, id));
}

export async function stopLocalTask(context: LocalFilesContext, id: string) {
	const key = keyFor(context, id);
	const current = activity.get(key);
	if (!current?.inProgress || current.stopping) return;
	setActivity(key, { ...current, stopping: true });
	await current.stop?.().catch(() => false);
}

export function localTasksForUpdate(context: LocalFilesContext) {
	const scope = scopeId(context);
	return [...activity.values()].flatMap((item) =>
		item.inProgress && item.scope === scope
			? [{ id: item.id, title: item.title, stop: () => stopLocalTask(context, item.id) }]
			: [],
	);
}

export async function sendLocalTask(
	context: LocalFilesContext,
	history: LocalTaskHistory,
	id: string,
	prompt: string,
	choice: LocalChatGptChoice,
	onAccepted: () => void,
	newTask?: LocalTask,
) {
	const key = keyFor(context, id);
	if (!choice.usable || !prompt.trim()) return;
	const prior = activity.get(key);
	const previous = prior?.inProgress ? prior : undefined;
	const reportSendError = (error: string) =>
		setActivity(key, previous ? { ...previous, error } : { inProgress: false, error });
	if (encoder.encode(prompt).length > promptLimit) {
		reportSendError("tasks.localPromptTooLong");
		return;
	}
	const task = history.snapshot().find((item) => item.id === id) ?? newTask;
	if (!task || task.id !== id || task.choiceId !== choice.id) return;
	const effort = task.effort ? choice.nativeEfforts[task.effort] : undefined;
	if (task.effort && !effort) {
		reportSendError("tasks.localModelChanged");
		return;
	}
	const requestId = crypto.randomUUID();
	const messages: LocalMessage[] = [...task.messages];
	if (previous?.text.trim()) messages.push({ id: previous.requestId, role: "assistant", content: previous.text });
	messages.push({ id: crypto.randomUUID(), role: "user", content: prompt });
	const title = task.messages.length ? task.title : [...prompt.replace(/\s+/g, " ")].slice(0, 80).join("");
	try {
		history.update(id, () => ({
			...task,
			updatedAt: new Date().toISOString(),
			title,
			messages,
		}));
	} catch {
		reportSendError("tasks.localStorageFailed");
		return;
	}
	const currentRequest = () => {
		const current = activity.get(key);
		return current?.inProgress && current.requestId === requestId ? current : undefined;
	};
	setActivity(key, {
		inProgress: true,
		scope: scopeId(context),
		id,
		requestId,
		title,
		stopping: false,
		text: "",
		stop: undefined,
	});
	onAccepted();
	const stoppingPrevious = previous?.stop?.().catch(() => false);

	let text = "";
	let failure: string | undefined;
	try {
		await waitForDeviceModelScope();
		await stoppingPrevious;
		const { Channel, invoke } = await import("@tauri-apps/api/core");
		const pending = currentRequest();
		if (!pending) return;
		if (pending.stopping) throw "request_cancelled";
		let stopAccepted = false;
		const stop = async () => {
			if (!stopAccepted)
				stopAccepted = (await invoke<boolean>("chatgpt_provider_stop", { context, id: requestId })) || stopAccepted;
			return stopAccepted;
		};
		const channel = new Channel<string>();
		channel.onmessage = (delta) => {
			const current = currentRequest();
			if (!current || current.stopping) {
				// The first stop may have reached the native bridge before the run registered.
				void stop().catch(() => false);
				return;
			}
			setActivity(key, { ...current, text: current.text + delta });
		};
		const request = {
			id: requestId,
			accountId: choice.accountId,
			model: choice.modelId,
			effort,
			messages: requestHistory(messages),
		};
		setActivity(key, { ...pending, stop });
		({ text } = await invoke<{ text: string }>("chatgpt_provider_run", { context, request, onDelta: channel }));
	} catch (error) {
		failure = errorMessage(error);
	} finally {
		notifyChatGptProviderChanged(scopeId(context));
	}

	const current = currentRequest();
	if (!current) return;
	if (current.stopping) {
		text = current.text;
		failure = "tasks.localStopped";
	}
	try {
		if (text.trim())
			history.update(
				id,
				(current) =>
					current && {
						...current,
						updatedAt: new Date().toISOString(),
						messages: [
							...current.messages,
							{ id: requestId, role: "assistant", content: text, ...(failure ? {} : { completedWith: choice.name }) },
						],
					},
			);
	} catch {
		failure = "tasks.localStorageFailed";
	}
	setActivity(
		key,
		failure && history.snapshot().some((task) => task.id === id) ? { inProgress: false, error: failure } : undefined,
	);
	if (!failure && text.trim()) return requestId;
}

function errorMessage(error: unknown) {
	switch (error) {
		case "request_cancelled":
			return "tasks.localStopped";
		case "usage_limit":
			return "tasks.localLimit";
		case "needs_reauth":
		case "account_not_found":
		case "authorization_ineligible":
			return "tasks.localReconnect";
		case "model_unavailable":
		case "effort_unavailable":
			return "tasks.localModelChanged";
		case "local_storage":
			return "tasks.localStorageFailed";
		default:
			return "tasks.localRunFailed";
	}
}

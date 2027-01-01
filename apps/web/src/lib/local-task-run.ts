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

type Activity = Request | { inProgress: false; error: string; text?: string };
const activity = new Map<string, Activity>();
const listeners = new Set<() => void>();
// Same UTF-8 budget as chatgpt_inference::Request::valid, including the current prompt.
const historyLimit = 192 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const omitted = "\n[…omitted…]\n";
const omittedBytes = encoder.encode(omitted).length;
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

function historyEntry({ role, content, completedWith }: LocalMessage) {
	const prefix = role === "assistant" && !completedWith ? "[Incomplete response]\n" : "";
	return { role, content, prefix, bytes: encoder.encode(content) };
}

function excerpt(bytes: Uint8Array, budget: number) {
	// Keep both ends on code point boundaries, including the point where a reply stopped.
	const keep = budget - omittedBytes;
	if (keep < 8) return;
	let head = Math.ceil(keep / 2);
	let tail = bytes.length - Math.floor(keep / 2);
	while (((bytes[head] ?? 0) & 0xc0) === 0x80) head--;
	while (((bytes[tail] ?? 0) & 0xc0) === 0x80) tail++;
	return decoder.decode(bytes.subarray(0, head)) + omitted + decoder.decode(bytes.subarray(tail));
}

function requestHistory(messages: LocalMessage[]) {
	const latest = messages.at(-1);
	if (!latest) return;
	const prompt = { role: latest.role, content: latest.content };
	let remaining = historyLimit - encoder.encode(prompt.content).length;
	if (remaining < 0) return;
	const goal = messages[0];
	if (!goal || messages.length === 1) return [prompt];

	// Keep the goal and the preceding turn even when one reply fills the entire window.
	// Give short entries their full text first, then share the remainder among long ones.
	const start = Math.max(1, messages.length - 3);
	const first = historyEntry(goal);
	const recent = messages.slice(start, -1).map(historyEntry);
	const pinned = [first, ...recent].sort((a, b) => a.bytes.length - b.bytes.length);
	if (start > 1) remaining -= omittedBytes;
	for (const entry of pinned) remaining -= entry.prefix.length;
	for (const [index, entry] of pinned.entries()) {
		const budget = Math.floor(remaining / (pinned.length - index));
		if (entry.bytes.length > budget) {
			const part = excerpt(entry.bytes, budget);
			if (!part) return;
			entry.content = part;
		}
		remaining -= encoder.encode(entry.content).length;
	}
	for (let i = start - 1; i > 0; i--) {
		const message = messages[i];
		if (!message) return;
		const entry = historyEntry(message);
		const size = entry.bytes.length + entry.prefix.length;
		if (recent.length >= 62 || size > remaining + (i === 1 ? omittedBytes : 0)) {
			first.content += omitted;
			break;
		}
		recent.unshift(entry);
		remaining -= size;
	}
	return [...[first, ...recent].map(({ role, content, prefix }) => ({ role, content: prefix + content })), prompt];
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
	const task = history.snapshot().find((item) => item.id === id) ?? newTask;
	if (!task || task.id !== id || task.choiceId !== choice.id) return;
	const effort = task.effort ? choice.nativeEfforts[task.effort] : undefined;
	if (task.effort && !effort) {
		reportSendError("tasks.localModelChanged");
		return;
	}
	const requestId = crypto.randomUUID();
	const messages: LocalMessage[] = [...task.messages];
	if (previous?.text.trim())
		messages.push({ id: previous.requestId, role: "assistant", content: previous.text, incomplete: "stopped" });
	messages.push({ id: crypto.randomUUID(), role: "user", content: prompt });
	const input = requestHistory(messages);
	if (!input) {
		reportSendError("tasks.localPromptTooLong");
		return;
	}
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
			messages: input,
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
	if (current.stopping) failure = "tasks.localStopped";
	if (!failure && !text.trim()) failure = "tasks.localRunFailed";
	// On any unsuccessful terminal, trust only text the native credential guard already emitted.
	if (failure) text = current.text;
	const incomplete = current.stopping ? "stopped" : failure === "tasks.localOutputLimit" ? "limit" : "interrupted";
	try {
		if (text.trim()) {
			history.update(
				id,
				(current) =>
					current && {
						...current,
						updatedAt: new Date().toISOString(),
						messages: [
							...current.messages,
							{
								id: requestId,
								role: "assistant",
								content: text,
								...(failure ? { incomplete } : { completedWith: choice.name }),
							},
						],
					},
			);
			if (!failure) {
				setActivity(key);
				return requestId;
			}
			// The transcript already displays the reason. Keep separate actionable account errors.
			if (["tasks.localStopped", "tasks.localOutputLimit", "tasks.localRunFailed"].includes(failure))
				failure = undefined;
		}
	} catch {
		setActivity(key, { inProgress: false, text, error: "tasks.localReplyNotSaved" });
		return;
	}
	setActivity(
		key,
		failure && history.snapshot().some((task) => task.id === id) ? { inProgress: false, error: failure } : undefined,
	);
}

function errorMessage(error: unknown) {
	switch (error) {
		case "output_limit":
			return "tasks.localOutputLimit";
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

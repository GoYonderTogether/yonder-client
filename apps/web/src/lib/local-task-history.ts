import type { ModelEffort } from "@yonder/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { type LocalFilesContext, localFilesSupported, useLocalFilesContext } from "./local-files.ts";

export type LocalMessage = {
	id: string;
	role: "user" | "assistant";
	content: string;
	/** Only successful replies carry their model. Stopped streams and older transcripts may be partial. */
	completedWith?: string;
	incomplete?: "stopped" | "interrupted" | "limit";
	shared?: true;
};
export type LocalTask = {
	id: string;
	title: string;
	choiceId: string;
	modelName: string;
	effort: ModelEffort | null;
	/** Existing v1 tasks can carry an explicit opt-out across follow-ups. */
	shareWithBot?: boolean;
	updatedAt?: string;
	messages: LocalMessage[];
};

const changed = "yonder:local-tasks-changed";
const empty: LocalTask[] = [];
const noHistory = () => empty;

export function subscribeLocalTasks(listener: () => void) {
	window.addEventListener(changed, listener);
	window.addEventListener("storage", listener);
	return () => {
		window.removeEventListener(changed, listener);
		window.removeEventListener("storage", listener);
	};
}

export function notifyLocalTasks() {
	window.dispatchEvent(new Event(changed));
}

export function localTaskHistoryFor(ownerId: string, deviceId: string) {
	const key = `yonder.desktop.local-tasks.v1:${JSON.stringify([ownerId, deviceId])}`;
	let previous: string | null = null;
	let snapshot = empty;

	function read(): LocalTask[] {
		const next = localStorage.getItem(key);
		if (next !== previous) {
			const data = next ? JSON.parse(next) : empty;
			if (!Array.isArray(data)) throw new Error("local_task_storage_invalid");
			snapshot = data;
			previous = next;
		}
		return snapshot;
	}

	return {
		snapshot() {
			try {
				return read();
			} catch {
				return empty;
			}
		},
		update(id: string, change: (current: LocalTask | undefined) => LocalTask | undefined) {
			const tasks = read();
			const current = tasks.find((task) => task.id === id);
			const task = change(current);
			if (task === current) return;
			const others = tasks.filter((task) => task.id !== id);
			localStorage.setItem(key, JSON.stringify(task ? [task, ...others] : others));
			notifyLocalTasks();
		},
	};
}

export type LocalTaskHistory = ReturnType<typeof localTaskHistoryFor>;

export function useLocalTaskHistory(): {
	tasks: LocalTask[];
	context: LocalFilesContext | null;
	history: LocalTaskHistory | null;
} {
	const localContext = useLocalFilesContext();
	const context = localFilesSupported() ? localContext : null;
	const ownerId = context?.ownerId;
	const deviceId = context?.deviceId;
	const history = useMemo(
		() => (ownerId && deviceId ? localTaskHistoryFor(ownerId, deviceId) : null),
		[ownerId, deviceId],
	);
	const tasks = useSyncExternalStore(subscribeLocalTasks, history?.snapshot ?? noHistory, noHistory);
	return { tasks, context, history };
}

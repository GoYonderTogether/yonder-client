export type TaskBrowserAction = "click" | "fill" | "select" | "hover" | "scroll" | "press";

export type TaskBrowserSession = {
	id: string;
	conversationId: string;
	botId: string;
	url: string | null;
	title: string | null;
	userControlled: boolean;
	engine?: "builtin" | "chrome" | "edge";
	status: "loading" | "ready" | "failed";
	canGoBack: boolean;
	canGoForward: boolean;
	pendingOrigin?: string | null;
	takeover?: "pending" | "failed" | null;
	handoff?: { requestId: string; reason: string; status: "requested" | "user" } | null;
	lastAction?: { action: TaskBrowserAction; sequence: number; occurredAtMs: number } | null;
};

type TaskBrowserState = { sessions: readonly TaskBrowserSession[] };
export const OPEN_TASK_BROWSER = "yonder:open-task-browser";

/** Called by an app surface already showing the task, using its existing local browser session. */
export function openTaskBrowserSession(session: Pick<TaskBrowserSession, "id">) {
	window.dispatchEvent(new CustomEvent(OPEN_TASK_BROWSER, { detail: session.id }));
}

export async function readTaskBrowserState() {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<TaskBrowserState>("task_browser_state");
}

export function observeTaskBrowserState(receive: (state: TaskBrowserState) => void) {
	let disposed = false;
	let updated = false;
	let stop: (() => void) | undefined;
	void import("@tauri-apps/api/event")
		.then(async ({ listen }) => {
			if (disposed) return;
			const unlisten = await listen<TaskBrowserState>("desktop:task-browser-state", ({ payload }) => {
				if (disposed) return;
				updated = true;
				receive(payload);
			});
			if (disposed) return unlisten();
			stop = unlisten;
			const state = await readTaskBrowserState();
			if (!disposed && !updated) receive(state);
		})
		.catch(() => undefined);
	return () => {
		disposed = true;
		stop?.();
	};
}

export async function taskBrowserCommand(
	command:
		| "present"
		| "set_control"
		| "navigate"
		| "history"
		| "approve_origin"
		| "open_in_browser"
		| "handoff"
		| "stop",
	args: Record<string, unknown>,
) {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<void>(`task_browser_${command}`, args);
}

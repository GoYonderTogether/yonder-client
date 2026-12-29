import type { LocalFilesContext } from "./local-files.ts";

/**
 * The terminal's native side, as the runtime sees it: commands go to `shell_execute`, and the
 * completion of a job the client left running arrives as a webview event. Both are thin wrappers
 * so the runtime never imports Tauri directly (it must also load in a browser and in tests).
 */

export async function executeShell<T>(context: LocalFilesContext, command: unknown): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>("shell_execute", { context, command });
}

/**
 * The user stopped a round that had started a command: end the process tree that command left
 * running. A command that already answered `done` has no job, and this is then a no-op.
 */
export async function cancelShell(commandId: string): Promise<void> {
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("shell_cancel", { commandId });
}

/** Only these identifiers may be emitted while the main window is disconnected. */
export type ShellNotice = { connectionId: string; jobId: string; revision: number };

/**
 * Whether a dispatched terminal command may run here: it names a `computer-control` device grant
 * that still carries `terminal`, for this device, holding the current revision, not revoked, and —
 * when the grant was written by this runtime — already recorded. A second look in front of
 * `shell_execute`, which re-checks the stored grant (TOOLS-V3 §4).
 */
export function terminalEligible(
	command: {
		connectionId: string;
		deviceId: string;
		connectorId: string;
		scope: string;
		capabilities: { terminal?: boolean };
		revision: number;
	},
	state: {
		deviceId: string;
		revoked: ReadonlySet<string>;
		written: ReadonlySet<string>;
		granted: readonly { id: string; revision: number; connectorId: string; capabilities: { terminal?: boolean } }[];
	},
): boolean {
	const id = command.connectionId;
	return (
		command.deviceId === state.deviceId &&
		command.connectorId === "computer-control" &&
		command.scope === "device" &&
		command.capabilities.terminal === true &&
		!state.revoked.has(id) &&
		(state.written.has(id) ||
			state.granted.some(
				(item) =>
					item.id === id &&
					item.revision === command.revision &&
					item.connectorId === "computer-control" &&
					item.capabilities.terminal === true,
			))
	);
}

/** The native watcher repeats unconfirmed IDs, including after restart. */
export async function listenShellJobFinished(onFinished: (notice: ShellNotice) => void): Promise<() => void> {
	const { listen } = await import("@tauri-apps/api/event");
	return listen<ShellNotice>("shell-job-finished", ({ payload }) => onFinished(payload));
}

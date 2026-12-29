import { invokeLocalFiles, type LocalFilesContext } from "./local-files.ts";

/**
 * Browser control's native side, as the runtime sees it: commands go to `task_browser_execute`, and the
 * device runs them through the authorized task engine (specs/connectors/browser.md §4). A thin wrapper so the runtime
 * never imports Tauri directly (it must also load in a browser and in tests).
 */
export async function executeBrowser<T>(context: LocalFilesContext, command: unknown): Promise<T> {
	return invokeLocalFiles<T>("task_browser_execute", { context, command });
}

/**
 * The user stopped a round that had a browser call in flight: the device marks the command; the bsk
 * child it started is killed at its own deadline. Safe to repeat and a no-op once the call answered.
 */
export async function cancelBrowser(commandId: string): Promise<void> {
	await invokeLocalFiles("task_browser_cancel", { commandId });
}

/** Browser operations; the runtime routes them to `executeBrowser` and nothing else. */
export function isBrowserCommand(operation: string): boolean {
	return operation.startsWith("browser_");
}

/** The tray label key for a browser operation, matching `tray.connector.<key>`. */
export function browserActivityKey(operation: string): string {
	return operation.startsWith("browser_") ? operation : "browser_status";
}

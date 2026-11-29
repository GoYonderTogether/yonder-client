import { invokeLocalFiles, notifyLocalFilesChanged } from "./local-files.ts";

export type ExternalBrowserEngine = "chrome" | "edge";

export type TaskBrowserEngines = {
	selected: "builtin" | ExternalBrowserEngine;
	browserId?: string;
	privateMode?: boolean;
	cliStatus: "missing" | "incompatible" | "ready";
	daemonRunning: boolean;
	profiles: readonly {
		engine: ExternalBrowserEngine;
		id: string;
		label: string;
		version: string;
		extensionVersion: string;
	}[];
};

export async function readTaskBrowserEngines() {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<TaskBrowserEngines>("task_browser_engines");
}

export async function connectTaskBrowserEngine(engine: ExternalBrowserEngine, openStore = false) {
	const { invoke } = await import("@tauri-apps/api/core");
	await invoke("task_browser_connect", { engine, openStore });
}

export async function selectTaskBrowserEngine(
	selection: { engine: "builtin" } | { engine: ExternalBrowserEngine; browserId: string; privateMode: boolean },
) {
	await invokeLocalFiles("task_browser_select_engine", selection);
	notifyLocalFilesChanged();
}

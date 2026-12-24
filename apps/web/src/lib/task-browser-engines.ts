import { invokeLocalFiles, notifyLocalFilesChanged } from "./local-files.ts";

export type ExternalBrowserEngine = "chrome" | "edge";

export type TaskBrowserEngines = {
	selected: "builtin" | ExternalBrowserEngine;
	browserId?: string;
	privateMode?: boolean;
	cliStatus: "missing" | "incompatible" | "ready";
	daemonRunning: boolean;
	daemonVersion: string | null;
	daemonCompatible: boolean | null;
	profiles: readonly {
		engine: ExternalBrowserEngine;
		id: string;
		label: string;
		version: string;
		extensionVersion: string;
	}[];
};

export function browserEngineIssue(state: TaskBrowserEngines) {
	if (state.cliStatus === "missing") return "nav.browserEngineToolsMissing";
	if (state.cliStatus !== "ready") return "nav.browserEngineToolsIncompatible";
	if (state.daemonRunning && state.daemonCompatible !== true)
		return state.daemonVersion ? "nav.browserEngineServiceIncompatible" : "nav.browserEngineServiceUnknown";
	return undefined;
}

export async function readTaskBrowserEngines() {
	return invokeLocalFiles<TaskBrowserEngines>("task_browser_engines");
}

export async function connectTaskBrowserEngine(engine: ExternalBrowserEngine, openStore = false) {
	await invokeLocalFiles("task_browser_connect", { engine, openStore });
}

export async function selectTaskBrowserEngine(
	selection: { engine: "builtin" } | { engine: ExternalBrowserEngine; browserId: string; privateMode: boolean },
) {
	await invokeLocalFiles("task_browser_select_engine", selection);
	notifyLocalFilesChanged();
}

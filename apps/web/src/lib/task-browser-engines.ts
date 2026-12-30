import { invokeLocalFiles, notifyLocalFilesChanged } from "./local-files.ts";

export type ExternalBrowserEngine = "chrome" | "edge";

export type InstalledBrowser = {
	engine: ExternalBrowserEngine;
	name: string;
	version: string;
	compatible: boolean;
	reason: "browser_outdated" | null;
};

export type TaskBrowserEngines = {
	incompatibleEngines?: readonly ExternalBrowserEngine[];
	unavailableEngines?: readonly ExternalBrowserEngine[];
	installedBrowsers?: readonly InstalledBrowser[];
	selected: "builtin" | ExternalBrowserEngine;
	browserId?: string;
	privateMode?: boolean;
	selections?: readonly { engine: ExternalBrowserEngine; id: string; privateMode: boolean }[];
	cliStatus: "missing" | "incompatible" | "unavailable" | "start_failed" | "ready";
	daemonRunning: boolean;
	daemonVersion: string | null;
	daemonCompatible: boolean | null;
	profiles: readonly {
		engine: ExternalBrowserEngine;
		id: string;
		browserName?: string;
		label: string;
		version: string;
		extensionVersion: string;
	}[];
};

export function browserEngineIssue(state: TaskBrowserEngines) {
	if (state.cliStatus === "start_failed") return "nav.browserStartFailed";
	if (state.cliStatus === "unavailable") return "nav.browserEngineServiceUnknown";
	if (state.cliStatus === "missing") return "nav.browserEngineToolsMissing";
	if (state.cliStatus !== "ready") return "nav.browserEngineToolsIncompatible";
	if (state.daemonRunning && state.daemonCompatible !== true)
		return state.daemonVersion ? "nav.browserEngineServiceIncompatible" : "nav.browserEngineServiceUnknown";
	return undefined;
}

export async function readTaskBrowserEngines() {
	return invokeLocalFiles<TaskBrowserEngines>("task_browser_engines");
}

export async function connectTaskBrowserEngine(
	engine: ExternalBrowserEngine,
	openStore = false,
	anotherProfile = false,
) {
	await invokeLocalFiles("task_browser_connect", { engine, openStore, ...(anotherProfile ? { anotherProfile } : {}) });
}

export async function selectTaskBrowserEngine(
	selection:
		| { engine: "builtin" }
		| { engine: ExternalBrowserEngine; disconnect: true }
		| { engine: ExternalBrowserEngine; browserId: string; privateMode: boolean },
) {
	await invokeLocalFiles("task_browser_select_engine", selection);
	notifyLocalFilesChanged();
}

export function browserSelection(state: TaskBrowserEngines, engine: ExternalBrowserEngine) {
	// A saved choice survives cold start. Only legacy hosts lack the per-browser list.
	if (state.selections) return state.selections.find((item) => item.engine === engine);
	return state.selected === engine ? { id: state.browserId, privateMode: state.privateMode } : undefined;
}

export function engineReady(state: TaskBrowserEngines, engine: ExternalBrowserEngine) {
	const selection = browserSelection(state, engine);
	if (!selection?.id || browserEngineIssue(state) || !state.daemonRunning) return false;
	const live = state.profiles.filter((item) => item.id === selection.id);
	return live.length === 1 && live[0]?.engine === engine;
}

export function browserProfileIssue(state: TaskBrowserEngines, engine: ExternalBrowserEngine) {
	if (state.incompatibleEngines?.includes(engine)) return "nav.browserUpdateExtension";
	if (state.unavailableEngines?.includes(engine)) return "nav.browserReconnectProfile";
	return undefined;
}

export function installedBrowserInfo(state: TaskBrowserEngines, engine: ExternalBrowserEngine) {
	return state.installedBrowsers?.find((item) => item.engine === engine);
}

export function browserName(engine: ExternalBrowserEngine) {
	return engine === "chrome" ? "Chrome" : "Edge";
}

export function browserNames(engine: ExternalBrowserEngine, profiles: TaskBrowserEngines["profiles"]) {
	return (
		[...new Set(profiles.map((item) => item.browserName || browserName(engine)))].join(" / ") || browserName(engine)
	);
}

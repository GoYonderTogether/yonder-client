import { localFilesSupported } from "./local-files.ts";

/**
 * The device's runtime environment (Python, Node, LibreOffice and the document gate scripts), as the
 * native `env_*` commands report it. Thin wrappers like `terminal.ts`: the page never imports Tauri
 * directly, because it must also load in a browser and in tests.
 */

export type EnvState = "ready" | "preparing" | "on_demand" | "needs_repair" | "unavailable";
export type EnvComponentStatus = "ok" | "missing" | "broken" | "outdated" | "downloading" | "deferred";

export interface EnvComponent {
	name: string;
	status: EnvComponentStatus;
	version?: string;
	detail?: string;
	/** 0..1, present while a component downloads. */
	progress?: number;
}

export interface EnvStatus {
	state: EnvState;
	components: EnvComponent[];
}

/** Only the desktop app has the commands; a browser or a phone skips them without an error. */
export function envSupported(): boolean {
	return localFilesSupported();
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(name, args);
}

export const envStatus = () => command<EnvStatus>("env_status");

/** Idempotent: starts the background prefetch and self-check, and answers with the current state. */
export const envEnsure = (options?: { deferLargeComponents: boolean }) => command<EnvStatus>("env_ensure", options);

export const envRepair = (component: string | "all") => command<EnvStatus>("env_repair", { component });

/** `env-changed` carries no payload; the listener asks `envStatus` again. */
export async function listenEnvChanged(listener: () => void): Promise<() => void> {
	const { listen } = await import("@tauri-apps/api/event");
	return listen("env-changed", () => listener());
}

/**
 * How far the preparation has come, as a whole percent, or `null` when no component reports a
 * size to measure by. A finished component counts as done, a downloading one by its own progress.
 */
export function envProgress(status: EnvStatus): number | null {
	const components = status.components.filter((item) => item.status !== "deferred");
	if (!components.some((item) => item.progress !== undefined)) return null;
	const done = components.reduce(
		(sum, item) => sum + (item.status === "ok" ? 1 : Math.min(1, Math.max(0, item.progress ?? 0))),
		0,
	);
	return Math.round((done / components.length) * 100);
}

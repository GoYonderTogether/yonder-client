import type { DeviceSyncEndpoint } from "@yonder/protocol";

/** One endpoint as `~/.yonder/local-models.json` declares it, already reduced to what the server may know. */
export type LocalModelEndpoint = DeviceSyncEndpoint;

export interface LocalModelStatus {
	path: string;
	endpoints: LocalModelEndpoint[];
	/** The newest load's real error, when the file on disk is not the one in service. */
	lastError: string | null;
	lastSyncedAt: string | null;
	reloading: boolean;
}

const changed = new Set<(status: LocalModelStatus) => void>();

/** Fired when the file reloads (or fails to): the runtime syncs the newest good list. */
export function onLocalModelConfigChanged(listener: (status: LocalModelStatus) => void) {
	changed.add(listener);
	return () => void changed.delete(listener);
}

/** The shell's own commands: read the file's status, reload it now, or start the watcher. */
export function localModelNative() {
	const invoke = async <T>(name: string, args: Record<string, unknown> = {}) => {
		const { invoke: call } = await import("@tauri-apps/api/core");
		return call<T>(`local_model_${name}`, args);
	};
	return {
		status: () => invoke<LocalModelStatus>("status"),
		reload: (context: { ownerId: string; deviceId: string }) =>
			invoke<LocalModelStatus>("reload", { ownerId: context.ownerId, deviceId: context.deviceId }),
		scaffold: () => invoke<string>("scaffold"),
		/** Starts the debounced watcher; a second call for the same session is harmless. */
		watch: (context: { ownerId: string; deviceId: string }) =>
			invoke<void>("watch", { ownerId: context.ownerId, deviceId: context.deviceId }),
	};
}

/**
 * Listen for the native `device-model-config-changed` event. It carries the fresh status when the
 * watcher reloaded, and nothing when a reload was asked for by hand.
 */
export async function listenLocalModelConfig(): Promise<() => void> {
	const { listen } = await import("@tauri-apps/api/event");
	return listen<LocalModelStatus | null>("device-model-config-changed", (event) => {
		for (const listener of changed) listener(event.payload ?? emptyStatus());
	});
}

function emptyStatus(): LocalModelStatus {
	return { path: "", endpoints: [], lastError: null, lastSyncedAt: null, reloading: false };
}

import type {
	AndroidConnectorId,
	AndroidConnectorResult,
	ConnectorAccessMode,
	ConnectorCommand,
} from "@yonder/protocol";
import { isContactWindow } from "./contact-window.ts";
import { isTauri } from "./keychain.ts";
import type { LocalFilesContext } from "./local-files-context.ts";

type Revision = { id: string; revision: number };
export type AndroidPermission = "granted" | "limited" | "undetermined" | "unsupported";

export function androidResourcesSupported(): boolean {
	return isTauri() && !isContactWindow() && /Android/i.test(navigator.userAgent);
}

async function androidResource<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`plugin:yonder-android-resources|${command}`, args).catch((failure: unknown) => {
		const message =
			failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string"
				? failure.message
				: String(failure);
		throw new Error(message);
	});
}

export const androidStatuses = () =>
	androidResource<Partial<Record<AndroidConnectorId, AndroidPermission>>>("statuses");
export const openAndroidResourceSettings = (connectorId: AndroidConnectorId) =>
	androidResource<void>("openSettings", { connectorId });
export const prepareAndroidConnector = (context: LocalFilesContext, connectorId: AndroidConnectorId) =>
	androidResource<void>("prepare", { context, connectorId });
export const writeAndroidGrant = (context: LocalFilesContext, grant: Revision & { connectorId: AndroidConnectorId }) =>
	androidResource<void>("authorize", { context, ...grant });
export const restoreAndroidLocation = (context: LocalFilesContext, grant: Revision) =>
	androidResource<void>("authorize", { context, ...grant, connectorId: "android-location", restoreLocation: true });
export const revokeAndroidGrant = (context: LocalFilesContext, connectionId: string) =>
	androidResource<void>("revoke", { context, connectionId });
export const readyAndroidGrants = (
	context: LocalFilesContext,
	connections: readonly (Revision & { connectorId: AndroidConnectorId })[],
) =>
	androidResource<{ connections: (Revision & { toolsVersion: number; accessMode?: ConnectorAccessMode })[] }>("ready", {
		context,
		connections,
	}).then((ready) => ready.connections);
export const executeAndroidResource = (context: LocalFilesContext, command: ConnectorCommand, expiresAtMs: number) =>
	androidResource<AndroidConnectorResult>("execute", { context, command: { ...command, expiresAtMs } });

export const cancelAndroidResource = (id: string) => androidResource<void>("cancel", { id });

export interface PhotoCopySyncConfig {
	apiBase: string;
	token: string;
	connectionId: string;
	deviceId: string;
}

export interface PhotoCopySyncStatus {
	configured: boolean;
	state: string;
	scanned?: number;
	uploaded?: number;
	skipped?: number;
	failed?: number;
	queued?: number;
	lastSyncAtMs?: number;
	lastError?: string;
}

export const configureAndroidPhotoCopySync = (config: PhotoCopySyncConfig, startNow = true) =>
	androidResource<PhotoCopySyncStatus>("configurePhotoCopySync", { config, startNow });
export const syncAndroidPhotoCopies = () => androidResource<PhotoCopySyncStatus>("syncPhotoCopies");
export const androidPhotoCopySyncStatus = () => androidResource<PhotoCopySyncStatus>("photoCopySyncStatus");
export const clearAndroidPhotoCopySync = () => androidResource<void>("clearPhotoCopySync");

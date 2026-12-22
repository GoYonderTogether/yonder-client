import type { AppleConnectorId, AppleConnectorResult, ConnectorAccessMode, ConnectorCommand } from "@yonder/protocol";
import { isTauri } from "./keychain.ts";

export type AppleResourcePermission =
	| "undetermined"
	| "granted"
	| "limited"
	| "denied"
	| "restricted"
	| "unavailable"
	| "unsupported";

interface AppleResourceContext {
	ownerId: string;
	deviceId: string;
	sessionId: string;
}

interface Revision {
	id: string;
	revision: number;
}

const EMPTY_STATUS = {
	"apple-alarms": "unsupported",
	"apple-alarms-write": "unsupported",
	"apple-contacts": "unsupported",
	"apple-contacts-write": "unsupported",
	"apple-reminders": "unsupported",
	"apple-reminders-write": "unsupported",
	"apple-calendar": "unsupported",
	"apple-photos": "unsupported",
	"apple-notes": "unsupported",
	"apple-notes-write": "unsupported",
	"apple-mail": "unsupported",
	"apple-mail-write": "unsupported",
	"apple-music": "unsupported",
	"apple-music-write": "unsupported",
	"apple-voice-memos": "unsupported",
} as const;

async function invokeAppleResource<T>(command: string, args?: Record<string, unknown>): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	try {
		return await invoke<T>(`plugin:yonder-apple-resources|${command}`, args);
	} catch (failure: unknown) {
		if (failure instanceof Error) throw failure;
		const message =
			failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string"
				? failure.message
				: String(failure);
		throw new Error(message);
	}
}

export async function appleResourceStatuses(): Promise<Record<AppleConnectorId, AppleResourcePermission>> {
	if (!isTauri()) return EMPTY_STATUS;
	try {
		const statuses = await invokeAppleResource<Partial<Record<AppleConnectorId, AppleResourcePermission>>>("statuses");
		return { ...EMPTY_STATUS, ...statuses };
	} catch {
		return EMPTY_STATUS;
	}
}

export const requestAppleResourcePermission = (connectorId: AppleConnectorId) =>
	invokeAppleResource<AppleResourcePermission>("request_permission", { connectorId });

export const openAppleResourceSettings = (connectorId: AppleConnectorId) =>
	invokeAppleResource<void>("open_settings", { connectorId });

export const activateAppleResources = (context: AppleResourceContext) =>
	invokeAppleResource<void>("activate", { context });

export const resetAppleResources = (context: AppleResourceContext) => invokeAppleResource<void>("reset", { context });

export const writeAppleResourceGrant = (
	context: AppleResourceContext,
	grant: Revision & { connectorId: AppleConnectorId },
) => invokeAppleResource<void>("authorize", { context, grant });

export const revokeAppleResourceGrant = (context: AppleResourceContext, connectionId: string) =>
	invokeAppleResource<void>("revoke", { context, connectionId });

export const readyAppleResourceGrants = (context: AppleResourceContext, connections: readonly Revision[]) =>
	invokeAppleResource<(Revision & { toolsVersion?: number; accessMode?: ConnectorAccessMode })[]>("ready", {
		context,
		connections,
	});

export const executeAppleResource = (
	context: AppleResourceContext,
	command: ConnectorCommand & { expiresAtMs: number },
) =>
	invokeAppleResource<AppleConnectorResult>("execute", { context, command: { ...command, args: command.args ?? {} } });

export async function executeAppleResourceFile(
	context: AppleResourceContext,
	command: ConnectorCommand & { expiresAtMs: number },
): Promise<File> {
	const buffer = await invokeAppleResource<ArrayBuffer>("execute_attachment", {
		context,
		command: { ...command, args: command.args ?? {} },
	});
	if (!(buffer instanceof ArrayBuffer) || buffer.byteLength <= 4) throw new Error("read_failed");
	const metadataLength = new DataView(buffer).getUint32(0);
	const start = 4 + metadataLength;
	if (metadataLength === 0 || metadataLength > 4096 || start >= buffer.byteLength) throw new Error("read_failed");
	const maxBytes = (command.operation === "apple_voice_memos_transcribe" ? 8 : 20) * 1024 * 1024;
	if (buffer.byteLength - start > maxBytes) throw new Error("too_large");
	const metadata: unknown = JSON.parse(
		new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(buffer, 4, metadataLength)),
	);
	if (
		!metadata ||
		typeof metadata !== "object" ||
		!("name" in metadata) ||
		typeof metadata.name !== "string" ||
		!metadata.name ||
		!("mimeType" in metadata) ||
		typeof metadata.mimeType !== "string" ||
		!metadata.mimeType
	)
		throw new Error("read_failed");
	return new File([new Uint8Array(buffer, start)], metadata.name, { type: metadata.mimeType });
}

export const cancelAppleResource = (commandId: string) => invokeAppleResource<void>("cancel", { commandId });

export interface ApplePhotoCopySyncConfig {
	apiBase: string;
	token: string;
	connectionId: string;
	deviceId: string;
}

export interface ApplePhotoCopySyncStatus {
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

export const configureApplePhotoCopySync = (config: ApplePhotoCopySyncConfig, startNow = true) =>
	invokeAppleResource<ApplePhotoCopySyncStatus>("configure_photo_copy_sync", { config, startNow });
export const syncApplePhotoCopies = () => invokeAppleResource<ApplePhotoCopySyncStatus>("sync_photo_copies");
export const applePhotoCopySyncStatus = () => invokeAppleResource<ApplePhotoCopySyncStatus>("photo_copy_sync_status");
export const clearApplePhotoCopySync = () => invokeAppleResource<void>("clear_photo_copy_sync");

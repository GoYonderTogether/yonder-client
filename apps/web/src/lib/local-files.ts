import { type AndroidConnectorId, type AppleConnectorId, isAndroidConnector, isAppleConnector } from "@yonder/protocol";
import { useDevices, useMe, useSessionStore, useSessions } from "@yonder/ui-data";
import { useEffect, useMemo, useState } from "react";
import type { BrowserStatus, LocalFilesAdapter } from "../features/me/index.ts";
import {
	type AndroidPermission,
	androidResourcesSupported,
	androidStatuses,
	openAndroidResourceSettings,
	prepareAndroidConnector,
	revokeAndroidGrant,
	writeAndroidGrant,
} from "./android-resources.ts";
import {
	type AppleResourcePermission,
	activateAppleResources,
	appleResourceStatuses,
	openAppleResourceSettings,
	requestAppleResourcePermission,
	resetAppleResources,
	revokeAppleResourceGrant,
	writeAppleResourceGrant,
} from "./apple-resources.ts";
import { isContactWindow } from "./contact-window.ts";
import { isForeground, subscribeForeground, subscribeNativeWindowFocus } from "./foreground.ts";
import { isTauri } from "./keychain.ts";
import type { LocalFilesContext } from "./local-files-context.ts";
import { macPermissionStatus, openMacPermissionSettings, supportsMacPermissions } from "./mac-permissions.ts";

export type { LocalFilesContext };

const grantListeners = new Set<(revokedConnectionId?: string) => void>();
const appleContexts = new Map<string, LocalFilesContext>();
const appleContextKey = ({ ownerId, deviceId, sessionId }: LocalFilesContext) =>
	JSON.stringify([ownerId, deviceId, sessionId]);
export function onLocalFilesChanged(listener: (revokedConnectionId?: string) => void): () => void {
	grantListeners.add(listener);
	return () => {
		grantListeners.delete(listener);
	};
}
export function notifyLocalFilesChanged(revokedConnectionId?: string) {
	for (const listener of grantListeners) listener(revokedConnectionId);
}

export function localFilesSupported(): boolean {
	return (
		isTauri() &&
		!isContactWindow() &&
		typeof navigator !== "undefined" &&
		!/iPhone|iPad|iPod|Android/i.test(navigator.userAgent) &&
		!(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
	);
}

export function appleResourcesSupported(): boolean {
	return isTauri() && !isContactWindow() && /Macintosh|Mac OS X|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export { isAppleConnector };

// Mirrors the built-in Apple bridges while the passive status probe is pending or failed.
// This only offers an explicit request. Authorization still requires a native response.
function canRequestAppleAccess(id: AppleConnectorId, status: AppleResourcePermission | undefined): boolean {
	if (!appleResourcesSupported() || status === "unsupported") return false;
	const mac = localFilesSupported();
	switch (id) {
		case "apple-files":
		case "apple-alarms":
		case "apple-alarms-write":
			// These features require a positive capability probe from the iOS bridge.
			return !mac && status !== undefined;
		case "apple-notes":
		case "apple-notes-write":
		case "apple-mail":
		case "apple-mail-write":
		case "apple-voice-memos":
			return mac;
		case "apple-photos":
		case "apple-calendar":
		case "apple-contacts":
		case "apple-contacts-write":
		case "apple-reminders":
		case "apple-reminders-write":
		case "apple-music":
		case "apple-music-write":
			return true;
	}
}

export async function activateAppleConnectors(context: LocalFilesContext): Promise<void> {
	appleContexts.set(appleContextKey(context), context);
	await activateAppleResources(context);
}

export async function resetAppleConnectors(context: LocalFilesContext): Promise<void> {
	if (appleContexts.delete(appleContextKey(context))) await resetAppleResources(context);
}

export async function invokeLocalFiles<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(command, args);
}

export async function resetLocalFiles(): Promise<void> {
	await Promise.all([
		localFilesSupported() ? invokeLocalFiles("local_files_reset") : Promise.resolve(),
		...Array.from(appleContexts.values(), (context) => resetAppleConnectors(context).catch(() => {})),
	]);
	notifyLocalFilesChanged();
}

const screenRecording: NonNullable<LocalFilesAdapter["screenRecording"]> = {
	async status() {
		return (await macPermissionStatus()).screenRecording ?? "unknown";
	},
	openSettings: () => openMacPermissionSettings("screenRecording"),
	subscribeFocus: subscribeNativeWindowFocus,
};

export function createLocalFilesAdapter(
	context: LocalFilesContext,
	statuses: Partial<Record<AppleConnectorId, AppleResourcePermission>> = {},
	android: Partial<Record<AndroidConnectorId, AndroidPermission>> = {},
): LocalFilesAdapter {
	return {
		supported: localFilesSupported(),
		...(supportsMacPermissions() ? { screenRecording } : {}),
		supports(connectorId) {
			if (isAndroidConnector(connectorId))
				return android[connectorId] !== undefined && android[connectorId] !== "unsupported";
			return isAppleConnector(connectorId)
				? canRequestAppleAccess(connectorId, statuses[connectorId])
				: localFilesSupported();
		},
		permissionStatus: (connectorId) =>
			isAppleConnector(connectorId)
				? statuses[connectorId]
				: isAndroidConnector(connectorId)
					? android[connectorId]
					: undefined,
		async prepare(connectorId) {
			if (isAndroidConnector(connectorId)) {
				await prepareAndroidConnector(context, connectorId);
				return;
			}
			if (!isAppleConnector(connectorId)) return;
			if (connectorId === "apple-files") await activateAppleConnectors(context);
			const status = await requestAppleResourcePermission(connectorId);
			notifyLocalFilesChanged();
			if (status === "granted" || status === "limited") return status;
			if ((connectorId === "apple-files" || connectorId === "apple-voice-memos") && status === "undetermined")
				throw new Error("cancelled");
			if (connectorId === "apple-voice-memos" && (status === "unavailable" || status === "unsupported"))
				throw new Error(`voice_memos_${status}`);
			if (status === "unavailable" && (connectorId === "apple-notes" || connectorId === "apple-notes-write"))
				throw new Error("notes_unavailable");
			if (
				status === "unavailable" &&
				(connectorId === "apple-mail" ||
					connectorId === "apple-mail-write" ||
					connectorId === "apple-music" ||
					connectorId === "apple-music-write")
			)
				throw new Error("connect_failed");
			throw new Error("permission_denied");
		},
		async openPermissionSettings(connectorId) {
			if (isAndroidConnector(connectorId)) await openAndroidResourceSettings(connectorId);
			else if (isAppleConnector(connectorId)) await openAppleResourceSettings(connectorId);
		},
		async authorize(config) {
			if (isAndroidConnector(config.connectorId)) {
				await writeAndroidGrant(context, { id: config.id, connectorId: config.connectorId, revision: config.revision });
			} else if (isAppleConnector(config.connectorId)) {
				await activateAppleConnectors(context);
				await writeAppleResourceGrant(context, {
					id: config.id,
					connectorId: config.connectorId,
					revision: config.revision,
				});
			} else {
				await invokeLocalFiles("local_files_activate", { context });
				await invokeLocalFiles("local_files_authorize", { context, config });
			}
			notifyLocalFilesChanged();
		},
		async revoke(connectionId, connectorId) {
			if (connectorId && isAndroidConnector(connectorId)) await revokeAndroidGrant(context, connectionId);
			else if (connectorId && isAppleConnector(connectorId)) await revokeAppleResourceGrant(context, connectionId);
			else await invokeLocalFiles("local_files_revoke", { context, connectionId });
			notifyLocalFilesChanged(connectionId);
		},
		// Browser control's state comes from the device's own `bsk`, read for the connector page: the
		// device is what knows whether it is installed, running and connected (browser.md §2).
		async browserStatus() {
			return invokeLocalFiles<BrowserStatus>("browser_status", { platform: browserPlatform() });
		},
		async installBrowser() {
			await invokeLocalFiles("browser_install", { platform: browserPlatform() });
		},
	};
}

/** The platform name the device's install command is chosen by; the browser runs on macOS or Windows. */
function browserPlatform(): string {
	return typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) ? "windows" : "macos";
}

export function useLocalFilesContext(): LocalFilesContext | null {
	return useLocalFilesContextState().context;
}

function useLocalFilesContextState() {
	const status = useSessionStore((state) => state.status);
	const enabled =
		status === "signed-in" && (localFilesSupported() || appleResourcesSupported() || androidResourcesSupported());
	const me = useMe({ enabled });
	const devices = useDevices({ enabled });
	const sessions = useSessions({ enabled });
	const ownerId = me.data?.member.id;
	// This window's own device, taken from its own session: the account's "current" device is the
	// newest session's, which in another window or on another device may not be this one at all.
	const currentSession = sessions.data?.items.find((session) => session.current);
	const deviceId = currentSession?.deviceId ?? devices.data?.items.find((device) => device.current)?.id;
	const sessionId = currentSession?.id;
	const context = useMemo(
		() => (enabled && ownerId && deviceId && sessionId ? { ownerId, deviceId, sessionId } : null),
		[enabled, ownerId, deviceId, sessionId],
	);
	return { context, loading: me.isLoading || devices.isLoading || sessions.isLoading };
}

export function useLocalFilesAdapter(): LocalFilesAdapter | undefined {
	return useLocalFilesSetup().localFiles;
}

export function useLocalFilesSetup() {
	const { context, loading } = useLocalFilesContextState();
	const apple = context !== null && appleResourcesSupported();
	const android = context !== null && androidResourcesSupported();
	const [androidPermissions, setAndroidPermissions] = useState<Partial<Record<AndroidConnectorId, AndroidPermission>>>(
		{},
	);
	const [statuses, setStatuses] = useState<Partial<Record<AppleConnectorId, AppleResourcePermission>>>();
	useEffect(() => {
		if (!apple && !android) return;
		let active = true;
		let revision = 0;
		const refresh = () => {
			const current = ++revision;
			if (android) {
				void androidStatuses()
					.then((result) => {
						if (active && current === revision) setAndroidPermissions(result);
					})
					.catch(() => {});
			} else {
				void appleResourceStatuses()
					.then((result) => {
						if (active && current === revision) setStatuses(result);
					})
					.catch(() => {
						if (active && current === revision) setStatuses((previous) => previous ?? {});
					});
			}
		};
		const stop = subscribeForeground(() => {
			if (isForeground()) refresh();
		});
		const stopNativeFocus = subscribeNativeWindowFocus(refresh);
		const stopChanges = onLocalFilesChanged(refresh);
		refresh();
		return () => {
			active = false;
			stop();
			stopNativeFocus();
			stopChanges();
		};
	}, [apple, android]);
	const localFiles = useMemo(
		() => (context ? createLocalFilesAdapter(context, statuses, androidPermissions) : undefined),
		[context, statuses, androidPermissions],
	);
	return { localFiles, loading: loading || (apple && statuses === undefined) };
}

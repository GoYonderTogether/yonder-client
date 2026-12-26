import { deviceFileName } from "@yonder/chat-model";
import type { ConnectorInstance } from "@yonder/protocol";
import { previewKind } from "../preview/file-kind.ts";
import { lanDirectSupported } from "./device-links-preference.ts";
import { clearReachableLanPeer, getReachableLanPeer } from "./lan-direct-runtime.tsx";
import { invokeLocalFiles } from "./local-files.ts";

export interface NativeOpenResult {
	openedNative: boolean;
	url?: string;
	name: string;
	mimeType: string;
	size: number;
}

export type NativeViewerMode = "media" | "quicklook";

const AUTHORITATIVE_ERRORS = new Set(["permission_denied", "not_found", "conflict", "too_large", "unsupported_file"]);

export function isNativeIosViewerSupported(): boolean {
	return lanDirectSupported() && typeof navigator !== "undefined" && /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/** Decide whether a remote file path should open directly with iOS native AVPlayer / QuickLook. */
export function nativeViewerModeForPath(path: string, knownFile = false): NativeViewerMode | undefined {
	const name = deviceFileName(path);
	if (!name || (!knownFile && !name.includes("."))) return undefined;
	const kind = previewKind({ name, mimeType: "" });
	if (kind === "video" || kind === "audio") {
		// AVPlayer can open an unsupported container into a black sheet without surfacing a failure.
		return /\.(mp4|mov|m4v|3gp|mp3|m4a|aac|wav|flac|aiff?|caf)$/i.test(name) ? "media" : undefined;
	}
	if (/\.(csv|tsv)$/i.test(name)) return undefined;
	if (kind === "text" || kind === "markdown") return undefined;
	return "quicklook";
}

export async function clearNativeFileViewerCache(): Promise<void> {
	if (!lanDirectSupported()) return;
	await invokeLocalFiles("native_file_viewer_clear_cache").catch(() => {});
}

export async function tryOpenRemoteFileNatively({
	api,
	ownerId,
	source,
	path,
	knownFile = false,
	signal,
}: {
	api: { connectors: () => Promise<{ items: ConnectorInstance[] }> };
	ownerId: string | undefined;
	source: ConnectorInstance;
	path: string;
	knownFile?: boolean;
	signal?: AbortSignal;
}): Promise<{ handled: boolean; streamUrl?: string }> {
	if (!isNativeIosViewerSupported() || !ownerId || source.connectorId !== "local-files") {
		return { handled: false };
	}
	const mode = nativeViewerModeForPath(path, knownFile);
	if (!mode) return { handled: false };
	const peer = getReachableLanPeer(source.deviceId);
	if (!peer) return { handled: false };

	const { items } = await api.connectors();
	signal?.throwIfAborted();
	if (!items.some((item) => item.id === source.id && item.revision === source.revision)) {
		throw new Error("permission_denied");
	}

	const command = mode === "media" ? "native_open_remote_media" : "native_open_remote_quicklook";
	try {
		const result = await invokeLocalFiles<NativeOpenResult>(command, {
			target: {
				deviceId: peer.deviceId,
				ip: peer.ip,
				port: peer.port,
				tlsFingerprint: peer.tlsFingerprint,
			},
			request: {
				ownerId,
				connectionId: source.id,
				revision: source.revision,
				path,
			},
		});
		if (result.openedNative) return { handled: true };
		return { handled: false, ...(result.url ? { streamUrl: result.url } : {}) };
	} catch (error) {
		if (signal?.aborted) throw error;
		const reason = error instanceof Error ? error.message : String(error);
		if (AUTHORITATIVE_ERRORS.has(reason)) throw error;
		clearReachableLanPeer(source.deviceId);
		return { handled: false };
	}
}

// @vitest-environment jsdom

import type { ConnectorInstance } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	invoke: vi.fn(),
	peer: {
		deviceId: "dev_mac",
		ip: "192.168.120.113",
		port: 46976,
		tlsFingerprint: "ab".repeat(32),
		rttMs: 4,
		verifiedAt: Date.now(),
	} as
		| {
				deviceId: string;
				ip: string;
				port: number;
				tlsFingerprint: string;
				rttMs?: number;
				verifiedAt: number;
		  }
		| undefined,
	clearPeer: vi.fn(),
}));

vi.mock("./lan-direct-runtime.tsx", () => ({
	getReachableLanPeer: () => state.peer,
	clearReachableLanPeer: (id: string) => state.clearPeer(id),
}));

vi.mock("./local-files.ts", () => ({
	invokeLocalFiles: (...args: unknown[]) => state.invoke(...args),
}));

import { nativeViewerModeForPath, tryOpenRemoteFileNatively } from "./native-remote-file.ts";

const source: ConnectorInstance = {
	id: "con_mac_files",
	connectorId: "local-files",
	scope: "device",
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	revision: 1,
	deviceId: "dev_mac",
	deviceName: "MacBook Pro",
	name: "Mac",
	createdAt: "2026-12-25T00:00:00Z",
	currentDevice: false,
	status: "online",
};

beforeEach(() => {
	state.invoke.mockReset();
	state.clearPeer.mockReset();
	state.peer = {
		deviceId: "dev_mac",
		ip: "192.168.120.113",
		port: 46976,
		tlsFingerprint: "ab".repeat(32),
		rttMs: 4,
		verifiedAt: Date.now(),
	};
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("navigator", {
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15",
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

test("classifies media, quicklook, and text/directory paths accurately", () => {
	expect(nativeViewerModeForPath("~/Movies/clip.mp4")).toBe("media");
	expect(nativeViewerModeForPath("~/Music/song.m4a")).toBe("media");
	expect(nativeViewerModeForPath("~/Desktop/photo.HEIC")).toBe("quicklook");
	expect(nativeViewerModeForPath("~/Documents/report.pdf")).toBe("quicklook");
	expect(nativeViewerModeForPath("~/Documents/deck.pptx")).toBe("quicklook");
	expect(nativeViewerModeForPath("~/Documents/readme.md")).toBeUndefined();
	expect(nativeViewerModeForPath("~/Documents/notes.txt")).toBeUndefined();
	expect(nativeViewerModeForPath("~/Desktop/folder")).toBeUndefined();
	for (const path of ["LICENSE", "data.csv", "file.tsv", "script.ts", "film.avi", "film.mkv"]) {
		expect(nativeViewerModeForPath(path, true)).toBeUndefined();
	}
});

test("routes mp4 on iOS to native_open_remote_media after verifying cloud grant", async () => {
	const api = { connectors: vi.fn().mockResolvedValue({ items: [source] }) };
	state.invoke.mockResolvedValue({
		openedNative: true,
		url: "http://127.0.0.1:51234/stream/tok/clip.mp4",
		name: "clip.mp4",
		mimeType: "video/mp4",
		size: 52_428_800,
	});
	const result = await tryOpenRemoteFileNatively({
		api,
		ownerId: "usr_1",
		source,
		path: "~/Movies/clip.mp4",
	});
	expect(api.connectors).toHaveBeenCalledTimes(1);
	expect(state.invoke).toHaveBeenCalledWith("native_open_remote_media", {
		target: {
			deviceId: "dev_mac",
			ip: "192.168.120.113",
			port: 46976,
			tlsFingerprint: "ab".repeat(32),
		},
		request: {
			ownerId: "usr_1",
			connectionId: "con_mac_files",
			revision: 1,
			path: "~/Movies/clip.mp4",
		},
	});
	expect(result).toEqual({ handled: true });
});

test("routes image/pdf on iOS to native_open_remote_quicklook", async () => {
	const api = { connectors: vi.fn().mockResolvedValue({ items: [source] }) };
	state.invoke.mockResolvedValue({
		openedNative: true,
		name: "photo.jpg",
		mimeType: "image/jpeg",
		size: 4_000_000,
	});
	const result = await tryOpenRemoteFileNatively({
		api,
		ownerId: "usr_1",
		source,
		path: "~/Desktop/photo.jpg",
	});
	expect(state.invoke).toHaveBeenCalledWith(
		"native_open_remote_quicklook",
		expect.objectContaining({
			request: expect.objectContaining({ path: "~/Desktop/photo.jpg" }),
		}),
	);
	expect(result).toEqual({ handled: true });
});

test("clears stale LAN peer and falls back gracefully on transport error", async () => {
	const api = { connectors: vi.fn().mockResolvedValue({ items: [source] }) };
	state.invoke.mockRejectedValue(new Error("lan_connect_failed"));
	const result = await tryOpenRemoteFileNatively({
		api,
		ownerId: "usr_1",
		source,
		path: "~/Desktop/photo.jpg",
	});
	expect(state.clearPeer).toHaveBeenCalledWith("dev_mac");
	expect(result).toEqual({ handled: false });
});

test("propagates authoritative permission_denied without falling back", async () => {
	const api = { connectors: vi.fn().mockResolvedValue({ items: [source] }) };
	state.invoke.mockRejectedValue(new Error("permission_denied"));
	await expect(
		tryOpenRemoteFileNatively({
			api,
			ownerId: "usr_1",
			source,
			path: "~/Desktop/secret.pdf",
		}),
	).rejects.toThrow("permission_denied");
	expect(state.clearPeer).not.toHaveBeenCalled();
});

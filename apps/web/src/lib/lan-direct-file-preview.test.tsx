// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { act, render, waitFor } from "@testing-library/react";
import type { ConnectorInstance, DeviceLanPeerCandidate, ServerEvent } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	storage: new Map<string, string>([["yonder.device-links.opt-in.v2", "lan"]]),
	invoke: vi.fn(),
	send: vi.fn(),
	eventHandlers: new Set<(event: ServerEvent) => void>(),
	api: {
		connectors: vi.fn(),
		connectorFilePreview: vi.fn(),
		acknowledgeConnectorFilePreview: vi.fn(async () => ({ ok: true })),
		devices: vi.fn(async () => ({ items: [] })),
	},
	cache: new Map<string, unknown>(),
	context: { ownerId: "usr_1", deviceId: "dev_ios", sessionId: "ses_ios" },
	source: {
		id: "con_mac_files",
		connectorId: "local-files",
		scope: "folder",
		capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
		revision: 3,
		deviceId: "dev_mac",
		deviceName: "MacBook Pro",
		name: "Documents",
		createdAt: "2026-12-25T00:00:00Z",
		currentDevice: false,
		status: "online",
	} satisfies ConnectorInstance,
}));

const realtime = {
	status: "open" as const,
	send: state.send,
	subscribe: () => () => {},
	subscribeEvents: (handler: (event: ServerEvent) => void) => {
		state.eventHandlers.add(handler);
		return () => {
			state.eventHandlers.delete(handler);
		};
	},
};

vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ storage: state.storage, realtime, api: state.api }),
	usePerson: () => ({ id: "usr_1" }),
	chatCacheGeneration: () => 1,
	readChatCache: async (key: string) => state.cache.get(key),
	removeChatCache: async (key: string) => {
		state.cache.delete(key);
	},
	updateChatCache: async (key: string, updater: (prev: unknown) => unknown) => {
		const next = updater(state.cache.get(key));
		state.cache.set(key, next);
		return next;
	},
}));

vi.mock("./local-files.ts", () => ({
	localFilesSupported: () => false,
	onLocalFilesChanged: () => () => {},
	useLocalFilesContext: () => state.context,
	invokeLocalFiles: (...args: unknown[]) => state.invoke(...args),
}));

vi.mock("../preview/attachment-preview.tsx", () => ({
	downloadAttachment: vi.fn(),
}));

import { useDeviceFilePreview } from "./device-file-preview-session.ts";
import { clearReachableLanPeer, getReachableLanPeer, LanDirectRuntime } from "./lan-direct-runtime.tsx";

function PreviewHarness({
	path,
	onValue,
}: {
	path: string;
	onValue: (value: ReturnType<typeof useDeviceFilePreview>) => void;
}) {
	onValue(useDeviceFilePreview(state.source, path));
	return null;
}

function encodeTextPagePacket(name: string, content: string): ArrayBuffer {
	const bytes = new TextEncoder().encode(content);
	const sha = createHash("sha256").update(bytes).digest("hex");
	const header = new TextEncoder().encode(
		JSON.stringify({
			kind: "text_page",
			name,
			mimeType: "text/plain",
			sha256: sha,
			offset: 0,
			nextOffset: null,
			content,
			pageSha256: sha,
		}),
	);
	const packet = new Uint8Array(4 + header.byteLength);
	new DataView(packet.buffer).setUint32(0, header.byteLength, false);
	packet.set(header, 4);
	return packet.buffer;
}

function emitCandidates(peers: DeviceLanPeerCandidate[]) {
	const event: ServerEvent = {
		type: "lan.candidates",
		eventId: "evt_1",
		at: "2026-12-25T11:00:00.000Z",
		peers,
	};
	for (const handler of state.eventHandlers) handler(event);
}

const macCandidate: DeviceLanPeerCandidate = {
	deviceId: "dev_mac",
	sessionId: "ses_mac",
	deviceName: "MacBook Pro",
	platform: "macos",
	tlsFingerprint: "ab".repeat(32),
	endpoints: [{ ip: "192.168.1.20", port: 45976, ifaceKind: "wifi" }],
};

beforeEach(() => {
	state.storage.set("yonder.device-links.opt-in.v2", "lan");
	state.cache.clear();
	state.send.mockClear();
	state.invoke.mockReset();
	state.api.connectors.mockReset();
	state.api.connectorFilePreview.mockReset();
	state.api.connectors.mockResolvedValue({ items: [state.source] });
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("navigator", {
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15",
	});
});

afterEach(() => {
	clearReachableLanPeer("dev_mac");
	state.eventHandlers.clear();
	vi.unstubAllGlobals();
});

test("LanDirectRuntime caches reachable endpoint and strips endpoint before lan.peers.report", async () => {
	state.invoke.mockImplementation(async (command: string) => {
		if (command === "lan_direct_start") {
			return { tlsFingerprint: "cd".repeat(32), endpoints: [{ ip: "192.168.1.15", port: 45976, ifaceKind: "wifi" }] };
		}
		if (command === "lan_direct_probe_peers") {
			return [
				{
					peerDeviceId: "dev_mac",
					reachable: true,
					rttMs: 4,
					transport: "lan_tls",
					proxyBypassed: true,
					verifiedAt: "2026-12-25T11:00:00.000Z",
					endpoint: { ip: "192.168.1.20", port: 45976, ifaceKind: "wifi" },
				},
			];
		}
		return undefined;
	});

	const { unmount } = render(<LanDirectRuntime />);
	await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_ios" }));

	await act(async () => {
		emitCandidates([macCandidate]);
	});

	await waitFor(() => expect(getReachableLanPeer("dev_mac")).toBeDefined());
	expect(getReachableLanPeer("dev_mac")).toMatchObject({
		deviceId: "dev_mac",
		ip: "192.168.1.20",
		port: 45976,
		tlsFingerprint: "ab".repeat(32),
		rttMs: 4,
	});

	const reportCall = state.send.mock.calls.find(([msg]) => msg?.type === "lan.peers.report");
	expect(reportCall).toBeDefined();
	const reportedPeer = reportCall?.[0].peers[0];
	expect(reportedPeer).toEqual({
		peerDeviceId: "dev_mac",
		reachable: true,
		rttMs: 4,
		transport: "lan_tls",
		proxyBypassed: true,
		verifiedAt: "2026-12-25T11:00:00.000Z",
	});
	expect(reportedPeer && "endpoint" in reportedPeer).toBe(false);

	unmount();
	expect(getReachableLanPeer("dev_mac")).toBeUndefined();
});

test("useDeviceFilePreview on iOS uses encrypted LAN direct after cloud grant check and skips cloud download", async () => {
	const packet = encodeTextPagePacket("notes.md", "hello from mac over encrypted lan");
	state.invoke.mockImplementation(async (command: string) => {
		if (command === "lan_direct_start") {
			return { tlsFingerprint: "cd".repeat(32), endpoints: [{ ip: "192.168.1.15", port: 45976 }] };
		}
		if (command === "lan_direct_probe_peers") {
			return [
				{
					peerDeviceId: "dev_mac",
					reachable: true,
					rttMs: 3,
					transport: "lan_tls",
					proxyBypassed: true,
					verifiedAt: "2026-12-25T11:00:00.000Z",
					endpoint: { ip: "192.168.1.20", port: 45976 },
				},
			];
		}
		if (command === "lan_direct_fetch_file_preview") {
			return packet;
		}
		return undefined;
	});

	let latest: ReturnType<typeof useDeviceFilePreview> | undefined;

	const runtime = render(<LanDirectRuntime />);
	await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_ios" }));
	await act(async () => emitCandidates([macCandidate]));
	await waitFor(() => expect(getReachableLanPeer("dev_mac")).toBeDefined());

	render(
		<PreviewHarness
			path="notes.md"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() => expect(latest?.progress.checking).toBe(false));

	expect(state.api.connectors).toHaveBeenCalled();
	expect(state.invoke).toHaveBeenCalledWith("lan_direct_fetch_file_preview", {
		target: {
			deviceId: "dev_mac",
			ip: "192.168.1.20",
			port: 45976,
			tlsFingerprint: "ab".repeat(32),
		},
		request: {
			ownerId: "usr_1",
			connectionId: "con_mac_files",
			revision: 3,
			path: "notes.md",
			args: { textPage: { offset: 0 } },
		},
	});
	expect(state.api.connectorFilePreview).not.toHaveBeenCalled();
	expect(latest?.document && "head" in latest.document ? latest.document.head : undefined).toMatchObject({
		kind: "text_page",
		content: "hello from mac over encrypted lan",
	});
	runtime.unmount();
});

test("useDeviceFilePreview clears stale peer and falls back to cloud on LAN transport error", async () => {
	const fallbackContent = "hello from cloud fallback";
	const fallbackSha = createHash("sha256").update(fallbackContent).digest("hex");
	state.invoke.mockImplementation(async (command: string) => {
		if (command === "lan_direct_start") {
			return { tlsFingerprint: "cd".repeat(32), endpoints: [{ ip: "192.168.1.15", port: 45976 }] };
		}
		if (command === "lan_direct_probe_peers") {
			return [
				{
					peerDeviceId: "dev_mac",
					reachable: true,
					rttMs: 5,
					transport: "lan_tls",
					proxyBypassed: true,
					verifiedAt: "2026-12-25T11:00:00.000Z",
					endpoint: { ip: "192.168.1.20", port: 45976 },
				},
			];
		}
		if (command === "lan_direct_fetch_file_preview") {
			throw new Error("lan_connect_failed");
		}
		return undefined;
	});
	state.api.connectorFilePreview.mockResolvedValue({
		kind: "text_page",
		name: "notes.md",
		mimeType: "text/plain",
		sha256: fallbackSha,
		offset: 0,
		nextOffset: null,
		content: fallbackContent,
		pageSha256: fallbackSha,
	});

	let latest: ReturnType<typeof useDeviceFilePreview> | undefined;

	const runtime = render(<LanDirectRuntime />);
	await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_ios" }));
	await act(async () => emitCandidates([macCandidate]));
	await waitFor(() => expect(getReachableLanPeer("dev_mac")).toBeDefined());

	render(
		<PreviewHarness
			path="notes.md"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() => expect(latest?.progress.checking).toBe(false));

	expect(getReachableLanPeer("dev_mac")).toBeUndefined();
	expect(state.api.connectorFilePreview).toHaveBeenCalledTimes(1);
	expect(latest?.document && "head" in latest.document ? latest.document.head : undefined).toMatchObject({
		kind: "text_page",
		content: fallbackContent,
	});
	runtime.unmount();
});

test("useDeviceFilePreview surfaces authoritative permission_denied without cloud fallback", async () => {
	state.invoke.mockImplementation(async (command: string) => {
		if (command === "lan_direct_start") {
			return { tlsFingerprint: "cd".repeat(32), endpoints: [{ ip: "192.168.1.15", port: 45976 }] };
		}
		if (command === "lan_direct_probe_peers") {
			return [
				{
					peerDeviceId: "dev_mac",
					reachable: true,
					rttMs: 2,
					transport: "lan_tls",
					proxyBypassed: true,
					verifiedAt: "2026-12-25T11:00:00.000Z",
					endpoint: { ip: "192.168.1.20", port: 45976 },
				},
			];
		}
		if (command === "lan_direct_fetch_file_preview") {
			throw new Error("permission_denied");
		}
		return undefined;
	});

	let latest: ReturnType<typeof useDeviceFilePreview> | undefined;

	const runtime = render(<LanDirectRuntime />);
	await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_ios" }));
	await act(async () => emitCandidates([macCandidate]));
	await waitFor(() => expect(getReachableLanPeer("dev_mac")).toBeDefined());

	render(
		<PreviewHarness
			path="secret.md"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() => expect(latest?.progress.checking).toBe(false));

	expect(state.api.connectorFilePreview).not.toHaveBeenCalled();
	expect(latest?.progress.status).toBe("deviceFiles.unavailable");
	expect(latest?.document).toBeUndefined();
	runtime.unmount();
});

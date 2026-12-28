// @vitest-environment jsdom

import { Blob as NodeBlob } from "node:buffer";
import { createHash } from "node:crypto";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ConnectorInstance, DeviceLanPeerCandidate, ServerEvent } from "@yonder/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	storage: new Map<string, string>([["yonder.device-links.opt-in.v2", "lan"]]),
	invoke: vi.fn(),
	send: vi.fn(),
	statusHandlers: new Set<() => void>(),
	eventHandlers: new Set<(event: ServerEvent) => void>(),
	api: {
		connectors: vi.fn(),
		connectorFilePreview: vi.fn(),
		acknowledgeConnectorFilePreview: vi.fn(async () => ({ ok: true })),
		devices: vi.fn(async () => ({ items: [] })),
	},
	cache: new Map<string, unknown>(),
	cacheRead: vi.fn(),
	cacheKeys: vi.fn(async () => []),
	commit: undefined as Promise<void> | undefined,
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
	subscribe: (handler: () => void) => {
		state.statusHandlers.add(handler);
		return () => state.statusHandlers.delete(handler);
	},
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
	readChatCache: async (key: string) => {
		state.cacheRead(key);
		return state.cache.get(key);
	},
	chatCacheKeys: state.cacheKeys,
	removeChatCache: async (key: string) => {
		state.cache.delete(key);
	},
	updateChatCache: async (key: string, updater: (prev: unknown) => unknown) => {
		await state.commit;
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
	state.cacheRead.mockClear();
	state.cacheKeys.mockClear();
	state.commit = undefined;
	state.api.acknowledgeConnectorFilePreview.mockClear();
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
	state.statusHandlers.clear();
	state.context.ownerId = "usr_1";
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

test("iOS simultaneous foreground and socket open reuse one listener without a trailing stop", async () => {
	const native = deferred();
	state.invoke.mockImplementation(async (command) => {
		if (command === "lan_direct_start") {
			await native.promise;
			return { tlsFingerprint: "live", endpoints: macCandidate.endpoints };
		}
	});
	const runtime = render(<LanDirectRuntime />);
	await waitFor(() => expect(state.invoke).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_ios" }));
	await act(async () => {
		window.dispatchEvent(new Event("yonder-foreground"));
		for (const handler of state.statusHandlers) handler();
		native.resolve();
	});
	expect(state.invoke.mock.calls.map(([command]) => command)).toEqual(["lan_direct_start"]);
	expect(state.send).toHaveBeenCalledWith(expect.objectContaining({ type: "lan.announce", tlsFingerprint: "live" }));
	runtime.unmount();
});

test.each(["foreground", "account", "opt-out"])("iOS %s waits for old start and stop before restart", async (mode) => {
	const start = deferred();
	const stop = deferred();
	let starts = 0;
	state.invoke.mockImplementation(async (command) => {
		if (command === "lan_direct_start") {
			const id = ++starts;
			if (id === 1) await start.promise;
			return { tlsFingerprint: String(id), endpoints: macCandidate.endpoints };
		}
		if (command === "lan_direct_stop") await stop.promise;
	});
	const runtime = render(<LanDirectRuntime />);
	await waitFor(() => expect(starts).toBe(1));
	if (mode === "account") {
		state.context.ownerId = "usr_2";
		runtime.rerender(<LanDirectRuntime />);
	} else if (mode === "foreground") {
		const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		visible.mockReturnValue("visible");
		document.dispatchEvent(new Event("visibilitychange"));
	} else {
		for (const value of ["0", "lan"]) {
			state.storage.set("yonder.device-links.opt-in.v2", value);
			act(() => {
				window.dispatchEvent(new Event("yonder:device-links-preference-changed"));
			});
		}
	}
	const calls = () => state.invoke.mock.calls.map(([command]) => command).filter((cmd) => cmd.startsWith("lan_"));
	expect(calls()).toEqual(["lan_direct_start"]);
	await act(async () => start.resolve());
	expect(calls()).toEqual(["lan_direct_start", "lan_direct_stop"]);
	await act(async () => stop.resolve());
	expect(calls()).toEqual(["lan_direct_start", "lan_direct_stop", "lan_direct_start"]);
	expect(state.send.mock.calls.map(([msg]) => msg.tlsFingerprint).filter(Boolean)).toEqual(["2"]);
	runtime.unmount();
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

test("non-LAN signed media is displayed after verification while acknowledgment waits for disk", async () => {
	vi.stubGlobal("Blob", NodeBlob);
	const body = new TextEncoder().encode("media");
	const sha256 = createHash("sha256").update(body).digest("hex");
	let release = () => {};
	state.commit = new Promise<void>((resolve) => {
		release = resolve;
	});
	state.api.connectorFilePreview.mockResolvedValue({
		kind: "download",
		sha256,
		name: "video.mp4",
		size: body.length,
		mimeType: "video/mp4",
		url: "https://media.invalid/video",
		receipt: "receipt",
	});
	const download = vi.fn(async () => ({ ok: true, arrayBuffer: async () => body.buffer }));
	vi.stubGlobal("fetch", download);
	let latest: ReturnType<typeof useDeviceFilePreview> | undefined;
	const reader = render(
		<PreviewHarness
			path="video.mp4"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() => expect(latest?.progress.checking).toBe(false));
	expect(latest?.document).toMatchObject({ head: { name: "video.mp4", sha256 } });
	expect(download).toHaveBeenCalledWith(
		"https://media.invalid/video",
		expect.objectContaining({ credentials: "omit" }),
	);
	expect(state.api.acknowledgeConnectorFilePreview).not.toHaveBeenCalled();
	release();
	await waitFor(() => expect(state.api.acknowledgeConnectorFilePreview).toHaveBeenCalledTimes(1));
	reader.unmount();
	state.api.connectorFilePreview.mockResolvedValue({ kind: "unchanged", sha256 });
	const reopened = render(
		<PreviewHarness
			path="video.mp4"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() =>
		expect(state.api.connectorFilePreview).toHaveBeenLastCalledWith(
			state.source.id,
			expect.objectContaining({ knownSha256: sha256 }),
			expect.anything(),
		),
	);
	expect(latest?.document).toMatchObject({ head: { name: "video.mp4", sha256 } });
	expect(download).toHaveBeenCalledTimes(1);
	reopened.unmount();
});

test("non-LAN media rejects an incorrect digest and surfaces the transfer limit", async () => {
	vi.stubGlobal("Blob", NodeBlob);
	state.api.connectorFilePreview
		.mockResolvedValueOnce({
			kind: "file",
			sha256: "0".repeat(64),
			name: "video.mp4",
			blob: new Blob(["not verified"]),
		})
		.mockRejectedValueOnce("too_large");
	let latest: ReturnType<typeof useDeviceFilePreview> | undefined;
	const reader = render(
		<PreviewHarness
			path="video.mp4"
			onValue={(v) => {
				latest = v;
			}}
		/>,
	);
	await waitFor(() => expect(latest?.progress.status).toBe("deviceFiles.verifyFailed"));
	expect(latest?.document).toBeUndefined();
	await act(async () => latest?.refresh());
	await waitFor(() => expect(latest?.progress.status).toBe("deviceFiles.requiresDirect"));
	expect(latest?.document).toBeUndefined();
	expect(state.cache.size).toBe(0);
	reader.unmount();
});

function Folder({ path }: { path: string }) {
	const { readerRef, document, progress } = useDeviceFilePreview(state.source, path, true);
	return <section ref={readerRef}>{document ? "listed" : progress.status}</section>;
}

test("two mounted iOS directories refresh only the top layer and recheck the parent grant on return", async () => {
	const header = new TextEncoder().encode(JSON.stringify({ kind: "directory", entries: [] }));
	const packet = new Uint8Array(header.length + 4);
	new DataView(packet.buffer).setUint32(0, header.length, false);
	packet.set(header, 4);
	state.invoke.mockImplementation(async (command) => {
		if (command === "lan_direct_start") return { tlsFingerprint: "local", endpoints: macCandidate.endpoints };
		if (command === "lan_direct_probe_peers")
			return [{ peerDeviceId: macCandidate.deviceId, reachable: true, endpoint: macCandidate.endpoints[0] }];
		if (command === "lan_direct_fetch_file_preview") return packet.buffer;
	});
	const runtime = render(<LanDirectRuntime />);
	await act(async () => emitCandidates([macCandidate]));
	await waitFor(() => expect(getReachableLanPeer(macCandidate.deviceId)).toBeDefined());
	const tree = (covered: boolean) => (
		<>
			<div data-page-layer="parent" inert={covered}>
				<Folder path="parent" />
			</div>
			{covered && (
				<div data-page-layer="child">
					<Folder path="parent/child" />
				</div>
			)}
		</>
	);
	const view = render(tree(false));
	await waitFor(() => expect(view.container.textContent).toBe("listed"));
	view.rerender(tree(true));
	await waitFor(() => expect(view.container.textContent).toBe("listedlisted"));
	state.api.connectors.mockClear();
	state.invoke.mockClear();
	await act(async () => {
		for (const handler of state.eventHandlers)
			handler({ type: "connectors.changed", eventId: "evt", at: new Date().toISOString() });
	});
	expect(state.api.connectors).toHaveBeenCalledTimes(1);
	expect(state.invoke).toHaveBeenCalledTimes(1);
	expect(state.invoke.mock.calls[0]?.[1].request.path).toBe("parent/child");
	expect(view.container.querySelector("[inert]")?.textContent).toBe("");
	expect(state.cacheRead).not.toHaveBeenCalled();
	expect(state.cacheKeys).not.toHaveBeenCalled();
	state.api.connectors.mockResolvedValueOnce({ items: [] });
	view.rerender(tree(false));
	await waitFor(() => expect(view.container.textContent).toBe("deviceFiles.unavailable"));
	expect(state.api.connectors).toHaveBeenCalledTimes(2);
	expect(state.invoke).toHaveBeenCalledTimes(1);
	expect(state.api.connectorFilePreview).not.toHaveBeenCalled();
	runtime.unmount();
	view.unmount();
});

test("a known directory can become a file and starts using verified caching only then", async () => {
	const content = "hello";
	const sha256 = createHash("sha256").update(content).digest("hex");
	state.api.connectorFilePreview
		.mockResolvedValueOnce({
			kind: "text_page",
			name: "notes.md",
			mimeType: "text/plain",
			sha256,
			offset: 0,
			nextOffset: null,
			content,
			pageSha256: sha256,
		})
		.mockResolvedValueOnce({ kind: "unchanged", sha256 });
	const view = render(<Folder path="notes.md" />);
	await waitFor(() => expect(view.container.textContent).toBe("listed"));
	expect(state.cacheRead).not.toHaveBeenCalled();
	expect(state.cache.size).toBe(1);
	await act(async () => {
		window.dispatchEvent(new Event("yonder-foreground"));
	});
	expect(state.api.connectorFilePreview).toHaveBeenLastCalledWith(
		state.source.id,
		expect.objectContaining({ knownSha256: sha256 }),
		expect.anything(),
	);
	view.unmount();
});

test("an uncached chat thumbnail never asks the remote device for an original", async () => {
	const { result } = renderHook(() => useDeviceFilePreview(state.source, "photo.jpg", false, true));
	await waitFor(() => expect(result.current.progress.checking).toBe(false));
	expect(state.cacheRead).toHaveBeenCalled();
	expect(state.api.connectorFilePreview).not.toHaveBeenCalled();
	expect(state.invoke).not.toHaveBeenCalled();
});

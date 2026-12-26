import type { DeviceLanEndpoint, DeviceLanPeerCandidate, DeviceLanPeerLink, ServerEvent } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect } from "react";
import { lanDirectSupported, setLanUnavailable, useDeviceLinksEnabled } from "./device-links-preference.ts";
import { isForeground, subscribeForeground } from "./foreground.ts";
import { invokeLocalFiles, useLocalFilesContext } from "./local-files.ts";

interface LanStarted {
	tlsFingerprint: string;
	endpoints: DeviceLanEndpoint[];
}

interface NativeProbedLanPeer extends DeviceLanPeerLink {
	endpoint?: DeviceLanEndpoint;
}

export interface ReachableLanPeer {
	deviceId: string;
	ip: string;
	port: number;
	tlsFingerprint: string;
	rttMs?: number | undefined;
	verifiedAt: number;
}

const REPROBE_INTERVAL_MS = 30_000;
const reachableLanPeers = new Map<string, ReachableLanPeer>();

export function getReachableLanPeer(deviceId: string): ReachableLanPeer | undefined {
	return reachableLanPeers.get(deviceId);
}

export function clearReachableLanPeer(deviceId: string): void {
	reachableLanPeers.delete(deviceId);
}

// Native start can reuse the very same listener. Order all transitions, including
// sign-out and React remounts, and never compensate a stale start with a late stop.
let generation = 0;
let transition: Promise<void> | undefined;
let stopping: Promise<void> | undefined;

function serialize(run: () => Promise<void>): Promise<void> {
	const next = transition ? transition.then(run, run) : run();
	transition = next;
	const release = () => {
		if (transition === next) transition = undefined;
		if (stopping === next) stopping = undefined;
	};
	void next.then(release, release);
	return next;
}

export function stopLanDirect(): Promise<void> {
	reachableLanPeers.clear();
	generation++;
	if (!lanDirectSupported()) return Promise.resolve();
	if (stopping && stopping === transition) return stopping;
	stopping = serialize(async () => {
		await Promise.allSettled([invokeLocalFiles("lan_direct_stop"), invokeLocalFiles("native_file_viewer_clear_cache")]);
	});
	return stopping;
}

/**
 * Runs native proxy-bypassed LAN discovery & peer reachability probing on Desktop, iOS and Android.
 * Never opens LAN requests from the WebView; Rust handles direct RFC 1918 sockets for known peers.
 */
export function LanDirectRuntime(): null {
	const [enabled] = useDeviceLinksEnabled();
	const { realtime } = useData();
	const context = useLocalFilesContext();
	const deviceId = context?.deviceId;
	const ownerId = context?.ownerId;

	useEffect(() => {
		if (!lanDirectSupported()) return;
		if (!enabled || !deviceId || !ownerId) {
			reachableLanPeers.clear();
			if (realtime.status === "open") {
				realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
				realtime.send({ type: "lan.peers.report", peers: [] });
			}
			void stopLanDirect();
			return;
		}
		let peers: readonly DeviceLanPeerCandidate[] = [];
		let active = true;
		let epoch = generation;
		let starting = false;
		let probing = false;
		let started: LanStarted | null = null;
		const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
		const isCurrent = (expected = epoch) => active && expected === generation && epoch === generation;

		const announce = () => {
			if (!isCurrent() || !started || realtime.status !== "open") return;
			realtime.send({
				type: "lan.announce",
				tlsFingerprint: started.tlsFingerprint,
				endpoints: started.endpoints,
			});
		};

		const probe = async (candidates: readonly DeviceLanPeerCandidate[]) => {
			if (!started || !isCurrent() || probing || candidates.length === 0 || realtime.status !== "open") return;
			if (mobile && !isForeground()) return;
			const probeEpoch = epoch;
			probing = true;
			try {
				const rawPeers = await invokeLocalFiles<NativeProbedLanPeer[]>("lan_direct_probe_peers", {
					candidates: candidates.map((candidate) => ({
						deviceId: candidate.deviceId,
						tlsFingerprint: candidate.tlsFingerprint,
						endpoints: candidate.endpoints,
					})),
				});
				if (!isCurrent(probeEpoch)) return;
				const fingerprints = new Map(candidates.map((candidate) => [candidate.deviceId, candidate.tlsFingerprint]));
				const now = Date.now();
				const reported: DeviceLanPeerLink[] = [];
				for (const item of rawPeers) {
					const { endpoint, ...link } = item;
					const tlsFingerprint = fingerprints.get(item.peerDeviceId);
					if (item.reachable && endpoint && tlsFingerprint) {
						reachableLanPeers.set(item.peerDeviceId, {
							deviceId: item.peerDeviceId,
							ip: endpoint.ip,
							port: endpoint.port,
							tlsFingerprint,
							...(item.rttMs !== undefined ? { rttMs: item.rttMs } : {}),
							verifiedAt: now,
						});
					} else {
						reachableLanPeers.delete(item.peerDeviceId);
					}
					reported.push(link);
				}
				if (realtime.status === "open") {
					realtime.send({ type: "lan.peers.report", peers: reported });
				}
			} catch {
				// Best-effort LAN probing; failures leave peer reachability unchanged/false.
			} finally {
				if (isCurrent(probeEpoch)) probing = false;
			}
		};

		const start = () => {
			if (!isCurrent() || started || starting || (mobile && !isForeground())) return;
			const startEpoch = epoch;
			starting = true;
			void serialize(async () => {
				try {
					if (!isCurrent(startEpoch)) return;
					const result = await invokeLocalFiles<LanStarted>("lan_direct_start", { deviceId });
					if (!isCurrent(startEpoch)) return;
					started = result;
					setLanUnavailable(!result.endpoints.length);
					announce();
					if (peers.length > 0) void probe(peers);
				} catch {
					if (isCurrent(startEpoch)) setLanUnavailable(true);
				} finally {
					if (isCurrent(startEpoch)) starting = false;
				}
			});
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (!isCurrent()) return;
			if (event.type === "lan.candidates") {
				peers = event.peers;
				const activeIds = new Set(event.peers.map((peer) => peer.deviceId));
				for (const peerId of reachableLanPeers.keys()) {
					if (!activeIds.has(peerId)) reachableLanPeers.delete(peerId);
				}
				if (event.peers.length > 0) void probe(event.peers);
			}
		});

		const stopStatus = realtime.subscribe(() => {
			if (realtime.status === "open") {
				if (started) announce();
				else start();
			}
		});

		const stopForeground = mobile
			? subscribeForeground(() => {
					if (!isCurrent()) return;
					if (isForeground()) {
						start();
					} else {
						starting = false;
						probing = false;
						started = null;
						reachableLanPeers.clear();
						if (realtime.status === "open") {
							realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
							realtime.send({ type: "lan.peers.report", peers: [] });
						}
						void stopLanDirect();
						epoch = generation;
					}
				})
			: undefined;

		const interval = setInterval(() => {
			if (peers.length > 0) void probe(peers);
		}, REPROBE_INTERVAL_MS);

		start();

		return () => {
			active = false;
			setLanUnavailable(false);
			reachableLanPeers.clear();
			clearInterval(interval);
			stopEvents();
			stopStatus();
			stopForeground?.();
			if (started && realtime.status === "open") {
				realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
				realtime.send({ type: "lan.peers.report", peers: [] });
			}
			if (epoch === generation) void stopLanDirect();
		};
	}, [enabled, deviceId, ownerId, realtime]);

	return null;
}

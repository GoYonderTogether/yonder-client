import type { DeviceLanEndpoint, DeviceLanPeerCandidate, DeviceLanPeerLink, ServerEvent } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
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

export async function stopLanDirect(): Promise<void> {
	reachableLanPeers.clear();
	if (!lanDirectSupported()) return;
	await invokeLocalFiles("native_file_viewer_clear_cache").catch(() => {});
	await invokeLocalFiles("lan_direct_stop").catch(() => {});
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
	const candidatesRef = useRef<readonly DeviceLanPeerCandidate[]>([]);
	const probingRef = useRef(false);
	const epochRef = useRef(0);

	useEffect(() => {
		const effectEpoch = ++epochRef.current;
		if (!lanDirectSupported()) return;
		if (!enabled || !deviceId || !ownerId) {
			candidatesRef.current = [];
			reachableLanPeers.clear();
			if (realtime.status === "open") {
				realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
				realtime.send({ type: "lan.peers.report", peers: [] });
			}
			void stopLanDirect();
			return;
		}
		candidatesRef.current = [];
		let active = true;
		let foregroundEpoch = 0;
		let started: LanStarted | null = null;
		const mobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
		const isCurrent = (fgEpoch = foregroundEpoch) =>
			active && epochRef.current === effectEpoch && foregroundEpoch === fgEpoch;

		const announce = () => {
			if (!active || !started || realtime.status !== "open") return;
			realtime.send({
				type: "lan.announce",
				tlsFingerprint: started.tlsFingerprint,
				endpoints: started.endpoints,
			});
		};

		const probe = async (candidates: readonly DeviceLanPeerCandidate[]) => {
			if (!started || !active || probingRef.current || candidates.length === 0 || realtime.status !== "open") return;
			if (mobile && !isForeground()) return;
			probingRef.current = true;
			try {
				const rawPeers = await invokeLocalFiles<NativeProbedLanPeer[]>("lan_direct_probe_peers", {
					candidates: candidates.map((candidate) => ({
						deviceId: candidate.deviceId,
						tlsFingerprint: candidate.tlsFingerprint,
						endpoints: candidate.endpoints,
					})),
				});
				if (!active) return;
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
				probingRef.current = false;
			}
		};

		const start = async () => {
			if (mobile && !isForeground()) return;
			const startFgEpoch = ++foregroundEpoch;
			try {
				const result = await invokeLocalFiles<LanStarted>("lan_direct_start", {
					deviceId,
				});
				if (!isCurrent(startFgEpoch) || (mobile && !isForeground())) {
					void invokeLocalFiles("lan_direct_stop").catch(() => {});
					return;
				}
				started = result;
				setLanUnavailable(!result.endpoints.length);
				announce();
				if (candidatesRef.current.length > 0) void probe(candidatesRef.current);
			} catch {
				if (isCurrent(startFgEpoch)) setLanUnavailable(true);
			}
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (!active) return;
			if (event.type === "lan.candidates") {
				candidatesRef.current = event.peers;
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
				else void start();
			}
		});

		const stopForeground = mobile
			? subscribeForeground(() => {
					if (!active || epochRef.current !== effectEpoch) return;
					if (isForeground()) {
						void start();
					} else {
						foregroundEpoch++;
						started = null;
						reachableLanPeers.clear();
						if (realtime.status === "open") {
							realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
							realtime.send({ type: "lan.peers.report", peers: [] });
						}
						void invokeLocalFiles("native_file_viewer_clear_cache").catch(() => {});
						void invokeLocalFiles("lan_direct_stop").catch(() => {});
					}
				})
			: undefined;

		const interval = setInterval(() => {
			if (candidatesRef.current.length > 0) void probe(candidatesRef.current);
		}, REPROBE_INTERVAL_MS);

		void start();

		return () => {
			active = false;
			setLanUnavailable(false);
			foregroundEpoch++;
			candidatesRef.current = [];
			reachableLanPeers.clear();
			clearInterval(interval);
			stopEvents();
			stopStatus();
			stopForeground?.();
			if (started && realtime.status === "open") {
				realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
				realtime.send({ type: "lan.peers.report", peers: [] });
			}
			void invokeLocalFiles("native_file_viewer_clear_cache").catch(() => {});
			void invokeLocalFiles("lan_direct_stop").catch(() => {});
		};
	}, [enabled, deviceId, ownerId, realtime]);

	return null;
}

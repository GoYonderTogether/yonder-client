import type { DeviceLanEndpoint, DeviceLanPeerCandidate, DeviceLanPeerLink, ServerEvent } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { isContactWindow } from "./contact-window.ts";
import { useDeviceLinksEnabled } from "./device-links-preference.ts";
import { isForeground, subscribeForeground } from "./foreground.ts";
import { isTauri } from "./keychain.ts";
import { invokeLocalFiles, useLocalFilesContext } from "./local-files.ts";

interface LanStarted {
	tlsFingerprint: string;
	endpoints: DeviceLanEndpoint[];
}

const REPROBE_INTERVAL_MS = 30_000;

export function lanDirectSupported(): boolean {
	return isTauri() && !isContactWindow();
}

export async function stopLanDirect(): Promise<void> {
	if (!lanDirectSupported()) return;
	await invokeLocalFiles("lan_direct_stop").catch(() => {});
}

/**
 * Runs native proxy-bypassed LAN discovery & peer reachability probing on Desktop, iOS and Android.
 * Never opens LAN requests from the WebView; Rust handles direct RFC 1918 sockets and UDP beacons.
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
			if (!active || probingRef.current || candidates.length === 0 || realtime.status !== "open") return;
			if (mobile && !isForeground()) return;
			probingRef.current = true;
			try {
				const peers = await invokeLocalFiles<DeviceLanPeerLink[]>("lan_direct_probe_peers", {
					candidates: candidates.map((candidate) => ({
						deviceId: candidate.deviceId,
						tlsFingerprint: candidate.tlsFingerprint,
						endpoints: candidate.endpoints,
					})),
				});
				if (active && realtime.status === "open") {
					realtime.send({ type: "lan.peers.report", peers });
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
				announce();
				if (candidatesRef.current.length > 0) void probe(candidatesRef.current);
			} catch {
				// Local network permission denied or no LAN interfaces available.
			}
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (!active) return;
			if (event.type === "lan.candidates") {
				candidatesRef.current = event.peers;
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
						if (realtime.status === "open") {
							realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
							realtime.send({ type: "lan.peers.report", peers: [] });
						}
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
			foregroundEpoch++;
			candidatesRef.current = [];
			clearInterval(interval);
			stopEvents();
			stopStatus();
			stopForeground?.();
			if (started && realtime.status === "open") {
				realtime.send({ type: "lan.announce", tlsFingerprint: "", endpoints: [] });
				realtime.send({ type: "lan.peers.report", peers: [] });
			}
			void invokeLocalFiles("lan_direct_stop").catch(() => {});
		};
	}, [enabled, deviceId, ownerId, realtime]);

	return null;
}

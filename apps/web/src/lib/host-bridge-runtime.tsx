import type { HostBridgeTarget, ServerEvent } from "@yonder/protocol";
import { useApi, useData, useSessionStore } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { isContactWindow } from "./contact-window.ts";
import { useDeviceLinksEnabled } from "./device-links-preference.ts";
import { isTauri } from "./keychain.ts";
import { invokeLocalFiles, localFilesSupported, useLocalFilesContext } from "./local-files.ts";

interface BridgeStarted {
	port: number;
	bridgeId: string;
}

interface AttestedEvent {
	challengeId: string;
	bridgeId: string;
}

const LOOPBACK_MIN_PORT = 45_974;
const LOOPBACK_MAX_PORT = 45_979;
const ATTEST_TIMEOUT_MS = 2_500;
const FOCUS_TIMEOUT_MS = 2_000;

export function isValidBridgePort(port: number): boolean {
	return Number.isInteger(port) && port >= LOOPBACK_MIN_PORT && port <= LOOPBACK_MAX_PORT;
}

export async function stopHostBridge(): Promise<void> {
	if (!localFilesSupported()) return;
	await invokeLocalFiles("host_bridge_stop").catch(() => {});
}

export async function focusSameHostDesktop(port: number, focusNonce: string): Promise<boolean> {
	if (isTauri() || !isValidBridgePort(port) || !focusNonce) return false;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FOCUS_TIMEOUT_MS);
	try {
		const response = await fetch(`http://127.0.0.1:${port}/v1/bridge/focus`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ focusNonce }),
			signal: controller.signal,
		});
		return response.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export async function attestSameHostTargets(
	targets: readonly HostBridgeTarget[],
	createChallenge: () => Promise<{ challengeId: string; webToken: string }>,
	fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
	const validTargets = targets.filter((target) => isValidBridgePort(target.port));
	if (validTargets.length === 0) return false;
	const challenge = await createChallenge().catch(() => null);
	if (!challenge?.challengeId || !challenge.webToken) return false;
	const uniquePorts = [...new Set(validTargets.map((target) => target.port))];
	let matched = false;
	await Promise.all(
		uniquePorts.map(async (port) => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), ATTEST_TIMEOUT_MS);
			try {
				const response = await fetchImpl(`http://127.0.0.1:${port}/v1/bridge/attest`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ challengeId: challenge.challengeId, webToken: challenge.webToken }),
					signal: controller.signal,
				});
				if (response.ok) matched = true;
			} catch {
				// Expected when the target desktop is on another machine or loopback is unreachable.
			} finally {
				clearTimeout(timer);
			}
		}),
	);
	return matched;
}

/**
 * Coordinates same-host Web <-> Desktop proof without any user setup:
 * - On Desktop Tauri: runs the loopback-only bridge (`127.0.0.1:45974..45979`), registers with
 *   the realtime hub, forwards single-use challenges/focus nonces to Rust, and reports attestations.
 * - On Web Browser: reacts to `host_bridge.candidates` by minting a single-use challenge and
 *   probing only the cloud-advertised desktop loopback ports.
 */
export function HostBridgeRuntime() {
	const [enabled] = useDeviceLinksEnabled();
	if (isContactWindow()) return null;
	if (localFilesSupported()) return <DesktopHostBridgeRuntime enabled={enabled} />;
	if (!isTauri()) return <WebHostBridgeRuntime enabled={enabled} />;
	return null;
}

function DesktopHostBridgeRuntime({ enabled }: { enabled: boolean }): null {
	const { realtime } = useData();
	const context = useLocalFilesContext();
	const deviceId = context?.deviceId;

	useEffect(() => {
		if (!enabled || !deviceId) {
			void stopHostBridge();
			return;
		}
		let active = true;
		let started: BridgeStarted | null = null;
		let unlistenAttested: (() => void) | undefined;

		const announce = () => {
			if (!active || !started || realtime.status !== "open") return;
			realtime.send({
				type: "host_bridge.ready",
				port: started.port,
				bridgeId: started.bridgeId,
			});
		};

		const boot = async () => {
			try {
				const result = await invokeLocalFiles<BridgeStarted>("host_bridge_start", { deviceId });
				if (!active) {
					void invokeLocalFiles("host_bridge_stop").catch(() => {});
					return;
				}
				started = result;
				announce();
			} catch {
				// Bridge port unavailable or desktop shutting down.
			}
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (!active) return;
			if (event.type === "host_bridge.challenge") {
				void invokeLocalFiles("host_bridge_accept_challenge", {
					challenge: {
						challengeId: event.challengeId,
						webSessionId: event.webSessionId,
						webOrigin: event.webOrigin,
						webTokenHash: event.webTokenHash,
						expiresAtMs: Date.parse(event.expiresAt),
					},
				}).catch(() => {});
			} else if (event.type === "host_bridge.focus_allow") {
				void invokeLocalFiles("host_bridge_allow_focus", {
					focusNonce: event.focusNonce,
					expiresAtMs: Date.parse(event.expiresAt),
				}).catch(() => {});
			}
		});

		const stopStatus = realtime.subscribe(() => {
			if (realtime.status === "open") announce();
		});

		void import("@tauri-apps/api/event")
			.then(({ listen }) =>
				listen<AttestedEvent>("host-bridge-attested", ({ payload }) => {
					if (!active || realtime.status !== "open") return;
					realtime.send({
						type: "host_bridge.attested",
						challengeId: payload.challengeId,
						bridgeId: payload.bridgeId,
					});
				}),
			)
			.then((unlisten) => {
				if (active) unlistenAttested = unlisten;
				else unlisten();
			})
			.catch(() => {});

		void boot();

		return () => {
			active = false;
			stopEvents();
			stopStatus();
			unlistenAttested?.();
			if (started && realtime.status === "open") {
				realtime.send({ type: "host_bridge.stopped" });
			}
			void invokeLocalFiles("host_bridge_stop").catch(() => {});
		};
	}, [enabled, deviceId, realtime]);

	return null;
}

function WebHostBridgeRuntime({ enabled }: { enabled: boolean }): null {
	const { realtime } = useData();
	const api = useApi();
	const signedIn = useSessionStore((state) => state.status === "signed-in");
	const inflightRef = useRef(false);
	const lastSignatureRef = useRef<string>("");

	useEffect(() => {
		if (!enabled || !signedIn) {
			lastSignatureRef.current = "";
			return;
		}
		let active = true;

		const runProbe = async (targets: readonly HostBridgeTarget[]) => {
			if (!active || inflightRef.current || targets.length === 0) return;
			const signature = targets
				.map((t) => `${t.deviceId}:${t.port}:${t.bridgeId}`)
				.sort()
				.join("|");
			if (signature === lastSignatureRef.current) return;
			inflightRef.current = true;
			try {
				const matched = await attestSameHostTargets(targets, () => api.createSameHostChallenge());
				if (active && matched) lastSignatureRef.current = signature;
			} finally {
				inflightRef.current = false;
			}
		};

		const stopEvents = realtime.subscribeEvents((event: ServerEvent) => {
			if (!active) return;
			if (event.type === "host_bridge.candidates") {
				if (event.targets.length === 0) lastSignatureRef.current = "";
				else void runProbe(event.targets);
			}
		});

		const stopStatus = realtime.subscribe(() => {
			if (realtime.status !== "open") lastSignatureRef.current = "";
		});

		return () => {
			active = false;
			stopEvents();
			stopStatus();
		};
	}, [api, enabled, realtime, signedIn]);

	return null;
}

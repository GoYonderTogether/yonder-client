import type { DeviceInfo } from "../auth/auth.ts";

/** A desktop session's loopback bridge advertisement on the same account. */
export interface HostBridgeTarget {
	deviceId: string;
	sessionId: string;
	port: number;
	bridgeId: string;
}

/** `POST /v1/devices/same-host/challenges` — server-brokered loopback proof challenge. */
export interface SameHostChallengeResponse {
	challengeId: string;
	webToken: string;
	expiresAt: string;
	targets: HostBridgeTarget[];
}

/** One RFC 1918 / private LAN address a native device is listening on. */
export interface DeviceLanEndpoint {
	ip: string;
	port: number;
	ifaceKind?: "wifi" | "ethernet" | "other";
}

/** Verified direct LAN reachability between this device and another device of the same account. */
export interface DeviceLanPeerLink {
	peerDeviceId: string;
	reachable: boolean;
	rttMs?: number;
	transport: "lan_tls" | "lan_tcp";
	proxyBypassed: boolean;
	verifiedAt: string;
}

/** Another online device of the same account that announced LAN endpoints and a TLS fingerprint. */
export interface DeviceLanPeerCandidate {
	deviceId: string;
	sessionId: string;
	deviceName: string;
	platform: DeviceInfo["platform"];
	tlsFingerprint: string;
	endpoints: DeviceLanEndpoint[];
}

/** Ephemeral live interconnect topology attached to a device view. */
export interface DeviceTopologySummary {
	/** True when the caller's own session completed a loopback same-host proof with this device. */
	sameHostWithCurrent?: boolean;
	sameHostVerifiedAt?: string;
	/** Devices currently verified on the same physical host as this device. */
	sameHostPeerDeviceIds?: string[];
	/** Live verified direct LAN peers reported by this device. */
	lanPeers?: DeviceLanPeerLink[];
}

/** Request from a same-host Web session to hand off a local confirmation prompt to the local desktop app. */
export interface LocalConfirmHandoffRequest {
	deviceId: string;
	allowedTools?: string[];
	allowWake?: boolean;
	entrySha256?: string;
	revision?: number;
}

export interface LocalConfirmHandoffResponse {
	ok: true;
	handoffId: string;
	focusNonce: string;
	bridgePort: number;
	expiresAt: string;
}

/** Delivered over realtime to the target desktop app so it pops a real native/local confirmation dialog. */
export interface LocalConfirmRequestPayload {
	handoffId: string;
	kind: "custom_connector" | "setting_device";
	targetId: string;
	sourceSessionId: string;
	sourceDeviceName: string;
	expiresAt: string;
	custom?: {
		connectionId?: string;
		slug: string;
		name: string;
		description: string;
		entrySha256: string;
		revision: number;
		allowedTools: string[];
		pollTool?: string;
		recordEvents?: string[];
		allowWake: boolean;
	};
	setting?: {
		settingId: string;
		reason: string;
	};
}

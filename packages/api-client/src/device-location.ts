import type { ApiClient } from "./client.ts";

export interface LocationPolicy {
	revision: number;
	history: boolean;
	recording: boolean;
	current: boolean;
	canAutoConnect?: boolean;
	connectionId: string | null;
	connectionRevision: number | null;
}

export interface LocationSample {
	latitude: number;
	longitude: number;
	horizontalAccuracyMeters: number;
	acquiredAtMs: number;
	source: "history" | "recording";
	recordingId?: string;
	recordingOffsetMs?: number;
}

export function deviceLocationEndpoints(client: ApiClient) {
	const path = (deviceId: string) => `/v1/devices/${encodeURIComponent(deviceId)}/location`;
	return {
		currentLocationUnavailable(deviceId: string, messageId: string, signal: AbortSignal): Promise<{ accepted: 0 }> {
			return client.request(path(deviceId), { body: { unavailableFor: messageId }, signal });
		},
		deviceLocationPolicy(deviceId: string, signal: AbortSignal): Promise<LocationPolicy> {
			return client.request(path(deviceId), { signal });
		},
		connectCurrentLocation(deviceId: string, revision: number, signal: AbortSignal): Promise<LocationPolicy> {
			return client.request(path(deviceId), { method: "PUT", body: { revision, current: true }, signal });
		},
		submitDeviceLocations(
			deviceId: string,
			revision: number,
			samples: LocationSample[],
			signal: AbortSignal,
		): Promise<{ accepted: number }> {
			return client.request(path(deviceId), { body: { revision, samples }, signal });
		},
	};
}

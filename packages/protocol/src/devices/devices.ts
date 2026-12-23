import type { DeviceInfo } from "../auth/auth.ts";
import type { DeviceModelEndpoint } from "../models/device-provider.ts";
import type { DeviceTopologySummary } from "./links.ts";

export interface DeviceSummary {
	id: string;
	name: string;
	remark?: string | null;
	/** Owner preference, not an authorization or a physical-host identity. */
	favorite?: boolean;
	platform: DeviceInfo["platform"];
	appVersion: string;
	status: "online" | "offline";
	/** Legacy timestamp, including credential refreshes. */
	lastSeenAt: string;
	lastLoginAt?: string;
	/** Last confirmed realtime activity, or null until the device connects. */
	lastOnlineAt?: string | null;
	current: boolean;
	modelEndpoints?: DeviceModelEndpoint[];
	/** Live verified same-host and LAN direct topology for this device. */
	topology?: DeviceTopologySummary;
}

export interface DeviceListResponse {
	/** Historical data only. Missing live facts must not be treated as offline or absent. */
	snapshotUnavailable?: boolean;
	items: DeviceSummary[];
}

export interface UpdateDeviceRemarkRequest {
	remark: string | null;
}

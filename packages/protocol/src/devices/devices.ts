import type { DeviceInfo } from "../auth/auth.ts";
import type { DeviceModelEndpoint } from "../models/device-provider.ts";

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
}

export interface DeviceListResponse {
	items: DeviceSummary[];
}

export interface UpdateDeviceRemarkRequest {
	remark: string | null;
}

/** One foreground reading on the selected device. No history or subscription. */
export const APPLE_LOCATION_TOOLS_VERSION = 14;
/** Both mobile platforms expose optional native address lookup at this revision. */
export const LOCATION_ADDRESS_TOOLS_VERSION = 16;
export const APPLE_LOCATION_OPERATIONS = { "apple-location": ["apple_location_current"] } as const;
export const APPLE_LOCATION_SETTING = {
	"connector-apple-location": {
		label: "iPhone 当前位置（按需读取）",
		mode: "panel",
		path: "connectors",
		connectorId: "apple-location",
	},
} as const;

/** Only the owner can grant access. This selects the destination for the request card. */
export function appleLocationTarget(
	deviceId: unknown,
	devices: readonly { deviceId: string; platform: string }[],
): boolean {
	return (
		typeof deviceId === "string" &&
		deviceId.trim().length > 0 &&
		devices.some((device) => device.deviceId === deviceId && device.platform === "ios")
	);
}

export interface AppleLocationResult {
	kind: "apple_location_current";
	deviceId: string;
	latitude: number;
	longitude: number;
	horizontalAccuracyMeters: number;
	acquiredAtMs: number;
	approximate: boolean;
	address?: string;
}

/** Wire shape and destination only. Freshness and grant revision belong to the active command. */
export function validateAppleLocationResult(value: unknown, deviceId: string): value is AppleLocationResult {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const fix = value as Record<string, unknown>;
	const { latitude, longitude, horizontalAccuracyMeters, acquiredAtMs } = fix;
	return (
		Object.keys(fix).length === (Object.hasOwn(fix, "address") ? 8 : 7) &&
		(!Object.hasOwn(fix, "address") ||
			(typeof fix.address === "string" &&
				fix.address.trim() === fix.address &&
				fix.address.length > 0 &&
				fix.address.length <= 240 &&
				!/[\r\n\t]/u.test(fix.address))) &&
		fix.kind === "apple_location_current" &&
		typeof deviceId === "string" &&
		deviceId.trim().length > 0 &&
		fix.deviceId === deviceId &&
		typeof latitude === "number" &&
		latitude >= -90 &&
		latitude <= 90 &&
		typeof longitude === "number" &&
		longitude >= -180 &&
		longitude <= 180 &&
		typeof horizontalAccuracyMeters === "number" &&
		Number.isFinite(horizontalAccuracyMeters) &&
		horizontalAccuracyMeters >= 0 &&
		typeof acquiredAtMs === "number" &&
		Number.isSafeInteger(acquiredAtMs) &&
		acquiredAtMs > 0 &&
		acquiredAtMs <= 8_640_000_000_000_000 &&
		typeof fix.approximate === "boolean"
	);
}

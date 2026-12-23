import type { ConnectorInstance } from "./connectors.ts";

export type ConnectorAvailability = "ready" | "limited" | "not_ready" | "offline" | "unknown";

/** A grant exists. Device presence and a matching grant receipt are separate live facts. */
export function connectorAvailability(
	row: Pick<ConnectorInstance, "status" | "accessMode">,
	deviceStatus: "online" | "offline" | "unknown",
	snapshotUnavailable = false,
): ConnectorAvailability {
	if (snapshotUnavailable) return "unknown";
	if (deviceStatus === "offline") return row.status === "online" ? "unknown" : "offline";
	if (row.status === "online") return row.accessMode === "limited" ? "limited" : "ready";
	return deviceStatus === "online" ? "not_ready" : "unknown";
}

/** Stored scope only. A folder on this device or whole-device access elsewhere cannot satisfy it. */
export function hasDeviceFileRead(
	items: readonly Pick<ConnectorInstance, "deviceId" | "connectorId" | "scope">[],
	deviceId: string,
): boolean {
	return items.some(
		(item) => item.deviceId === deviceId && item.connectorId === "local-files" && item.scope === "device",
	);
}

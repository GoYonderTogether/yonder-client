import {
	type ConnectorInstance,
	connectorAvailability,
	type DeviceSummary,
	hasDeviceFileRead,
	type MailAccountView,
} from "@yonder/protocol";
import { applePairKey, type MemberDefinition } from "./connector-groups.ts";

export interface ConnectorStatus {
	kind: "available" | "ready" | "offline" | "issue" | "loading" | "unknown";
	reason?:
		| "repair"
		| "partial"
		| "limited"
		| "reauth"
		| "disabled"
		| "fault"
		| "offline"
		| "unknown"
		| "verifying"
		| "unavailable";
	/** At least one saved account or permission, including inactive ones. */
	connected: boolean;
	/** At least one usable source, independent of any other source's warning. */
	ready: boolean;
}

export function snapshotUnavailable(data: unknown) {
	return (
		typeof data === "object" && data !== null && "snapshotUnavailable" in data && data.snapshotUnavailable === true
	);
}

const available: ConnectorStatus = { kind: "available", connected: false, ready: false };
function issue(reason: NonNullable<ConnectorStatus["reason"]>, ready = false): ConnectorStatus {
	return { kind: "issue", reason, connected: true, ready };
}

function priority(status: ConnectorStatus) {
	switch (status.kind) {
		case "issue":
			return status.reason === "repair" ? 9 : status.reason === "reauth" ? 8 : status.reason === "fault" ? 7 : 6;
		case "unknown":
			return 5;
		case "loading":
			return 4;
		case "ready":
			return 3;
		case "offline":
			return 2;
		case "available":
			return 1;
	}
}

export function combineStatuses(statuses: readonly ConnectorStatus[]): ConnectorStatus {
	// Only aggregate across sources. A device can stay partially authorized while its usable scope serves the directory.
	if (statuses.some((status) => status.ready)) return { kind: "ready", connected: true, ready: true };
	const top = statuses.reduce((a, b) => (priority(a) >= priority(b) ? a : b), available);
	return { ...top, connected: statuses.some((s) => s.connected), ready: false };
}

export function needsFileRepair(bound: readonly ConnectorInstance[]) {
	return bound.some(
		(item) =>
			item.scope === "device" &&
			item.connectorId === "computer-control" &&
			item.capabilities.fileTools &&
			!hasDeviceFileRead(bound, item.deviceId),
	);
}

export function deviceStatus({
	device,
	bound,
	capability,
	snapshotUnavailable,
	members,
}: {
	device: DeviceSummary;
	bound: readonly ConnectorInstance[];
	capability?: "files" | "terminal" | "browser" | "desktop" | undefined;
	snapshotUnavailable?: boolean | undefined;
	members?: readonly MemberDefinition[] | undefined;
}): ConnectorStatus {
	const grants = bound.filter((item) => {
		if (item.deviceId !== device.id) return false;
		if (!capability) return !members || members.some((member) => member.id === item.connectorId);
		if (capability === "files" && item.connectorId === "local-files") return true;
		return (
			item.connectorId === "computer-control" &&
			item.scope === "device" &&
			item.capabilities[capability === "files" ? "fileTools" : capability]
		);
	});
	if (!grants.length) return { ...available };
	const states = grants.map((item) => connectorAvailability(item, device.status, snapshotUnavailable));
	const ready = states.some((state) => state === "ready" || state === "limited");
	if (capability === "files" && needsFileRepair(grants))
		return issue(
			"repair",
			grants.some(
				(item, i) => item.connectorId === "local-files" && (states[i] === "ready" || states[i] === "limited"),
			),
		);
	if (states.includes("unknown")) return { kind: "unknown", reason: "unknown", connected: true, ready };
	if (states.includes("offline")) return { kind: "offline", reason: "offline", connected: true, ready };
	if (states.includes("not_ready")) return issue("fault", ready);
	if (states.includes("limited")) return issue("limited", ready);
	if (members?.some((member) => applePairKey(member.id) && !grants.some((item) => item.connectorId === member.id)))
		return issue("partial", ready);
	return { kind: "ready", connected: true, ready };
}

type MailFacts = Pick<MailAccountView, "status" | "enabled">;
export function mailStatus(
	accounts: readonly MailFacts[],
	options: {
		snapshotUnavailable?: boolean | undefined;
		loading?: boolean | undefined;
		error?: boolean | undefined;
		providerAvailable?: boolean | undefined;
	} = {},
): ConnectorStatus {
	const connected = accounts.length > 0;
	if (options.snapshotUnavailable || options.error)
		return { kind: "unknown", reason: "unknown", connected, ready: false };

	if (options.loading) return { kind: "loading", connected, ready: false };
	if (!connected && options.providerAvailable === false) return { ...issue("unavailable"), connected };
	return combineStatuses(
		accounts.map(({ status, enabled }): ConnectorStatus => {
			if (enabled === false || status === "disabled") return issue("disabled");
			switch (status) {
				case "connected":
					return { kind: "ready", connected: true, ready: true };
				case "verifying":
					return { kind: "loading", reason: "verifying", connected: true, ready: false };
				case "needs_reauth":
					return issue("reauth");
				case "error":
					return issue("fault");
				case "offline":
					return { kind: "offline", reason: "offline", connected: true, ready: false };
				default:
					return { kind: "unknown", reason: "unknown", connected: true, ready: false };
			}
		}),
	);
}

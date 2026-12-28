import type { BrandId, ConnectorDefinition, ConnectorId, ConnectorInstance, DeviceSummary } from "@yonder/protocol";

/** The browser-control member's id inside the computer card; not a catalog connector or a grant id. */
export const BROWSER_MEMBER = "computer-control:browser";

/**
 * A catalog entry or one of the `computer-control` capability members (terminal, desktop
 * control, browser control). Those three are capabilities rather than connectors of their own, so
 * their ids have no catalog entry and no grant of their own.
 */
export interface MemberDefinition {
	id: ConnectorId | "computer-control:terminal" | "computer-control:desktop" | typeof BROWSER_MEMBER;
	kind: ConnectorDefinition["kind"];
	name: string;
	description: string;
	platforms: DeviceSummary["platform"][];
	/** The brand whose own app this connector reads, when it declares one (04 图标登记表). */
	brand?: BrandId;
}

export type DesktopStatuses = Partial<
	Record<import("../../../lib/mac-permissions.ts").MacDesktopPermission, "granted" | "off" | "unknown">
>;
export interface ScreenRecordingAccess {
	status(): Promise<DesktopStatuses>;
	openSettings(permission: import("../../../lib/mac-permissions.ts").MacDesktopPermission): Promise<void>;
	subscribeFocus(change: () => void): () => void;
}

export interface LocalFilesAdapter {
	supported: boolean;
	/** Present only inside the local macOS app. This status is separate from connector grants. */
	screenRecording?: ScreenRecordingAccess;
	/** OS availability. A denied native permission is still a supported connector. */
	supports?(connectorId: ConnectorId): boolean;
	permissionStatus?(
		connectorId: ConnectorId,
	): "undetermined" | "granted" | "limited" | "denied" | "restricted" | "unavailable" | "unsupported" | undefined;
	prepare?(connectorId: ConnectorId, options?: { rememberDirectory: true }): Promise<"granted" | "limited" | undefined>;
	openPermissionSettings?(connectorId: ConnectorId): Promise<void>;
	authorize(
		connection: Pick<ConnectorInstance, "id" | "connectorId" | "scope" | "capabilities" | "revision">,
	): Promise<void>;
	/** Block just this tool until its owner-initiated switch change settles. No OS permission changes. */
	suspend?(capability: "fileTools" | "terminal" | "desktop" | "browser"): () => void;
	revoke(connectionId: string, connectorId?: ConnectorId): Promise<void>;
}

export function canConfigureConnector(
	device: DeviceSummary,
	definition: MemberDefinition,
	adapter?: LocalFilesAdapter,
): boolean {
	const id = definition.id;
	if (device.platform === "linux" && id === "computer-control:terminal") return false;
	// The capability members are only offered where the native side exists; their platform list
	// already says so, and they have no connector id to ask the adapter about.
	const supported =
		id === "computer-control:terminal" || id === "computer-control:desktop" || id === BROWSER_MEMBER
			? adapter?.supported === true
			: (adapter?.supports?.(id) ?? (!id.startsWith("apple-") && adapter?.supported === true));
	return device.current && definition.platforms.includes(device.platform) && supported;
}

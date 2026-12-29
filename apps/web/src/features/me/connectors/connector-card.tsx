import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { ConnectorArtwork, DeviceIcon, ListRow } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { AlertCircle, Check, Plus, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type ConnectorGroup, groupDescriptionKey, groupKey } from "./connector-groups.ts";
import { connectedForDisplay, deviceStatus } from "./connector-status.ts";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";

export interface ConnectorTileProps {
	id: string;
	brand?: string | undefined;
	title: string;
	description: string;
	statusLabel?: string | undefined;
	ariaLabel: string;
	tone?: "default" | "success" | "danger" | undefined;
	muted?: boolean | undefined;
	trailing: ReactNode;
	onOpen: () => void;
}

/** Shared card tile for both device connectors and generic cloud/account connectors. */
export function ConnectorTile({
	id,
	brand,
	title,
	description,
	statusLabel,
	ariaLabel,
	tone = "default",
	muted = false,
	trailing,
	onOpen,
}: ConnectorTileProps) {
	const toneClass =
		tone === "success"
			? "text-[var(--color-success)]"
			: tone === "danger"
				? "text-[var(--color-danger)]"
				: "text-[var(--color-text-secondary)]";
	return (
		<ListRow
			title={title}
			subtitle={statusLabel ?? description}
			aria-label={ariaLabel}
			onClick={onOpen}
			leading={<ConnectorArtwork id={id} brand={brand} size={28} />}
			className={muted ? "opacity-60" : undefined}
			trailing={
				<span aria-hidden className={toneClass}>
					{trailing}
				</span>
			}
		/>
	);
}
export interface ConnectorCardProps {
	group: ConnectorGroup;
	device: DeviceSummary;
	/** What the account has granted; only this device's grants count, folder grants included. */
	instances: readonly ConnectorInstance[];
	permissionStatus?: LocalFilesAdapter["permissionStatus"];
	snapshotUnavailable?: boolean | undefined;
	onOpen: () => void;
}

/** One connector on one device, rendered with the shared `ConnectorTile`. */
export function ConnectorCard({
	group,
	device,
	instances,
	permissionStatus,
	snapshotUnavailable = false,
	onOpen,
}: ConnectorCardProps) {
	const { t } = useTranslation();
	const key = groupKey(group);
	const status = deviceStatus({
		device,
		members: group.members,
		bound: instances,
		permissionStatus,
		snapshotUnavailable,
	});
	const offline =
		!snapshotUnavailable && device.status === "offline" && status.kind !== "unknown" && status.kind !== "connected";
	const remote = !snapshotUnavailable && !device.current && !status.connected && !offline;
	const stateKey = !status.connected
		? "connectors.connect"
		: status.kind === "unknown"
			? "connectors.sheet.authorized"
			: offline
				? "connectors.connectedOffline"
				: status.reason === "limited"
					? "connectors.selectedPhotosOnly"
					: status.reason === "partial"
						? "connectors.connectedPartially"
						: status.kind === "issue"
							? "connectors.connectedNotReady"
							: "connectors.connected";
	const name = t(`connectors.${key}.name`);
	const trailing = offline ? (
		<WifiOff size={ICON_SIZE.sm} data-testid="connector-offline-icon" />
	) : remote ? (
		<DeviceIcon platform={device.platform} />
	) : !status.connected ? (
		<Plus size={ICON_SIZE.sm} />
	) : status.kind === "unknown" ? null : status.kind === "issue" && !status.ready ? (
		<AlertCircle size={ICON_SIZE.sm} />
	) : (
		<Check size={ICON_SIZE.sm} />
	);
	return (
		<ConnectorTile
			id={group.id}
			title={name}
			description={t(groupDescriptionKey(group, device.id, instances))}
			statusLabel={
				remote || (status.kind === "issue" && status.reason !== "partial")
					? t(remote ? "connectors.sheet.remote" : stateKey)
					: undefined
			}
			ariaLabel={`${t(stateKey)} · ${name}`}
			tone={connectedForDisplay(status) ? "success" : status.kind === "issue" ? "danger" : "default"}
			muted={offline}
			trailing={trailing}
			onOpen={onOpen}
		/>
	);
}

import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Check, Laptop, Loader, Monitor, Plus, Smartphone, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import { applePairKey, type ConnectorGroup, groupKey } from "./connector-groups.ts";

export function ConnectorDeviceIcon({ platform }: { platform: DeviceSummary["platform"] }) {
	const Icon = platform === "ios" || platform === "android" ? Smartphone : platform === "macos" ? Laptop : Monitor;
	return <Icon aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)]" />;
}

export type ConnectorStatus = "none" | "connected" | "waiting" | "partial";

/** Where a connector stands on one device: nothing granted, granted and ready, or granted and not ready yet. */
export function connectorStatus(
	device: DeviceSummary,
	group: ConnectorGroup,
	instances: readonly ConnectorInstance[],
): ConnectorStatus {
	const granted = instances.filter(
		(item) => item.deviceId === device.id && group.members.some((member) => member.id === item.connectorId),
	);
	if (!granted.length) return "none";
	if (device.status === "online" && granted.some((item) => item.status === "offline")) return "waiting";
	return applePairKey(group.id) &&
		group.members.some((member) => !granted.some((item) => item.connectorId === member.id))
		? "partial"
		: "connected";
}

const STATUS_LABEL = {
	none: "connectors.connect",
	connected: "connectors.connected",
	waiting: "connectors.connectedNotReady",
	partial: "connectors.connectedPartially",
} as const;

export interface ConnectorCardProps {
	group: ConnectorGroup;
	device: DeviceSummary;
	/** What the account has granted; only this device's grants count, folder grants included. */
	instances: readonly ConnectorInstance[];
	onOpen: () => void;
}

/**
 * One connector on one device: logo, name, one line of what it does, and one icon for where it
 * stands (plus, check, spinner, or a dropped-connection mark when the device is offline). The whole card opens the connector. An offline device greys its
 * cards; the device group's heading says so once, the card never repeats it in words.
 */
export function ConnectorCard({ group, device, instances, onOpen }: ConnectorCardProps) {
	const { t } = useTranslation();
	const key = groupKey(group);
	const status = connectorStatus(device, group, instances);
	const remote = !device.current && status === "none" && device.status === "online";
	const stateKey =
		device.status === "offline" && status !== "none" ? "connectors.connectedOffline" : STATUS_LABEL[status];
	return (
		<button
			type="button"
			aria-label={`${t(stateKey)} · ${t(`connectors.${key}.name`)}`}
			onClick={onOpen}
			className={`flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-3)] text-start focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${device.status === "offline" ? "opacity-60" : ""}`}
		>
			<ConnectorArtwork id={group.id} />
			<span className="min-w-0 flex-1">
				<span className="flex flex-wrap items-baseline justify-between gap-x-[var(--spacing-2)]">
					<span className="text-body font-medium">{t(`connectors.${key}.name`)}</span>
					{device.status === "online" && (
						<span
							className={`text-caption ${status === "connected" ? "text-[var(--color-success)]" : "text-[var(--color-text-secondary)]"}`}
						>
							{t(remote ? "connectors.sheet.remote" : stateKey)}
						</span>
					)}
				</span>
				<span className="block text-caption text-[var(--color-text-tertiary)]">
					{t(`connectors.${key}.description`)}
				</span>
			</span>
			<span
				aria-hidden
				className={`grid size-7 shrink-0 place-items-center rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] ${status === "connected" && device.status === "online" ? "text-[var(--color-success)]" : "text-[var(--color-text-primary)]"}`}
			>
				{device.status === "offline" && status === "none" ? (
					<WifiOff size={17} />
				) : remote ? (
					<ConnectorDeviceIcon platform={device.platform} />
				) : status === "none" ? (
					<Plus size={18} />
				) : device.status === "offline" ? (
					<WifiOff size={18} data-testid="connector-offline-icon" />
				) : status === "waiting" ? (
					<Loader size={18} />
				) : (
					<Check size={18} />
				)}
			</span>
		</button>
	);
}

import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { Check, Laptop, Loader, Monitor, Plus, Smartphone, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import {
	applePairKey,
	type ConnectorGroup,
	groupDescriptionKey,
	groupKey,
	selectedPhotosOnly,
} from "./connector-groups.ts";

export function ConnectorDeviceIcon({ platform }: { platform: DeviceSummary["platform"] }) {
	const Icon = platform === "ios" || platform === "android" ? Smartphone : platform === "macos" ? Laptop : Monitor;
	return <Icon aria-hidden className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-secondary)]" />;
}

export type ConnectorStatus = "none" | "connected" | "waiting" | "partial" | "limited";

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
	if (granted.some(selectedPhotosOnly)) return "limited";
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
	limited: "connectors.selectedPhotosOnly",
} as const;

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
		<button
			type="button"
			aria-label={ariaLabel}
			onClick={onOpen}
			className={`flex w-full items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-3)] text-start focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] ${muted ? "opacity-60" : ""}`}
		>
			<ConnectorArtwork id={id} brand={brand} />
			<span className="min-w-0 flex-1">
				<span className="flex flex-wrap items-baseline justify-between gap-x-[var(--spacing-2)]">
					<span className="text-body font-medium">{title}</span>
					{statusLabel ? <span className={`text-caption ${toneClass}`}>{statusLabel}</span> : null}
				</span>
				<span className="block text-caption text-[var(--color-text-tertiary)]">{description}</span>
			</span>
			<span
				aria-hidden
				className={`grid size-7 shrink-0 place-items-center rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] ${tone === "default" ? "text-[var(--color-text-primary)]" : toneClass}`}
			>
				{trailing}
			</span>
		</button>
	);
}

export interface ConnectorCardProps {
	group: ConnectorGroup;
	device: DeviceSummary;
	/** What the account has granted; only this device's grants count, folder grants included. */
	instances: readonly ConnectorInstance[];
	onOpen: () => void;
}

/** One connector on one device, rendered with the shared `ConnectorTile`. */
export function ConnectorCard({ group, device, instances, onOpen }: ConnectorCardProps) {
	const { t } = useTranslation();
	const key = groupKey(group);
	const status = connectorStatus(device, group, instances);
	const remote = !device.current && status === "none" && device.status === "online";
	const stateKey =
		device.status === "offline" && status !== "none" ? "connectors.connectedOffline" : STATUS_LABEL[status];
	const name = t(`connectors.${key}.name`);
	const trailing =
		device.status === "offline" && status === "none" ? (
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
		);
	return (
		<ConnectorTile
			id={group.id}
			title={name}
			description={t(groupDescriptionKey(group, device.id, instances))}
			statusLabel={device.status === "online" ? t(remote ? "connectors.sheet.remote" : stateKey) : undefined}
			ariaLabel={`${t(stateKey)} · ${name}`}
			tone={status === "connected" && device.status === "online" ? "success" : "default"}
			muted={device.status === "offline"}
			trailing={trailing}
			onOpen={onOpen}
		/>
	);
}

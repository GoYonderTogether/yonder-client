import type { DeviceSummary } from "@yonder/protocol";
import { Badge, cn } from "@yonder/ui-components";
import { useDevices } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { hasLiveDeviceSnapshot } from "../../lib/device-presence.ts";

type DeviceReferenceProps = {
	name: string;
	device?: DeviceSummary | undefined;
	status?: DeviceSummary["status"] | undefined;
	/** A containing tab, switch or choice already owns the tap. */
	embedded?: boolean | undefined;
	refreshOnOpen?: boolean;
};

/** Mount one live observer only while inspecting a reference. Its first fetch and
 * subsequent refreshes update every badge through the shared devices query. */
function LivePresence() {
	useDevices({ live: true });
	return null;
}

/** Names are display text only. Two devices can have the same model or remark. */
export function DeviceReference({ name, device, status, embedded, refreshOnOpen }: DeviceReferenceProps) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const [open, setOpen] = useState(false);
	const state = t(`me.devices.${status ?? "unknown"}`);
	const tag = (
		<Badge
			data-device-reference={status ?? "unknown"}
			className="max-w-full min-w-0 gap-[var(--spacing-1)] rounded-[var(--radius-control-sm)] px-[var(--spacing-2)] py-px align-middle text-caption text-[var(--color-text-primary)]"
			title={`${name} · ${state}`}
		>
			<span
				aria-hidden
				className={cn(
					"size-1.5 shrink-0 rounded-full",
					status === "online"
						? "bg-[var(--color-success)]"
						: status === "offline"
							? "bg-[var(--color-text-tertiary)]"
							: "border border-current",
				)}
			/>
			<span className="truncate">{name}</span>
		</Badge>
	);
	if (embedded) return tag;
	return (
		<>
			<button
				type="button"
				className="inline-flex min-w-0 max-w-full cursor-pointer items-center align-middle"
				aria-haspopup="dialog"
				aria-label={`${name} · ${state}`}
				onClick={(event) => {
					event.stopPropagation();
					setOpen(true);
				}}
			>
				{tag}
			</button>
			{open ? (
				<Overlay
					open
					title={name}
					mode={mode}
					mobilePresentation="sheet"
					size="small"
					onClose={() => setOpen(false)}
					closeLabel={t("app.close")}
				>
					{refreshOnOpen && <LivePresence />}
					<div className="grid gap-[var(--spacing-2)] px-[var(--spacing-5)] pb-[var(--spacing-5)] text-body">
						{device && device.name !== name && <span className="wrap-anywhere">{device.name}</span>}
						<span>
							{[
								device && t(`me.devices.platforms.${device.platform}`),
								device?.appVersion,
								device?.current && t("me.account.sessionCurrent"),
								state,
							]
								.filter(Boolean)
								.join(" · ")}
						</span>
					</div>
				</Overlay>
			) : null}
		</>
	);
}

/** Connector availability is not device presence. Resolve the latter by account device ID. */
export function AccountDeviceReference({
	deviceId,
	name,
	embedded,
}: {
	deviceId: string;
	name: string;
	embedded?: boolean;
}) {
	const query = useDevices();
	const device = query.data?.items.find((item) => item.id === deviceId);
	return (
		<DeviceReference
			device={device}
			refreshOnOpen
			name={device?.remark?.trim() || device?.name || name}
			status={hasLiveDeviceSnapshot(query) ? device?.status : undefined}
			embedded={embedded}
		/>
	);
}

/** Keep the translation and name order intact in mixed-language device labels. */
export function DeviceText({
	text,
	name,
	deviceId,
	...reference
}: Omit<DeviceReferenceProps, "name"> & {
	text: string;
	deviceId?: string | null | undefined;
	name?: string | null | undefined;
}) {
	if (!name) return text;
	const at = text.lastIndexOf(name);
	if (at < 0) return text;
	return (
		<>
			{text.slice(0, at)}
			{deviceId ? (
				<AccountDeviceReference name={name} deviceId={deviceId} embedded={!!reference.embedded} />
			) : (
				<DeviceReference name={name} {...reference} />
			)}
			{text.slice(at + name.length)}
		</>
	);
}

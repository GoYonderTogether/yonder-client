import type { DeviceSummary, DeviceTopologySummary } from "@yonder/protocol";
import { Badge, Button, EmptyState, IconButton, ListGroup, ListRow, TextField } from "@yonder/ui-components";
import { useDevices, useSignOutDevice, useUpdateDeviceRemark } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import { Globe, Laptop, Pencil, Smartphone } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

export function deviceDisplayName(device: DeviceSummary): string {
	return device.remark?.trim() || device.name;
}

export function DeviceRow({
	name,
	systemName,
	platform,
	showPlatform = true,
	current,
	status,
	lastSeenAt,
	topology,
	children,
}: {
	name: string;
	systemName?: string | undefined;
	platform: string;
	showPlatform?: boolean;
	current: boolean;
	status?: "online" | "offline" | undefined;
	lastSeenAt?: string;
	topology?: DeviceTopologySummary | undefined;
	children?: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const Icon = platform === "web" ? Globe : /ios|android/.test(platform) ? Smartphone : Laptop;
	const lanDirect = topology?.lanPeers?.find((peer) => peer.reachable);
	const detail = [
		systemName,
		showPlatform ? t(`me.devices.platforms.${platform}`, { defaultValue: platform }) : undefined,
		status ? t(`me.devices.${status}`) : undefined,
		lastSeenAt
			? new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, {
					dateStyle: "medium",
					timeStyle: "short",
				}).format(new Date(lastSeenAt))
			: undefined,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<li className="group/row relative flex min-h-[var(--row-height)] items-center gap-[var(--spacing-3)] px-[var(--spacing-4)] py-[var(--spacing-2)]">
			<Icon className="size-[var(--icon-sm)] shrink-0 text-[var(--color-text-tertiary)]" aria-hidden />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="flex flex-wrap items-center gap-[var(--spacing-2)] text-body text-[var(--color-text-primary)]">
					<span className="truncate" title={name}>
						{name}
					</span>
					{current ? (
						<span className="shrink-0 text-micro text-[var(--color-accent-text)]">
							{t("me.account.sessionCurrent")}
						</span>
					) : null}
					{topology?.sameHostWithCurrent ? <Badge tone="accent">{t("me.devices.links.sameHost")}</Badge> : null}
					{!topology?.sameHostWithCurrent && lanDirect ? (
						<Badge tone="neutral">
							{lanDirect.rttMs !== undefined
								? t("me.devices.links.lanDirectRtt", { rttMs: lanDirect.rttMs })
								: t("me.devices.links.lanDirect")}
						</Badge>
					) : null}
				</span>
				<span className="wrap-anywhere text-caption text-[var(--color-text-tertiary)]">{detail}</span>
			</span>
			{children}
			<span className="pointer-events-none absolute end-0 bottom-0 start-[var(--spacing-4)] h-px bg-[var(--color-border-subtle)] group-last/row:hidden" />
		</li>
	);
}

function DeviceRemarkEditor({ device, onClose }: { device: DeviceSummary; onClose: () => void }) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const update = useUpdateDeviceRemark();
	const formId = useId();
	const [value, setValue] = useState(device.remark ?? "");
	const next = value.trim();
	const tooLong = Array.from(next).length > 80;
	const canSave = !update.isPending && !tooLong && next !== (device.remark ?? "");
	const error = tooLong ? t("me.devices.remarkTooLong") : update.isError ? t("me.devices.remarkFailed") : undefined;
	const cancel = () => {
		if (!update.isPending) onClose();
	};

	return (
		<Overlay
			open
			mode={mode}
			size="small"
			mobilePresentation="sheet"
			closeLabel={t("app.close")}
			title={t("me.devices.editRemark")}
			onClose={cancel}
			footer={
				<>
					<Button variant="secondary" disabled={update.isPending} onClick={cancel}>
						{t("app.cancel")}
					</Button>
					<Button form={formId} type="submit" variant="primary" loading={update.isPending} disabled={!canSave}>
						{t("app.save")}
					</Button>
				</>
			}
		>
			<form
				id={formId}
				className="p-[var(--spacing-5)]"
				onSubmit={(event) => {
					event.preventDefault();
					if (canSave) update.mutate({ deviceId: device.id, remark: next || null }, { onSuccess: onClose });
				}}
			>
				<TextField
					label={t("me.devices.remark")}
					value={value}
					placeholder={device.name}
					hint={t("me.devices.remarkHint")}
					error={error}
					disabled={update.isPending}
					onChange={(event) => {
						setValue(event.target.value);
						if (update.isError) update.reset();
					}}
				/>
			</form>
		</Overlay>
	);
}

function DeviceSignOutDialog({ device, onClose }: { device: DeviceSummary; onClose: () => void }) {
	const { t } = useTranslation();
	const signOut = useSignOutDevice();
	return (
		<ConfirmDialog
			open
			title={t("me.devices.signOutTitle", { device: deviceDisplayName(device) })}
			body={
				<span className="wrap-anywhere">
					{t(device.current ? "me.devices.signOutCurrentBody" : "me.devices.signOutBody", {
						device: deviceDisplayName(device),
					})}
				</span>
			}
			confirmLabel={t("me.devices.signOut")}
			cancelLabel={t("app.cancel")}
			closeLabel={t("app.close")}
			backLabel={t("app.back")}
			busy={signOut.isPending}
			error={signOut.isError ? t("me.devices.signOutFailed") : null}
			onCancel={() => {
				if (!signOut.isPending) onClose();
			}}
			onConfirm={() => signOut.mutate(device.id, { onSuccess: onClose })}
		/>
	);
}

export function DevicesSection({
	onAddDevice,
	renderDeviceAction,
}: {
	onAddDevice?: (() => void) | undefined;
	renderDeviceAction?: ((device: DeviceSummary) => ReactNode) | undefined;
} = {}) {
	const { t } = useTranslation();
	const devices = useDevices();
	const [action, setAction] = useState<{ kind: "edit" | "sign-out"; device: DeviceSummary } | null>(null);
	const editing = action?.kind === "edit" ? devices.data?.items.find(({ id }) => id === action.device.id) : undefined;
	if (devices.isLoading)
		return (
			<ListGroup>
				<ListRow title={t("app.loading")} disabled className="hover:bg-transparent" />
			</ListGroup>
		);
	if (devices.isError && !devices.data)
		return (
			<ListGroup>
				<ListRow title={t("me.devices.loadFailed")} trailing={t("app.retry")} onClick={() => void devices.refetch()} />
			</ListGroup>
		);
	const groups = new Map<DeviceSummary["platform"], DeviceSummary[]>();
	for (const device of devices.data?.items ?? []) {
		const group = groups.get(device.platform) ?? [];
		if (device.current) group.unshift(device);
		else group.push(device);
		groups.set(device.platform, group);
	}
	const platformGroups = [...groups].sort(([a], [b]) => Number(a === "web") - Number(b === "web"));
	const close = () => setAction(null);
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			{platformGroups.map(([platform, items]) => (
				<ListGroup key={platform} title={t(`me.devices.platforms.${platform}`, { defaultValue: platform })}>
					{items.map((device) => {
						const name = deviceDisplayName(device);
						return (
							<DeviceRow
								key={device.id}
								name={name}
								systemName={name === device.name ? undefined : device.name}
								platform={device.platform}
								showPlatform={false}
								current={device.current}
								status={device.status}
								topology={device.topology}
							>
								{renderDeviceAction?.(device)}
								<IconButton
									aria-haspopup="dialog"
									aria-label={t("me.devices.editRemarkFor", { device: name })}
									title={t("me.devices.editRemark")}
									className="shrink-0"
									onClick={() => setAction({ kind: "edit", device })}
								>
									<Pencil size={16} aria-hidden="true" />
								</IconButton>
								<Button
									variant="ghost"
									size="sm"
									aria-haspopup="dialog"
									aria-label={t("me.devices.signOutFor", { device: name })}
									className="shrink-0 whitespace-nowrap"
									onClick={() => setAction({ kind: "sign-out", device })}
								>
									{t("me.devices.signOut")}
								</Button>
							</DeviceRow>
						);
					})}
				</ListGroup>
			))}
			{groups.size === 0 ? (
				<EmptyState
					icon={<Laptop />}
					title={t("me.devices.emptyTitle")}
					action={
						onAddDevice ? (
							<Button variant="primary" onClick={onAddDevice}>
								{t("me.devices.add")}
							</Button>
						) : undefined
					}
				/>
			) : onAddDevice ? (
				<ListGroup>
					<ListRow title={t("me.devices.add")} chevron onClick={onAddDevice} />
				</ListGroup>
			) : null}
			{editing ? <DeviceRemarkEditor key={editing.id} device={editing} onClose={close} /> : null}
			{action?.kind === "sign-out" ? <DeviceSignOutDialog device={action.device} onClose={close} /> : null}
		</div>
	);
}

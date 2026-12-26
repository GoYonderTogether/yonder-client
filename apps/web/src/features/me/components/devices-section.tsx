import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { DeviceSummary, DeviceTopologySummary } from "@yonder/protocol";
import {
	Badge,
	Button,
	Disclosure,
	EmptyState,
	IconButton,
	ListGroup,
	ListRow,
	ListSwitch,
	MENU_ITEM,
	MENU_SURFACE,
	TextField,
} from "@yonder/ui-components";
import { useDevices, useSignOutDevice, useUpdateDeviceFavorite, useUpdateDeviceRemark } from "@yonder/ui-data";
import { ConfirmDialog, Overlay, useShellChrome } from "@yonder/ui-shell";
import { Globe, Laptop, MessageCircle, MoreHorizontal, Smartphone } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	hostBridgeSupported,
	lanDirectSupported,
	useDeviceLinksEnabled,
	useLanUnavailable,
} from "../../../lib/device-links-preference.ts";
import { DeviceReference } from "../../shared/device-reference.tsx";

function HostBridgePreference() {
	const { t } = useTranslation();
	const [enabled, setEnabled] = useDeviceLinksEnabled("host");
	return <ListSwitch title={t("me.devices.links.hostToggle")} checked={enabled} onChange={setEnabled} />;
}

function DeviceLinksPreferenceGroup() {
	const { t } = useTranslation();
	const [enabled, setEnabled] = useDeviceLinksEnabled();
	const unavailable = useLanUnavailable();
	return (
		<ListGroup>
			<ListSwitch
				title={t("me.devices.links.toggleTitle")}
				subtitle={enabled && unavailable ? t("me.devices.links.unavailable") : undefined}
				checked={enabled}
				onChange={setEnabled}
			/>
		</ListGroup>
	);
}

export function deviceDisplayName(device: DeviceSummary): string {
	return device.remark?.trim() || device.name;
}

export function DeviceRow({
	device,
	name,
	systemName,
	platform,
	showPlatform = true,
	current,
	status,
	lastSeenAt,
	activityLabel,
	topology,
	directPeer,
	children,
}: {
	device?: DeviceSummary | undefined;
	name: string;
	systemName?: string | undefined;
	platform: string;
	showPlatform?: boolean;
	current: boolean;
	status?: "online" | "offline" | undefined;
	lastSeenAt?: string;
	topology?: DeviceTopologySummary | undefined;
	directPeer?: NonNullable<DeviceTopologySummary["lanPeers"]>[number] | undefined;
	activityLabel?: string | undefined;
	children?: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const Icon =
		platform === "web"
			? Globe
			: platform === "miniprogram"
				? MessageCircle
				: /ios|android/.test(platform)
					? Smartphone
					: Laptop;
	// Strictly show direct reachability reported by the current device for this specific peer.
	const lanDirect = !current ? directPeer : undefined;
	const detail = [
		systemName,
		showPlatform ? t(`me.devices.platforms.${platform}`, { defaultValue: platform }) : undefined,
		status ? t(`me.devices.${status}`) : undefined,
		activityLabel,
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
					<DeviceReference device={device} name={name} status={status} />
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

/** Only genuine device heartbeats count as previous online activity. */
export function formatLastOnline(at: string | null | undefined, locale: string, now = Date.now()): string | null {
	if (!at) return null;
	const timestamp = Date.parse(at);
	if (!Number.isFinite(timestamp)) return null;
	const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
	if (minutes === 0) return "";
	const relative = new Intl.RelativeTimeFormat(locale, { numeric: "always" });
	if (minutes < 60) return relative.format(-minutes, "minute");
	if (minutes < 24 * 60) return relative.format(-Math.floor(minutes / 60), "hour");
	if (minutes < 30 * 24 * 60) return relative.format(-Math.floor(minutes / (24 * 60)), "day");
	return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(timestamp);
}

export function DevicesSection({
	onAddDevice,
	onManageApps,
	onWelcome,
	renderDeviceAction,
}: {
	onAddDevice?: (() => void) | undefined;
	onManageApps?: ((deviceId: string) => void) | undefined;
	onWelcome?: (() => void) | undefined;
	renderDeviceAction?: ((device: DeviceSummary) => ReactNode) | undefined;
} = {}) {
	const { t, i18n } = useTranslation();
	const devices = useDevices();
	const favorite = useUpdateDeviceFavorite();
	const [openWeb, setOpenWeb] = useState(false);
	const webList = useId();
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
	const items = devices.data?.items ?? [];
	const unknown = devices.data?.snapshotUnavailable === true;
	const native = (device: DeviceSummary) => device.platform !== "web" && device.platform !== "miniprogram";
	const showHost = !unknown && hostBridgeSupported();
	const currentDevice = items.find((d) => d.current);
	const clients = items.filter((d) => d.platform !== "web");
	const current = clients.filter((d) => d.current);
	const currentReachablePeers = new Map(
		(currentDevice?.topology?.lanPeers ?? [])
			.filter((peer) => peer.reachable && Date.now() - Date.parse(peer.verifiedAt) <= 2 * 60_000)
			.map((peer) => [peer.peerDeviceId, peer]),
	);
	const favorites = clients.filter((d) => !d.current && d.favorite === true);
	const other = clients.filter((d) => !d.current && !d.favorite);
	const web = items
		.filter((d) => d.platform === "web")
		.sort((a, b) => Number(b.current) - Number(a.current) || Number(!!b.favorite) - Number(!!a.favorite));
	const close = () => setAction(null);
	function row(device: DeviceSummary) {
		const name = deviceDisplayName(device);
		const platform = t(`me.devices.platforms.${device.platform}`, { defaultValue: device.platform });
		const source = device.platform === "web" ? t("me.devices.webSource") : t("me.devices.appSource", { platform });
		const original = name === device.name ? source : `${source} · ${device.name}`;
		const time = formatLastOnline(device.lastOnlineAt, i18n.resolvedLanguage ?? i18n.language);
		const activityLabel =
			device.status === "online"
				? undefined
				: time === null
					? t("me.devices.noLastOnline")
					: t("me.devices.lastOnline", { time: time || t("me.devices.justNow") });
		return (
			<DeviceRow
				key={device.id}
				device={device}
				name={name}
				systemName={original}
				platform={device.platform}
				showPlatform={false}
				current={device.current}
				status={unknown || devices.isError || devices.isPaused ? undefined : device.status}
				topology={unknown ? undefined : device.topology}
				directPeer={unknown ? undefined : currentReachablePeers.get(device.id)}
				activityLabel={unknown ? undefined : activityLabel}
			>
				{onManageApps && native(device) && (
					<Button
						variant="ghost"
						size="sm"
						className="shrink-0"
						aria-label={t("me.devices.manageAppAccess", { device: name })}
						onClick={() => onManageApps(device.id)}
					>
						{t("me.devices.appAccess")}
					</Button>
				)}
				{!unknown && renderDeviceAction?.(device)}
				<DropdownMenu.Root modal={false}>
					<DropdownMenu.Trigger asChild>
						<IconButton size="sm" disabled={unknown} aria-label={t("me.devices.more", { device: name })}>
							<MoreHorizontal size={16} aria-hidden />
						</IconButton>
					</DropdownMenu.Trigger>
					<DropdownMenu.Portal>
						<DropdownMenu.Content
							align="end"
							sideOffset={4}
							collisionPadding={8}
							className={`${MENU_SURFACE} z-[var(--z-overlay)] min-w-[var(--width-menu)]`}
						>
							<DropdownMenu.Item
								className={`${MENU_ITEM} cursor-pointer data-[highlighted]:bg-[var(--color-bg-hover)]`}
								onSelect={() => setAction({ kind: "edit", device })}
							>
								{t("me.devices.rename")}
							</DropdownMenu.Item>
							{typeof device.favorite === "boolean" ? (
								<DropdownMenu.Item
									className={`${MENU_ITEM} cursor-pointer data-[highlighted]:bg-[var(--color-bg-hover)]`}
									disabled={favorite.isPending}
									onSelect={() => favorite.mutate({ deviceId: device.id, favorite: !device.favorite })}
								>
									{t(device.favorite ? "me.devices.unfavorite" : "me.devices.favorite")}
								</DropdownMenu.Item>
							) : null}
							<DropdownMenu.Item
								className={`${MENU_ITEM} cursor-pointer text-[var(--color-danger)] data-[highlighted]:bg-[var(--color-bg-hover)]`}
								onSelect={() => setAction({ kind: "sign-out", device })}
							>
								{t("me.devices.signOut")}
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Portal>
				</DropdownMenu.Root>
			</DeviceRow>
		);
	}
	return (
		<div className="flex flex-col gap-[var(--spacing-3)]">
			{current.length ? (
				<ListGroup title={t("me.devices.currentGroup")}>
					{current.map(row)}
					{onWelcome && currentDevice && native(currentDevice) && !unknown && currentDevice.status === "online" && (
						<ListRow title={t("me.devices.welcome")} chevron onClick={onWelcome} />
					)}
				</ListGroup>
			) : null}
			{favorites.length ? <ListGroup title={t("me.devices.favoriteGroup")}>{favorites.map(row)}</ListGroup> : null}
			{other.length ? <ListGroup title={t("me.devices.otherGroup")}>{other.map(row)}</ListGroup> : null}
			{favorite.isError ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("me.devices.favoriteFailed")}
				</p>
			) : null}
			{items.length === 0 ? (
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
			{!unknown && lanDirectSupported() && <DeviceLinksPreferenceGroup />}
			{web.length || (showHost && lanDirectSupported()) ? (
				<>
					<ListGroup>
						<Disclosure
							variant="list"
							label={web.length ? t("me.devices.otherWeb", { count: web.length }) : t("me.devices.webSource")}
							expanded={openWeb}
							controls={webList}
							onToggle={() => setOpenWeb(!openWeb)}
						/>
					</ListGroup>
					<div id={webList} hidden={!openWeb}>
						{openWeb ? (
							<ListGroup>
								{showHost && <HostBridgePreference />}
								{web.map(row)}
							</ListGroup>
						) : null}
					</div>
				</>
			) : null}
			{!unknown && editing ? <DeviceRemarkEditor key={editing.id} device={editing} onClose={close} /> : null}
			{!unknown && action?.kind === "sign-out" ? <DeviceSignOutDialog device={action.device} onClose={close} /> : null}
		</div>
	);
}

import { type DeviceSummary, supportsAppleSettingContinuation } from "@yonder/protocol";
import {
	Button,
	ConnectorArtwork,
	DeviceIcon,
	EmptyState,
	ListGroup,
	ListRow,
	useDragScroll,
} from "@yonder/ui-components";
import { useConnectorCatalog, useConnectors, useDevices } from "@yonder/ui-data";
import { useShellChrome } from "@yonder/ui-shell";
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceReference } from "../../shared/device-reference.tsx";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { ConnectorCard, ConnectorTile } from "./connector-card.tsx";
import { type ConnectorQuestion, DeviceSwitches } from "./connector-device-switches.tsx";
import { ConnectorDirectory, OfflineDevices } from "./connector-directory.tsx";
import { applePairKey, groupConnectors } from "./connector-groups.ts";
import { ConnectorPanel } from "./connector-panel.tsx";
import { needsFileRepair, snapshotUnavailable } from "./connector-status.ts";
import { CustomConnectorPanel } from "./custom-connector-panel.tsx";
import { DeviceAccess } from "./device-access.tsx";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";
import { hasNativeQQMail, QQMailSetup } from "./qq-mail-setup.tsx";

export interface ConnectorsSectionProps {
	devicePage?: boolean;
	recommendedOnly?: boolean | undefined;
	onDevicePage?: (open: boolean) => void;
	connectorQuestion?: ConnectorQuestion | undefined;
	initialConnectorId?: string | undefined;
	initialConnectorDeviceId?: string | undefined;
	localFiles?: LocalFilesAdapter | undefined;
	onOpenDevices?: (() => void) | undefined;
	onTryConnector?: ((draft: string) => void) | undefined;
	onAddDevice?: ((platforms: readonly DeviceSummary["platform"][]) => void) | undefined;
}

const ORDER: readonly DeviceSummary["platform"][] = ["macos", "windows", "linux", "ios", "android"];
const TAB =
	"inline-flex min-h-10 max-w-[70%] shrink-0 items-center gap-[var(--spacing-2)] whitespace-nowrap rounded-full bg-[var(--color-bg-card)] px-[var(--spacing-3)] text-caption text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)] aria-pressed:bg-[var(--color-text-primary)] aria-pressed:text-[var(--color-bg-base)] aria-pressed:[&>svg]:text-current";

export function ConnectorsSection({
	devicePage = false,
	recommendedOnly,
	onDevicePage,
	initialConnectorDeviceId,
	connectorQuestion,
	initialConnectorId,
	localFiles,
	onOpenDevices,
	onAddDevice,
	onTryConnector,
}: ConnectorsSectionProps) {
	const { t } = useTranslation();
	const { mode } = useShellChrome();
	const appleFiles = localFiles?.supports?.("apple-files") === true;
	const catalog = useConnectorCatalog(true, true, appleFiles);
	const connections = useConnectors({ apple: true, android: true, appleFiles });
	const devices = useDevices();
	const [qqMailOpen, setQQMailOpen] = useState(false);
	const missing = snapshotUnavailable(devices.data) || snapshotUnavailable(connections.data);
	const instances = connections.data?.items ?? [];
	const deviceRows = useMemo(() => {
		const current = devices.data?.items.find((device) => device.current)?.platform;
		const priority = (device: DeviceSummary) =>
			device.current ? -2 : device.platform === current ? -1 : ORDER.indexOf(device.platform);
		return (devices.data?.items ?? [])
			.flatMap((device) => {
				if (device.platform === "web") return [];
				const definitions =
					catalog.data?.items.filter(
						(item) =>
							!item.id.startsWith("custom:") &&
							item.platforms.includes(device.platform) &&
							(item.id !== "android-sms" ||
								localFiles?.supports?.(item.id) ||
								connections.data?.items.some(
									(source) => source.deviceId === device.id && source.connectorId === item.id,
								)) &&
							(!device.current ||
								(!item.id.startsWith("apple-") && !item.id.startsWith("android-")) ||
								localFiles?.supports?.(item.id) ||
								connections.data?.items.some(
									(source) => source.deviceId === device.id && source.connectorId === item.id,
								)),
					) ?? [];
				const custom =
					connections.data?.items.filter(
						(item) => item.deviceId === device.id && item.connectorId.startsWith("custom:"),
					) ?? [];
				return definitions.length || custom.length
					? [
							{
								device,
								custom,
								cards: groupConnectors(
									definitions,
									device.platform,
									connections.data?.items.filter((i) => i.deviceId === device.id),
								),
								target: `connector-device-${device.id}`,
							},
						]
					: [];
			})
			.sort((a, b) => priority(a.device) - priority(b.device));
	}, [devices.data, catalog.data, connections.data, localFiles]);
	const rows = deviceRows.map((row) => {
		const name = deviceDisplayName(row.device);
		const matching = deviceRows.filter(({ device }) => deviceDisplayName(device) === name);
		const suffix = matching.length > 1 ? ` · ${matching.indexOf(row) + 1}` : "";
		return { ...row, name: name + suffix, suffix };
	});
	const loading = catalog.isLoading || connections.isLoading || devices.isLoading;
	const failed =
		(catalog.isError && !catalog.data) ||
		(connections.isError && !connections.data) ||
		(devices.isError && !devices.data);

	const nav = useRef<HTMLElement>(null);
	const dragRef = useDragScroll<HTMLElement>("x", nav);
	const [filter, setFilter] = useState("all");
	const [manage, setManage] = useState(false);
	const active = rows.some((row) => row.target === filter) ? filter : "all";
	const focusSection = useRef<string | null>(null);
	useLayoutEffect(() => {
		if (loading || failed) return;
		if (active !== filter) setFilter(active);
		const bar = nav.current;
		if (!bar) return;
		const scroller = bar.closest<HTMLElement>("[data-frame-scroll]");
		if (scroller) scroller.scrollTop = 0;
		const button = bar.querySelector<HTMLElement>('button[aria-pressed="true"]');
		if (button) {
			const left = button.offsetLeft;
			if (left < bar.scrollLeft || left + button.offsetWidth > bar.scrollLeft + bar.clientWidth)
				bar.scrollLeft = left - (bar.clientWidth - button.offsetWidth) / 2;
		}
		if (focusSection.current && active === focusSection.current) {
			document.getElementById(active)?.focus({ preventScroll: true });
			focusSection.current = null;
		}
	}, [active, filter, loading, failed]);

	const [selected, setSelected] = useState<{
		groupId: string;
		deviceId: string;
		scoped?: boolean;
		question?: ConnectorQuestion | undefined;
	} | null>(null);
	// A deep link only opens the existing panel. Grants still require its device-specific switch.
	const opened = useRef<string | undefined>(undefined);
	useEffect(() => {
		const route = JSON.stringify([initialConnectorId, initialConnectorDeviceId, connectorQuestion?.cardId]);
		if (opened.current === route || loading || failed) return;
		opened.current = route;
		setSelected(null);

		setFilter("all");
		if (!initialConnectorId && !initialConnectorDeviceId) return;
		for (const { device, cards, target, custom } of deviceRows) {
			if (initialConnectorDeviceId && device.id !== initialConnectorDeviceId) continue;
			const group = cards.find((card) => card.members.some((member) => member.id === initialConnectorId));
			if (initialConnectorId && !group && !custom.some((item) => item.connectorId === initialConnectorId)) continue;

			setManage(true);
			if (initialConnectorDeviceId || !group || group.id === "computer") setFilter(target);
			if (!group || group.id === "computer") {
				if (active === target) document.getElementById(target)?.focus({ preventScroll: true });
				else focusSection.current = target;
			} else
				setSelected({
					groupId: group.id,
					deviceId: device.id,
					scoped: Boolean(initialConnectorDeviceId),
					question:
						device.current &&
						initialConnectorDeviceId === device.id &&
						initialConnectorId === group.id &&
						supportsAppleSettingContinuation(group.id, device.platform)
							? connectorQuestion
							: undefined,
				});
			break;
		}
	}, [connectorQuestion, initialConnectorId, initialConnectorDeviceId, loading, failed, deviceRows, active]);
	const selectedRow = rows.find(({ device }) => device.id === selected?.deviceId);
	const selectedCustom = selectedRow?.custom.find((item) => item.connectorId === selected?.groupId);
	const selectedCard = selectedRow?.cards.find((card) => card.id === selected?.groupId);
	const selectedGroup =
		selectedCard && applePairKey(selectedCard.id)
			? (groupConnectors(catalog.data?.items ?? []).find(({ id }) => id === selectedCard.id) ?? selectedCard)
			: selectedCard;
	useEffect(() => {
		if (selected && !selectedCard && !selectedCustom) setSelected(null);
	}, [selected, selectedCard, selectedCustom]);

	const catalogPlatforms = catalog.data?.items.flatMap((definition) => definition.platforms) ?? [];
	const choices = [
		{ key: "all", name: t("connectors.all"), device: undefined, suffix: "" },

		...rows.map(({ target, device, name, suffix }) => ({ key: target, device, name, suffix })),
	];
	if (loading && (manage || devicePage))
		return (
			<ListGroup>
				<ListRow title={t("app.loading")} disabled />
			</ListGroup>
		);
	if (failed && (manage || devicePage))
		return (
			<ListGroup>
				<ListRow
					title={t("connectors.loadFailed")}
					trailing={t("app.retry")}
					onClick={() => {
						void catalog.refetch();
						void connections.refetch();
						void devices.refetch();
					}}
				/>
			</ListGroup>
		);
	if (!manage && !devicePage)
		return (
			<ConnectorDirectory
				catalog={catalog.data?.items ?? []}
				rows={rows}
				instances={instances}
				missing={missing}
				recommendedOnly={recommendedOnly}
				loadingDevices={loading}
				failedDevices={failed}
				onManage={() => {
					setFilter("all");
					if (onDevicePage) onDevicePage(true);
					else setManage(true);
				}}
				onRetry={() => {
					void catalog.refetch();
					void connections.refetch();
					void devices.refetch();
				}}
				localFiles={localFiles}
				onOpenDevices={onOpenDevices}
				onAddDevice={onAddDevice}
				onTryConnector={onTryConnector}
			/>
		);
	const back = mode === "wide" && !devicePage && (
		<Button
			variant="link"
			className="self-start"
			onClick={() => (devicePage && onDevicePage ? onDevicePage(false) : setManage(false))}
		>
			{t("connectors.directory.back")}
		</Button>
	);
	if (!rows.length) {
		const addDevice = catalogPlatforms.length && onAddDevice ? () => onAddDevice(catalogPlatforms) : undefined;
		const onClick = addDevice ?? onOpenDevices;
		return (
			<div className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
				{back}
				<ListGroup>
					<EmptyState
						as="li"
						variant="inline"
						title={t(devices.data?.items.length ? "connectors.empty" : "me.devices.emptyTitle")}
						action={
							onClick ? (
								<Button size="sm" variant="link" onClick={onClick}>
									{t(addDevice ? "me.devices.add" : "connectors.viewDevices")}
								</Button>
							) : undefined
						}
					/>
				</ListGroup>
			</div>
		);
	}
	const offlineRows = rows.filter((row) => !missing && row.device.status === "offline");
	const renderDevice = ({ device, cards, custom, target, name }: (typeof rows)[number]) => (
		<section
			key={device.id}
			id={target}
			tabIndex={-1}
			aria-label={name}
			className="min-w-0 scroll-mt-[var(--spacing-16)] space-y-[var(--spacing-3)]"
		>
			<header className="flex items-center justify-between gap-[var(--spacing-3)]">
				<div className="min-w-0">
					<h2 className="break-words text-body font-medium">
						<DeviceReference
							name={name}
							device={device}
							status={missing || devices.isError || devices.isPaused ? undefined : device.status}
						/>
					</h2>
					<p className="text-caption text-[var(--color-text-tertiary)]">
						{t(`me.devices.platforms.${device.platform}`)}
						{device.current ? ` · ${t("me.account.sessionCurrent")}` : ""}
						{!missing && device.status === "offline" ? ` · ${t("me.devices.offline")}` : ""}
					</p>
				</div>
				{!missing && device.current && localFiles && (
					<DeviceAccess
						device={device}
						groups={cards}
						instances={instances.filter((item) => item.deviceId === device.id)}
						localFiles={localFiles}
					/>
				)}
			</header>
			{cards
				.filter((group) => group.id === "computer")
				.map((group) => (
					<ListGroup key={group.id}>
						<DeviceSwitches
							snapshotUnavailable={missing}
							device={device}
							members={group.members}
							instances={instances.filter((item) => item.deviceId === device.id)}
							localFiles={localFiles}
							direct
							onTry={onTryConnector}
							onRetry={() => {
								void connections.refetch();
								void devices.refetch();
							}}
						/>
					</ListGroup>
				))}
			<div className="space-y-[var(--spacing-3)]">
				{(cards.some((group) => group.id !== "computer") ||
					(!missing && hasNativeQQMail() && device.current && device.platform === "macos")) && (
					<ListGroup>
						{!missing && hasNativeQQMail() && device.current && device.platform === "macos" ? (
							<ConnectorTile
								id="qq-mail-local"
								brand="qq-mail"
								title={t("connectors.qqMail.title")}
								description={t("connectors.qqMail.summary")}
								ariaLabel={`${t("connectors.connect")} · ${t("connectors.qqMail.title")}`}
								trailing={<Plus size={18} />}
								onOpen={() => setQQMailOpen(true)}
							/>
						) : null}
						{cards
							.filter((group) => group.id !== "computer")
							.map((group) => (
								<ConnectorCard
									permissionStatus={localFiles?.permissionStatus}
									snapshotUnavailable={missing}
									key={group.id}
									group={group}
									device={device}
									instances={instances}
									onOpen={() => setSelected({ groupId: group.id, deviceId: device.id, scoped: active !== "all" })}
								/>
							))}
					</ListGroup>
				)}
				{custom.length > 0 && (
					<ListGroup>
						{custom.map((item) => (
							<ListRow
								key={item.id}
								chevron
								onClick={() => setSelected({ groupId: item.connectorId, deviceId: device.id })}
								leading={
									<ConnectorArtwork
										id={item.connectorId}
										brand={item.brand ?? catalog.data?.items.find(({ id }) => id === item.connectorId)?.brand}
									/>
								}
								title={item.name}
								subtitle={
									missing
										? t("connectors.sheet.authorized")
										: device.status === "offline"
											? t("connectors.connectedOffline")
											: item.status === "online"
												? t("connectors.connected")
												: t("connectors.sheet.customRequest", { device: deviceDisplayName(device) })
								}
							/>
						))}
					</ListGroup>
				)}
			</div>
		</section>
	);
	return (
		<>
			<div className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
				{back}
				<nav
					data-connector-devices
					ref={dragRef}
					aria-label={t("connectors.device")}
					className="sticky top-0 z-10 flex min-w-0 max-w-full shrink-0 gap-[var(--spacing-2)] overflow-x-auto select-none bg-[var(--color-bg-page)] py-[var(--spacing-2)] [scrollbar-width:none]"
				>
					{choices.map(({ key, name, device, suffix }, index) => (
						<button
							key={key}
							type="button"
							aria-pressed={active === key}
							className={TAB}
							title={name}
							onClick={() => setFilter(key)}
							onKeyDown={(event) => {
								const next =
									event.key === "ArrowRight"
										? (index + 1) % choices.length
										: event.key === "ArrowLeft"
											? (index + choices.length - 1) % choices.length
											: event.key === "Home"
												? 0
												: event.key === "End"
													? choices.length - 1
													: null;
								if (next === null) return;
								event.preventDefault();
								nav.current?.querySelectorAll("button")[next]?.focus({ preventScroll: true });
								setFilter(choices[next]?.key ?? "all");
							}}
						>
							{device && <DeviceIcon platform={device.platform} />}
							{device ? (
								<DeviceReference
									embedded
									name={deviceDisplayName(device)}
									status={missing || devices.isError || devices.isPaused ? undefined : device.status}
								/>
							) : (
								<span className="truncate">{name}</span>
							)}
							{suffix}
						</button>
					))}
					{onAddDevice ? (
						<button type="button" className={TAB} onClick={() => onAddDevice(catalogPlatforms)}>
							<Plus size={16} aria-hidden />
							{t("me.devices.add")}
						</button>
					) : null}
				</nav>
				{rows
					.filter((row) => (active === "all" ? missing || row.device.status !== "offline" : active === row.target))
					.map(renderDevice)}
				{active === "all" && offlineRows.length > 0 && (
					<OfflineDevices
						count={offlineRows.length}
						repairs={
							offlineRows.filter((row) => needsFileRepair(instances.filter((i) => i.deviceId === row.device.id))).length
						}
					>
						{offlineRows.map(renderDevice)}
					</OfflineDevices>
				)}
			</div>
			{selectedCustom ? (
				<CustomConnectorPanel item={selectedCustom} onClose={() => setSelected(null)} />
			) : selectedRow && selectedGroup ? (
				<ConnectorPanel
					snapshotUnavailable={missing}
					key={`${selectedRow.device.id}:${selectedGroup.id}`}
					connectorQuestion={selected?.question}
					group={
						selected?.question
							? { ...selectedGroup, members: selectedGroup.members.filter((member) => member.id === selectedGroup.id) }
							: selectedGroup
					}
					devices={[
						selectedRow.device,
						...rows
							.filter(
								({ device, cards }) =>
									!selected?.scoped &&
									device.id !== selectedRow.device.id &&
									cards.some((card) => card.id === selectedGroup.id),
							)
							.map(({ device }) => device),
					]}
					instances={selected?.scoped ? instances.filter((item) => item.deviceId === selectedRow.device.id) : instances}
					localFiles={localFiles}
					onTry={onTryConnector}
					onRetry={() => {
						void connections.refetch();
						void devices.refetch();
					}}
					onClose={() => setSelected(null)}
				/>
			) : null}
			{qqMailOpen ? <QQMailSetup onClose={() => setQQMailOpen(false)} /> : null}
		</>
	);
}

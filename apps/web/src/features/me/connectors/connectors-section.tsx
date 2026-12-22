import type { DeviceSummary, MailCloudProviderId } from "@yonder/protocol";
import { Button, EmptyState, ListGroup, ListRow, useDragScroll } from "@yonder/ui-components";
import { useConnectorCatalog, useConnectors, useDevices, useMailAccounts, useMailProviders } from "@yonder/ui-data";
import { AlertCircle, Check, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { deviceDisplayName } from "../components/devices-section.tsx";
import { AccountConnectorPanel } from "./account-connector-panel.tsx";
import { ConnectorArtwork } from "./connector-artwork.tsx";
import { ConnectorCard, ConnectorDeviceIcon, ConnectorTile } from "./connector-card.tsx";
import { DeviceSwitches } from "./connector-device-switches.tsx";
import { applePairKey, groupConnectors } from "./connector-groups.ts";
import { ConnectorPanel } from "./connector-panel.tsx";
import { DeviceAccess } from "./device-access.tsx";
import type { LocalFilesAdapter } from "./local-files-adapter.ts";
import { hasNativeQQMail, QQMailSetup } from "./qq-mail-setup.tsx";

export interface ConnectorsSectionProps {
	initialConnectorId?: string | undefined;
	initialConnectorDeviceId?: string | undefined;
	localFiles?: LocalFilesAdapter | undefined;
	onOpenDevices?: (() => void) | undefined;
	onTryConnector?: ((draft: string) => void) | undefined;
	onAddDevice?: ((platforms: readonly DeviceSummary["platform"][]) => void) | undefined;
}

const ORDER: readonly DeviceSummary["platform"][] = ["macos", "windows", "linux", "ios", "android"];
const TAB =
	"inline-flex shrink-0 items-center gap-[var(--spacing-2)] rounded-[var(--radius-control)] px-[var(--spacing-3)] py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] aria-[current=true]:bg-[var(--color-bg-selected)] aria-[current=true]:text-[var(--color-text-primary)]";

export function ConnectorsSection({
	initialConnectorDeviceId,
	initialConnectorId,
	localFiles,
	onOpenDevices,
	onAddDevice,
	onTryConnector,
}: ConnectorsSectionProps) {
	const { t } = useTranslation();
	const catalog = useConnectorCatalog(true, true);
	const connections = useConnectors({ apple: true, android: true });
	const devices = useDevices();
	const [qqMailOpen, setQQMailOpen] = useState(false);
	const mailProviders = useMailProviders();
	const mailAccounts = useMailAccounts();
	const cloudProviders = mailProviders.data?.items ?? [];
	const cloudAccounts = mailAccounts.data?.items ?? [];
	const [selectedCloud, setSelectedCloud] = useState<MailCloudProviderId | null>(null);
	const activeCloudProvider = cloudProviders.find(({ id }) => id === selectedCloud) ?? null;
	const instances = connections.data?.items ?? [];
	const rows = useMemo(() => {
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
								cards: groupConnectors(definitions, device.platform),
								target: `connector-device-${device.id}`,
							},
						]
					: [];
			})
			.sort((a, b) => priority(a.device) - priority(b.device));
	}, [devices.data, catalog.data, connections.data, localFiles]);
	const platforms = [...new Set(rows.map(({ device }) => device.platform))];
	const loading = catalog.isLoading || connections.isLoading || devices.isLoading;
	const failed =
		(catalog.isError && !catalog.data) ||
		(connections.isError && !connections.data) ||
		(devices.isError && !devices.data);

	const nav = useRef<HTMLElement>(null);
	const dragRef = useDragScroll<HTMLElement>("x", nav);
	const [active, setActive] = useState<DeviceSummary["platform"]>();
	const activePlatform = active && platforms.includes(active) ? active : platforms[0];
	const clicked = useRef<{ platform: DeviceSummary["platform"]; scrollTop: number } | null>(null);

	useEffect(() => {
		if (loading || failed || platforms.length < 2) return;
		const bar = nav.current;
		const scroller = bar?.closest<HTMLElement>("[data-frame-scroll]");
		const list = bar?.parentElement;
		if (!bar || !scroller || !list) return;
		const sections = Array.from(list.querySelectorAll<HTMLElement>(":scope > section"));
		const update = () => {
			const choice = clicked.current;
			if (choice && choice.scrollTop === scroller.scrollTop) return;
			clicked.current = null;
			const line = bar.getBoundingClientRect().bottom + 1;
			const current = sections.findLast((section) => section.getBoundingClientRect().top <= line) ?? sections[0];
			const row = rows.find(({ target }) => target === current?.id);
			if (row) setActive(row.device.platform);
		};
		update();
		scroller.addEventListener("scroll", update, { passive: true });
		return () => scroller.removeEventListener("scroll", update);
	}, [rows, platforms.length, loading, failed]);

	const [selected, setSelected] = useState<{ groupId: string; deviceId: string; scoped?: boolean } | null>(null);
	// A deep link only opens the existing panel. Grants still require its device-specific switch.
	const opened = useRef<string | undefined>(undefined);
	useEffect(() => {
		const route = JSON.stringify([initialConnectorId, initialConnectorDeviceId]);
		if (!initialConnectorId || opened.current === route || loading || failed) return;
		opened.current = route;
		setSelected(null);
		for (const { device, cards } of rows) {
			if (initialConnectorDeviceId && device.id !== initialConnectorDeviceId) continue;
			const group = cards.find((card) => card.members.some((member) => member.id === initialConnectorId));
			if (group?.id === "computer") {
				const section = document.getElementById(`connector-device-${device.id}`);
				section?.scrollIntoView?.({ block: "start" });
				section?.focus({ preventScroll: true });
				break;
			}
			if (group) {
				setSelected({ groupId: group.id, deviceId: device.id, scoped: Boolean(initialConnectorDeviceId) });
				break;
			}
		}
	}, [initialConnectorId, initialConnectorDeviceId, loading, failed, rows]);
	const selectedRow = rows.find(({ device }) => device.id === selected?.deviceId);
	const selectedCard = selectedRow?.cards.find((card) => card.id === selected?.groupId);
	const selectedGroup =
		selectedCard && applePairKey(selectedCard.id)
			? (groupConnectors(catalog.data?.items ?? []).find(({ id }) => id === selectedCard.id) ?? selectedCard)
			: selectedCard;
	useEffect(() => {
		if (selected && !selectedCard) setSelected(null);
	}, [selected, selectedCard]);

	const catalogPlatforms = catalog.data?.items.flatMap((definition) => definition.platforms) ?? [];
	function jump(platform: DeviceSummary["platform"]) {
		const row = rows.find(({ device }) => device.platform === platform);
		const section = row ? document.getElementById(row.target) : null;
		if (!section) return;
		section.scrollIntoView({ block: "start", behavior: "instant" });
		section.focus({ preventScroll: true });
		const scroller = section.closest("[data-frame-scroll]");
		clicked.current = scroller ? { platform, scrollTop: scroller.scrollTop } : null;
		setActive(platform);
	}

	if (loading)
		return (
			<ListGroup>
				<ListRow title={t("app.loading")} disabled />
			</ListGroup>
		);
	if (failed)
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
	const generalSection = cloudProviders.length ? (
		<section
			id="connector-general"
			tabIndex={-1}
			aria-label={t("connectors.mail.sectionTitle")}
			className="min-w-0 scroll-mt-[var(--spacing-16)] space-y-[var(--spacing-3)]"
		>
			<header>
				<h2 className="break-words text-body font-medium">{t("connectors.mail.sectionTitle")}</h2>
			</header>
			<div className="@container">
				<div className="grid grid-cols-1 gap-[var(--spacing-3)] @[40rem]:grid-cols-2">
					{cloudProviders.map((provider) => {
						const bound = cloudAccounts.filter((item) => item.provider === provider.id);
						const needsReauth = bound.some((item) => item.status === "needs_reauth");
						const active = bound.filter((item) => item.enabled && item.status === "connected").length;
						const name = t(`connectors.mail.providers.${provider.id}.name`);
						const statusLabel = needsReauth
							? t("connectors.mail.needsReauth")
							: active > 0
								? active === 1
									? t("connectors.connected")
									: t("connectors.mail.connectedCount", { count: active })
								: provider.available
									? t("connectors.connect")
									: t("connectors.mail.unavailable");
						const tone = needsReauth ? "danger" : active > 0 ? "success" : "default";
						const trailing = needsReauth ? (
							<AlertCircle size={18} />
						) : active > 0 ? (
							<Check size={18} />
						) : (
							<Plus size={18} />
						);
						return (
							<ConnectorTile
								key={provider.id}
								id={provider.id}
								brand={provider.id}
								title={name}
								description={t(`connectors.mail.providers.${provider.id}.description`)}
								statusLabel={statusLabel}
								ariaLabel={`${statusLabel} · ${name}`}
								tone={tone}
								muted={!provider.available && bound.length === 0}
								trailing={trailing}
								onOpen={() => setSelectedCloud(provider.id)}
							/>
						);
					})}
				</div>
			</div>
		</section>
	) : null;

	const cloudPanel = activeCloudProvider ? (
		<AccountConnectorPanel
			key={activeCloudProvider.id}
			provider={activeCloudProvider}
			accounts={cloudAccounts.filter((item) => item.provider === activeCloudProvider.id)}
			onClose={() => setSelectedCloud(null)}
		/>
	) : null;

	if (!rows.length) {
		const addDevice = catalogPlatforms.length && onAddDevice ? () => onAddDevice(catalogPlatforms) : undefined;
		const onClick = addDevice ?? onOpenDevices;
		return (
			<>
				<div className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
					{generalSection}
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
				{cloudPanel}
			</>
		);
	}
	return (
		<>
			<div className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
				{generalSection}
				<div className="flex min-w-0 flex-col gap-[var(--spacing-6)]">
					<nav
						ref={dragRef}
						aria-label={t("connectors.device")}
						className="sticky top-0 z-10 flex min-w-0 max-w-full shrink-0 gap-[var(--spacing-2)] overflow-x-auto select-none bg-[var(--color-bg-base)] py-[var(--spacing-2)]"
					>
						{platforms.map((platform) => (
							<button
								key={platform}
								type="button"
								aria-current={activePlatform === platform || undefined}
								className={TAB}
								onClick={() => jump(platform)}
							>
								<ConnectorDeviceIcon platform={platform} />
								{t(`me.devices.platforms.${platform}`)}
							</button>
						))}
						{onAddDevice ? (
							<button type="button" className={TAB} onClick={() => onAddDevice(catalogPlatforms)}>
								<Plus size={16} aria-hidden />
								{t("me.devices.add")}
							</button>
						) : null}
					</nav>
					{rows.map(({ device, cards, custom, target }) => (
						<section
							key={device.id}
							id={target}
							tabIndex={-1}
							aria-label={deviceDisplayName(device)}
							className="min-w-0 scroll-mt-[var(--spacing-16)] space-y-[var(--spacing-3)]"
						>
							<header className="flex items-center justify-between gap-[var(--spacing-3)]">
								<div className="min-w-0">
									<h2 className="break-words text-body font-medium">{deviceDisplayName(device)}</h2>
									<p className="text-caption text-[var(--color-text-tertiary)]">
										{t(`me.devices.platforms.${device.platform}`)}
										{device.current ? ` · ${t("me.account.sessionCurrent")}` : ""}
										{device.status === "offline" ? ` · ${t("me.devices.offline")}` : ""}
									</p>
								</div>
								{device.current && localFiles && (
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
							<div className="@container">
								<div className="grid grid-cols-1 gap-[var(--spacing-3)] @[40rem]:grid-cols-2">
									{hasNativeQQMail() && device.current && device.platform === "macos" ? (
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
												key={group.id}
												group={group}
												device={device}
												instances={instances}
												onOpen={() => setSelected({ groupId: group.id, deviceId: device.id })}
											/>
										))}
									{custom.map((item) => (
										<div
											key={item.id}
											className="flex min-w-0 items-center gap-[var(--spacing-3)] rounded-[var(--radius-card)] bg-[var(--color-bg-card)] p-[var(--spacing-3)]"
										>
											<ConnectorArtwork
												id={item.connectorId}
												brand={catalog.data?.items.find(({ id }) => id === item.connectorId)?.brand}
											/>
											<div className="min-w-0 flex-1">
												<div className="truncate text-body font-medium">{item.name}</div>
												<div className="text-caption text-[var(--color-text-secondary)]">
													{t("connectors.sheet.custom")} ·{" "}
													{t(
														device.status === "offline"
															? "connectors.connectedOffline"
															: item.status === "online"
																? "connectors.connected"
																: "connectors.connectedNotReady",
													)}
												</div>
												{item.status === "offline" && (
													<div className="text-caption text-[var(--color-text-secondary)]">
														{t("connectors.sheet.customRequest", { device: deviceDisplayName(device) })}
													</div>
												)}
											</div>
										</div>
									))}
								</div>
							</div>
						</section>
					))}
				</div>
			</div>
			{selectedRow && selectedGroup ? (
				<ConnectorPanel
					key={`${selectedRow.device.id}:${selectedGroup.id}`}
					group={selectedGroup}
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
			{cloudPanel}
			{qqMailOpen ? <QQMailSetup onClose={() => setQQMailOpen(false)} /> : null}
		</>
	);
}

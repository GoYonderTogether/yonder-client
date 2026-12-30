import { Button, DeviceIcon, EmptyState, ListGroup, ListRow, SearchInput, useDragScroll } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { CircleCheck, MonitorSmartphone, Plug, Plus, SquareTerminal } from "lucide-react";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceSwitches } from "./connector-device-switches.tsx";
import { ConnectorFollowUps } from "./connector-follow-ups.tsx";
import { ConnectorPanel } from "./connector-panel.tsx";
import { connectedForDisplay } from "./connector-status.ts";
import type { ConnectorsSectionProps } from "./connectors-section.tsx";
import { CustomConnectorPanel } from "./custom-connector-panel.tsx";
import { DirectoryOverview } from "./directory-overview.tsx";
import { DirectoryTile, directoryStatusLabels, WelcomeTile } from "./directory-tile.tsx";
import { McpImport } from "./mcp-import.tsx";

import {
	type DirectoryChoice,
	type DirectorySource,
	type systems,
	useDirectoryGroups,
} from "./use-directory-groups.ts";

interface Props extends ConnectorsSectionProps, DirectorySource {
	onManage: () => void;
	onRetry: () => void;
}
export function OfflineDevices({ count, repairs, children }: { count: number; repairs: number; children: ReactNode }) {
	const { t } = useTranslation();
	return (
		<details className="space-y-[var(--spacing-3)]">
			<summary className="cursor-pointer py-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
				{t("connectors.directory.offlineDevices", { count })}
				{repairs > 0 && (
					<span className="text-[var(--color-danger)]"> · {t("connectors.directory.repair", { count: repairs })}</span>
				)}
			</summary>
			{children}
		</details>
	);
}
export function ConnectorDirectory({
	rows,
	catalog,
	instances,
	missing,
	recommendedOnly,
	loadingDevices,
	failedDevices,
	onManage,
	onAddDevice,
	onOpenDevices,
	localFiles,
	onRetry,
	onTryConnector,
}: Props) {
	const { t } = useTranslation();
	const {
		query,
		setQuery,
		text,
		category,
		setCategory,
		tabs,
		all,
		platform,
		groups,
		current,
		target,
		mail,
		external,
		close,
		chooseDevice,
	} = useDirectoryGroups({
		rows,
		catalog,
		instances,
		missing,
		recommendedOnly,
		loadingDevices,
		failedDevices,
		localFiles,
	});
	const [browsing, setBrowsing] = useState(false);
	const overview = !recommendedOnly && !browsing && !text;
	const categoryName = useId();
	const strip = useRef<HTMLDivElement>(null);
	const drag = useDragScroll("x", strip);
	const selectedIndex = text ? -1 : tabs.indexOf(category);
	useLayoutEffect(() => {
		const bar = strip.current;
		if (!bar || selectedIndex < 0) return;
		const pill = bar.querySelector("input:checked")?.parentElement;
		if (!pill) return;
		if (pill.offsetLeft < bar.scrollLeft || pill.offsetLeft + pill.offsetWidth > bar.scrollLeft + bar.clientWidth)
			bar.scrollLeft = pill.offsetLeft - (bar.clientWidth - pill.offsetWidth) / 2;
	}, [selectedIndex]);
	function selectCategory(id: typeof category) {
		setCategory(id);
		setQuery("");
	}
	const [selectedSystem, selectSystem] = useState<(typeof systems)[number]["id"]>();
	const filters = groups.flatMap((group) => (group[2] ? [{ system: group[2], title: group[0], group }] : []));
	const active =
		filters.find(({ system }) => system.id === selectedSystem) ??
		filters.find(({ system }) => system.platforms.includes(platform)) ??
		filters[0];
	const visible = active ? [active.group] : groups;
	const empty = !failedDevices && !loadingDevices && !groups.length;
	const mailLoading = mail.items.some((item) => item.status.kind === "loading");
	const noSuggestions =
		empty &&
		!recommendedOnly &&
		!text &&
		category === "recommended" &&
		!mail.notice &&
		!external.notice &&
		!mailLoading;
	const manage = (
		<Button variant="link" onClick={onManage}>
			<MonitorSmartphone size={ICON_SIZE.sm} aria-hidden />
			{t("connectors.directory.myDevices")}
		</Button>
	);
	const [importing, setImporting] = useState(false);
	const customAction =
		!missing && (external.enabled || onTryConnector) ? (
			<div className="grid gap-[var(--spacing-2)]">
				{external.enabled && (
					<Button variant="primary" onClick={() => setImporting(true)}>
						{t("connectors.mcp.add")}
					</Button>
				)}
				{onTryConnector && (
					<Button variant="secondary" onClick={() => onTryConnector(t("connectors.directory.customDraft"))}>
						{t("connectors.directory.customAction")}
					</Button>
				)}
			</div>
		) : null;
	const linuxOnly = current?.platforms.length === 1 && current.platforms[0] === "linux";
	const isCustom = current?.id.startsWith("custom:");
	const custom = isCustom && target?.bound.find((item) => item.connectorId === current?.id);

	const add =
		current && onAddDevice && current.platforms.length
			? () => {
					close();
					onAddDevice(current.platforms);
				}
			: onOpenDevices;
	const linuxHint =
		current?.capability === "terminal" ? "connectors.directory.linuxTerminal" : "connectors.directory.linuxFiles";
	const addButton = linuxOnly ? (
		<p className="text-caption text-[var(--color-text-secondary)]">{t(linuxHint)}</p>
	) : add && !missing && !isCustom ? (
		<Button variant="link" onClick={add}>
			<Plus size={ICON_SIZE.sm} />
			{t("me.devices.add")}
		</Button>
	) : null;
	const platforms = current?.platforms.map((platform) => t(`me.devices.platforms.${platform}`)).join(" / ");
	const compatible =
		platforms && current?.choices.length ? (
			<p className="text-caption text-[var(--color-text-secondary)]">
				{t("connectors.directory.supports", { platforms })}
			</p>
		) : null;
	const offlineRows = current?.choices.filter((row) => row.offline) ?? [];
	const offlineRepairs = offlineRows.filter((row) => row.status.reason === "repair").length;
	function choice(row: DirectoryChoice) {
		const { device, name, status, offline } = row;
		const subtitle = [
			t(`me.devices.platforms.${device.platform}`),
			device.current ? t("me.account.sessionCurrent") : null,
			!missing && status.kind === "unknown"
				? t("connectors.directory.unknown")
				: offline
					? t("me.devices.offline")
					: null,
		]
			.filter(Boolean)
			.join(" · ");
		const state =
			status.kind === "issue"
				? t(directoryStatusLabels[status.reason ?? status.kind])
				: connectedForDisplay(status)
					? t("connectors.mail.status.connected")
					: status.connected
						? t("connectors.sheet.authorized")
						: t("connectors.sheet.deviceUnconnected");
		return (
			<ListRow
				key={device.id}
				leading={<DeviceIcon platform={device.platform} />}
				title={name}
				subtitle={subtitle}
				trailing={
					<span className={connectedForDisplay(status) ? "text-caption text-[var(--color-success)]" : "text-caption"}>
						{state}
					</span>
				}
				chevron
				onClick={() => chooseDevice(device.id)}
			/>
		);
	}
	return (
		<>
			<div data-connector-directory className="flex min-w-0 flex-col gap-[var(--spacing-4)]">
				{!recommendedOnly && (
					<>
						<SearchInput
							placeholder={t("connectors.directory.search")}
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						{browsing && (
							<>
								<Button
									variant="link"
									className="self-start"
									onClick={() => {
										setBrowsing(false);
										selectCategory("recommended");
									}}
								>
									{t("connectors.directory.back")}
								</Button>
								<div
									ref={drag}
									role="radiogroup"
									aria-label={t("connectors.directory.categories")}
									className="relative flex min-w-0 shrink-0 gap-[var(--spacing-2)] overflow-x-auto select-none [scrollbar-width:none]"
								>
									{tabs.map((id, index) => (
										<label
											key={id}
											data-focus-frame
											className="relative inline-flex min-h-[var(--hit-target)] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-[var(--radius-full)] bg-[var(--color-bg-subtle)] px-[var(--spacing-4)] text-body text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-hover)] has-checked:bg-[var(--color-accent-subtle)] has-checked:font-medium has-checked:text-[var(--color-accent-text)]"
										>
											<input
												type="radio"
												name={categoryName}
												data-focus-proxy
												value={id}
												checked={selectedIndex === index}
												tabIndex={Math.max(0, selectedIndex) === index ? 0 : -1}
												className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
												onChange={() => selectCategory(id)}
												onKeyDown={(event) => {
													const next =
														event.key === "Home"
															? 0
															: event.key === "End"
																? tabs.length - 1
																: event.key === "ArrowRight" || event.key === "ArrowDown"
																	? (index + 1) % tabs.length
																	: event.key === "ArrowLeft" || event.key === "ArrowUp"
																		? (index + tabs.length - 1) % tabs.length
																		: null;
													if (next === null) return;
													event.preventDefault();
													const value = tabs[next];
													if (value) selectCategory(value);
													strip.current?.querySelectorAll("input")[next]?.focus({ preventScroll: true });
												}}
											/>
											{t(`connectors.directory.${id}`)}
										</label>
									))}
								</div>
							</>
						)}
					</>
				)}
				{(text || (category !== "mail" && category !== "external")) &&
					(failedDevices ? (
						<Button variant="link" onClick={onRetry}>
							{t("connectors.loadFailed")} · {t("app.retry")}
						</Button>
					) : loadingDevices ? (
						<p role="status">{t("app.loading")}</p>
					) : null)}
				{!recommendedOnly && !text && category === "custom" && !loadingDevices && !failedDevices && (
					<ConnectorFollowUps instances={missing ? [] : instances} />
				)}
				{!recommendedOnly && (text || category === "recommended" || category === "mail") && mail.notice}
				{(text || category === "external" || category === "recommended") && external.notice}
				{overview ? (
					<DirectoryOverview
						items={all}
						manage={manage}
						browse={(id) => {
							selectCategory(id);
							setBrowsing(true);
						}}
					/>
				) : (
					<>
						{filters.length > 1 && (
							<fieldset
								aria-label={t("connectors.directory.filterSystem")}
								className="flex min-w-0 items-center gap-[var(--spacing-1)] overflow-x-auto [scrollbar-width:none]"
							>
								{filters.map(({ system, title }) => (
									<Button
										key={system.id}
										variant="ghost"
										aria-label={title}
										aria-pressed={active?.system.id === system.id}
										className="flex-1 h-auto! px-[var(--spacing-1)]! py-[var(--spacing-2)]"
										onClick={() => selectSystem(system.id)}
									>
										<span className="flex flex-col items-center gap-[var(--spacing-1)] whitespace-nowrap text-caption">
											{system.id === "linux" ? (
												<SquareTerminal size={ICON_SIZE.sm} aria-hidden />
											) : system.id === "apple" ? (
												<MonitorSmartphone size={ICON_SIZE.sm} aria-hidden />
											) : (
												<DeviceIcon platform={system.id} className="size-[var(--icon-sm)]" />
											)}
											{system.id === "apple" ? "Apple" : title}
										</span>
									</Button>
								))}
							</fieldset>
						)}
						{visible.map(([title, entries]) =>
							recommendedOnly ? (
								<div
									key={title}
									className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))] gap-x-[var(--spacing-3)] gap-y-[8px] sm:gap-y-[10px]"
								>
									{entries.map((item) => (
										<WelcomeTile key={item.id} {...item} />
									))}
								</div>
							) : (
								<ListGroup
									className={filters.length > 1 ? "[&>h2]:sr-only" : ""}
									key={title}
									title={!text && (category === "recommended" || category === "custom") ? undefined : title}
								>
									{entries.map((item) => (
										<DirectoryTile key={item.id} {...item} />
									))}
								</ListGroup>
							),
						)}
						{empty && !recommendedOnly && !text && category === "custom" ? (
							<EmptyState
								icon={<Plug />}
								title={t("connectors.directory.noCustom")}
								body={t(external.enabled ? "connectors.mcp.emptyHint" : "connectors.directory.customHint")}
								action={customAction}
							/>
						) : noSuggestions ? (
							<EmptyState
								icon={<CircleCheck />}
								title={t("connectors.directory.noSuggestions")}
								action={
									<div className="flex flex-col items-center gap-[var(--spacing-2)]">
										<Button onClick={() => setCategory("system")}>{t("connectors.directory.browseSystem")}</Button>
										{manage}
									</div>
								}
							/>
						) : empty && !recommendedOnly && !text && category === "recommended" ? (
							mailLoading && !mail.notice && !external.notice && <p role="status">{t("app.loading")}</p>
						) : empty ? (
							<p role="status" className="text-caption text-[var(--color-text-secondary)]">
								{t(text ? "connectors.directory.noResults" : "connectors.empty")}
							</p>
						) : null}
						{!text && category === "custom" && !recommendedOnly && groups.length > 0 && customAction}
						{!recommendedOnly && !text && !noSuggestions && (category === "recommended" || category === "system") && (
							<div className="self-start">{manage}</div>
						)}
					</>
				)}
			</div>
			{importing && external.enabled && <McpImport onClose={() => setImporting(false)} onAsk={onTryConnector} />}
			{mail.panel}
			{external.panel(onTryConnector)}
			{custom && current ? (
				<CustomConnectorPanel
					onTry={onTryConnector}
					item={custom}
					onClose={close}
					onChange={current.choices.length > 1 ? () => chooseDevice() : undefined}
				/>
			) : current && target && !current.capability && !isCustom ? (
				<ConnectorPanel
					snapshotUnavailable={missing}
					key={target.device.id}
					group={target.group}
					details={
						<>
							{compatible}
							{current.choices.length > 1 && (
								<Button variant="link" onClick={() => chooseDevice()}>
									{t("connectors.directory.change")}
								</Button>
							)}
						</>
					}
					devices={[target.device]}
					instances={target.bound}
					localFiles={localFiles}
					onRetry={onRetry}
					onTry={onTryConnector}
					onClose={close}
				/>
			) : current ? (
				<ConnectorPanel
					snapshotUnavailable={missing}
					onClose={close}
					details={compatible}
					preview={{
						title: current.title,
						artwork: current.id,
						description: current.description,
						content: target ? (
							<>
								<div className="flex items-center justify-between gap-[var(--spacing-2)]">
									<h3 className="min-w-0 break-words text-body font-medium">
										{target.name}
										{target.offline && (
											<span className="text-caption text-[var(--color-text-secondary)]">
												{" "}
												· {t("me.devices.offline")}
											</span>
										)}
									</h3>
									{current.choices.length > 1 && (
										<Button variant="link" className="shrink-0 whitespace-nowrap" onClick={() => chooseDevice()}>
											{t("connectors.directory.change")}
										</Button>
									)}
								</div>
								{target.device.platform === "linux" && !target.status.connected && !missing && current.capability && (
									<p className="text-caption text-[var(--color-text-secondary)]">{t(linuxHint)}</p>
								)}
								{current.capability ? (
									<ListGroup>
										<DeviceSwitches
											snapshotUnavailable={missing}
											key={target.device.id}
											direct
											capabilityFilter={current.capability}
											members={target.group.members}
											device={target.device}
											instances={instances.filter((i) => i.deviceId === target.device.id)}
											localFiles={localFiles}
											onRetry={onRetry}
											onTry={onTryConnector}
										/>
									</ListGroup>
								) : (
									<p>
										{missing
											? t("connectors.sheet.authorized")
											: target.offline
												? t("connectors.connectedOffline")
												: target.status.kind === "issue"
													? t("connectors.sheet.customRequest", { device: target.name })
													: t("connectors.connected")}
									</p>
								)}
							</>
						) : (
							<>
								{!current.choices.length ? (
									<p>
										{isCustom
											? t("connectors.directory.customHint")
											: t("connectors.directory.noDevice", {
													platforms: current.platforms.map((p) => t(`me.devices.platforms.${p}`)).join(" / "),
												})}
									</p>
								) : null}
								{current.choices.some((c) => !c.offline) && (
									<ListGroup>{current.choices.filter((c) => !c.offline).map(choice)}</ListGroup>
								)}
								{offlineRows.length > 0 && (
									<OfflineDevices count={offlineRows.length} repairs={offlineRepairs}>
										<ListGroup>{offlineRows.map(choice)}</ListGroup>
									</OfflineDevices>
								)}
								{addButton}
							</>
						),
					}}
				/>
			) : null}
		</>
	);
}

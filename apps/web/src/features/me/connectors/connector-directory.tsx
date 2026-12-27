import { Button, DeviceIcon, ListGroup, ListRow, SearchInput } from "@yonder/ui-components";
import { MonitorSmartphone, Plus } from "lucide-react";
import { Fragment, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { DeviceSwitches } from "./connector-device-switches.tsx";
import { ConnectorPanel } from "./connector-panel.tsx";
import { connectedForDisplay } from "./connector-status.ts";
import type { ConnectorsSectionProps } from "./connectors-section.tsx";
import { CustomConnectorPanel } from "./custom-connector-panel.tsx";
import { DirectoryTile, directoryStatusLabels, WelcomeTile } from "./directory-tile.tsx";

import { type DirectoryChoice, type DirectorySource, useDirectoryGroups } from "./use-directory-groups.ts";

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
	const { query, setQuery, text, category, setCategory, tabs, groups, current, target, mail, close, chooseDevice } =
		useDirectoryGroups({
			rows,
			catalog,
			instances,
			missing,
			recommendedOnly,
			loadingDevices,
			failedDevices,
			localFiles,
		});
	const anchor = useId();
	const showJumpLinks = category === "system" && !text && groups.length > 1;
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
			<Plus size={16} />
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
			status.kind === "issue"
				? t(directoryStatusLabels[status.reason ?? status.kind])
				: connectedForDisplay(status)
					? t("connectors.mail.status.connected")
					: status.connected
						? t("connectors.sheet.authorized")
						: t("connectors.sheet.deviceUnconnected"),
		]
			.filter(Boolean)
			.join(" · ");
		return (
			<ListRow
				key={device.id}
				leading={<DeviceIcon platform={device.platform} />}
				title={name}
				subtitle={subtitle}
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
						<nav
							aria-label={t("connectors.directory.categories")}
							className="flex gap-[var(--spacing-1)] overflow-x-auto [scrollbar-width:none]"
						>
							{tabs.map((id) => (
								<button
									type="button"
									key={id}
									aria-pressed={!text && category === id}
									className="shrink-0 cursor-pointer rounded-[var(--radius-control-sm)] px-[var(--spacing-2)] py-[var(--spacing-2)] text-body text-[var(--color-text-secondary)] not-aria-pressed:hover:bg-[var(--color-bg-hover)] aria-pressed:bg-[var(--color-bg-selected)] aria-pressed:font-medium aria-pressed:text-[var(--color-text-primary)]"
									onClick={(event) => {
										setCategory(id);
										setQuery("");
										event.currentTarget.scrollIntoView?.({ inline: "nearest", block: "nearest" });
									}}
								>
									{t(`connectors.directory.${id}`)}
								</button>
							))}
						</nav>
					</>
				)}
				{(text || category !== "mail") &&
					(failedDevices ? (
						<Button variant="link" onClick={onRetry}>
							{t("connectors.loadFailed")} · {t("app.retry")}
						</Button>
					) : loadingDevices ? (
						<p role="status">{t("app.loading")}</p>
					) : null)}
				{!recommendedOnly && (text || category === "recommended" || category === "mail") && mail.notice}
				{showJumpLinks && (
					<nav
						aria-label={t("connectors.directory.jump")}
						className="flex flex-wrap items-center gap-x-[var(--spacing-2)] text-caption text-[var(--color-text-tertiary)]"
					>
						{groups.map(([title], i) => (
							<Fragment key={title}>
								{i > 0 && <span aria-hidden>·</span>}
								<button
									type="button"
									aria-controls={`${anchor}-${i}`}
									className="min-h-[var(--control-sm)] text-[var(--color-accent-text)] hover:underline"
									onClick={() => {
										const heading = document.getElementById(`${anchor}-${i}`);
										heading?.focus({ preventScroll: true });
										heading?.scrollIntoView?.({ block: "start" });
									}}
								>
									{title === t("connectors.directory.apple") ? "Apple" : title}
								</button>
							</Fragment>
						))}
					</nav>
				)}
				{groups.map(([title, entries], i) =>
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
							key={title}
							title={
								showJumpLinks ? (
									<span className="block scroll-mt-[var(--spacing-3)]" id={`${anchor}-${i}`} tabIndex={-1}>
										{title}
									</span>
								) : (
									title
								)
							}
						>
							{entries.map((item) => (
								<DirectoryTile key={item.id} {...item} />
							))}
						</ListGroup>
					),
				)}
				{!failedDevices && !loadingDevices && !groups.length && (
					<p role="status" className="text-caption text-[var(--color-text-secondary)]">
						{t(
							text
								? "connectors.directory.noResults"
								: category === "custom"
									? "connectors.directory.noCustom"
									: "connectors.empty",
						)}
					</p>
				)}
				{!text && category === "custom" && !recommendedOnly && (
					<div className="flex flex-col items-start gap-[var(--spacing-2)]">
						<p className="text-caption text-[var(--color-text-secondary)]">{t("connectors.directory.customHint")}</p>
						{!missing && onTryConnector && (
							<Button variant="secondary" onClick={() => onTryConnector(t("connectors.directory.customDraft"))}>
								{t("connectors.directory.customAction")}
							</Button>
						)}
					</div>
				)}
				{!recommendedOnly && !text && (category === "recommended" || category === "system") && (
					<Button variant="link" className="self-start" onClick={onManage}>
						<MonitorSmartphone size={16} aria-hidden />
						{t("connectors.directory.myDevices")}
					</Button>
				)}
			</div>
			{mail.panel}
			{custom && current ? (
				<CustomConnectorPanel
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

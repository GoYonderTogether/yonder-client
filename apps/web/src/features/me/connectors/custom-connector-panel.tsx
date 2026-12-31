import type { ConnectorInstance } from "@yonder/protocol";
import { Button, ListGroup, ListRow } from "@yonder/ui-components";
import { useDevices, useWatches } from "@yonder/ui-data";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { customWakeReasons } from "../../../lib/custom-connector-access.ts";
import { checkSummary, recordChecks } from "../../../pages/watch-records.ts";
import { ConnectorPanel } from "./connector-panel.tsx";
import { snapshotUnavailable } from "./connector-status.ts";
import { CustomConnectorDisconnect } from "./custom-connector-disconnect.tsx";
import { manualConnectorMode, sourceSyncFailed, useCustomConnectorReceipt } from "./custom-connector-receipt.ts";

export function CustomConnectorPanel({
	item,
	onClose,
	onChange,
	onTry,
}: {
	item: ConnectorInstance;
	onClose: () => void;
	onChange?: (() => void) | undefined;
	onTry?: ((draft: string) => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const query = useCustomConnectorReceipt(item, true);
	const data = query.isSuccess && !query.isPlaceholderData && !query.isPaused ? query.data : undefined;
	const manifest = data?.manifest;
	const poll = manifest?.poll;
	const safari =
		item.connectorId === "custom:xiaohongshu"
			? "xiaohongshu"
			: item.connectorId === "custom:douyin"
				? "douyin"
				: undefined;
	const locale = i18n.language;
	const zh = locale.startsWith("zh");
	const navigate = useNavigate();
	const devices = useDevices();
	const device =
		devices.isSuccess && !devices.isPaused && !devices.isPlaceholderData && !snapshotUnavailable(devices.data)
			? devices.data.items.find((d) => d.id === item.deviceId)
			: undefined;
	const status =
		!device || !manifest
			? "connectors.directory.unknown"
			: device.status === "offline"
				? "tasks.watchOffline"
				: item.status === "online"
					? "connectors.sheet.deviceConnected"
					: "connectors.sourceNotReady";
	const watches = useWatches(Boolean(poll));
	const watch =
		poll && watches.isSuccess && !watches.isPaused && !watches.isPlaceholderData
			? watches.data.connectors?.find(
					(w) => w.connectorId === item.connectorId && w.deviceId === item.deviceId && w.sessionId,
				)
			: undefined;
	const history = watch?.sessionId;
	const checks = recordChecks(watches, undefined, item);
	const bound = Boolean(poll && checks.size);
	const date = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
	const seconds = poll?.everySeconds ?? 0;
	const unit = seconds % 3600 === 0 ? "hour" : seconds % 60 === 0 ? "minute" : "second";
	const interval = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(
		seconds / { hour: 3600, minute: 60, second: 1 }[unit],
	);
	const events = Object.entries(manifest?.events ?? {});
	const notifyTypes = manifest
		? customWakeReasons(
				manifest,
				manifest.tools.map((tool) => tool.name),
			)
		: [];
	const { sourceSyncedAt, sourceFailedAt, historyPending } = data ?? {};
	const showCoverage = Boolean(
		sourceSyncedAt || sourceFailedAt || historyPending != null || events.some(([, e]) => e.recordFormat),
	);
	const sourceFailed = sourceSyncFailed(sourceFailedAt, sourceSyncedAt);
	const sourceStatus = [
		sourceFailed && t("connectors.customDetails.sourceFailed", { at: date(sourceFailed) }),
		sourceSyncedAt
			? t("connectors.customDetails.sourceSynced", { at: date(sourceSyncedAt) })
			: t("connectors.customDetails.sourceUnknown"),
		historyPending == null
			? t("connectors.customDetails.historyUnknown")
			: t(historyPending ? "connectors.customDetails.historyPending" : "connectors.customDetails.historyDone"),
	]
		.filter(Boolean)
		.join(" · ");
	const policy = !manifest?.allowWake
		? t(bound ? "connectors.customDetails.noPerRecord" : "connectors.customDetails.passive")
		: !notifyTypes.length
			? zh
				? "目前没有符合提醒条件的事件。"
				: "No events currently meet the notification criteria."
			: zh
				? `首次检查后，近 15 分钟内的「${notifyTypes.join("、")}」可交由助理判断是否提醒。每小时最多评估一次。`
				: `After the first check, the assistant can consider notifying you about ${notifyTypes.join(", ")} from the last 15 minutes, at most once per hour.`;
	const failed = watch?.lastCheckOutcome === "error" || data?.pollFailed;
	const pollResult = failed
		? t("tasks.watchFailed")
		: watch?.lastCheckOutcome === "device_offline"
			? t("tasks.watchUnavailable")
			: !data?.pollAt || data.pollFailed == null || data.pollCount == null
				? t("connectors.customDetails.pending")
				: data.pollCount === 0
					? t("connectors.customDetails.quiet")
					: t("connectors.customDetails.updates", { count: data.pollCount });
	const checkedAt =
		watch?.lastCheckOutcome === "error" || watch?.lastCheckOutcome === "device_offline"
			? watch.lastCheckedAt
			: data?.pollAt;
	return (
		<ConnectorPanel
			onClose={onClose}
			details={
				<div className="flex items-center justify-between gap-[var(--spacing-2)]">
					<span className="min-w-0 break-words text-body font-medium">
						{item.deviceName} · {t(status)}
					</span>
					{onChange && (
						<Button variant="link" onClick={onChange}>
							{t("connectors.directory.change")}
						</Button>
					)}
				</div>
			}
			preview={{
				title: item.name,
				artwork: item.connectorId,
				brand: manifest?.brand ?? item.brand,
				description: manifest?.description || t("connectors.sheet.custom"),
				content: (
					<>
						{safari && onTry && manifest?.tools.some((tool) => tool.name === "page" && tool.mode === "query") ? (
							<>
								<p>{t(`connectors.external.${safari}.prepare`)}</p>
								{status === "connectors.sheet.deviceConnected" ? (
									<Button
										variant="primary"
										onClick={() => {
											onClose();
											onTry(t(`connectors.external.${safari}.draft`));
										}}
									>
										{t("connectors.sheet.try")}
									</Button>
								) : (
									<p>{t("connectors.external.reconnectMac")}</p>
								)}
							</>
						) : null}
						{!data || !manifest ? (
							<div role="status" className="text-caption text-[var(--color-text-secondary)]">
								{query.isFetching ? t("app.loading") : t("connectors.customDetails.loading")}
								{!query.isFetching && (
									<Button variant="link" onClick={() => void query.refetch()}>
										{t("app.retry")}
									</Button>
								)}
							</div>
						) : (
							<>
								{bound && (
									<ListGroup title={t("connectors.customDetails.collectionAndChecks")}>
										<ListRow
											title={
												seconds === 60
													? t("connectors.customDetails.importMinute")
													: t("connectors.customDetails.importEvery", { interval })
											}
											wrapTitle
											subtitle={<span className="whitespace-normal wrap-anywhere">{policy}</span>}
										/>
										{[...checks.values()].map((check) => {
											const summary = checkSummary(check, t);
											return (
												<ListRow
													key={check.plan.id}
													title={<span className="block text-balance">{summary.title}</span>}
													wrapTitle
													chevron
													onClick={() => {
														onClose();
														void navigate("/tasks", {
															state: { sourceWatch: { kind: "schedule", id: check.plan.id } },
														});
													}}
													subtitle={
														<span className="whitespace-normal wrap-anywhere">
															{summary.result && <span className="block">{summary.result}</span>}
															{summary.link}
														</span>
													}
												/>
											);
										})}
										<ListRow
											title={t("connectors.customDetails.coverage")}
											subtitle={
												<span className="whitespace-normal wrap-anywhere">
													{failed && <span className="block">{pollResult}</span>}
													{sourceStatus}
												</span>
											}
										/>
									</ListGroup>
								)}
								<CheckDetails collapsed={bound}>
									<ListGroup
										title={
											poll
												? seconds === 60
													? t("connectors.customDetails.minute")
													: t("connectors.customDetails.every", { interval })
												: t(manualConnectorMode(manifest))
										}
									>
										{poll?.reason && (
											<ListRow
												title={poll.reason}
												wrapTitle
												subtitle={<span className="whitespace-normal break-words">{policy}</span>}
											/>
										)}
										{manifest.tools.some((tool) => tool.mode === "query") && (
											<ListRow
												title={t("connectors.customDetails.read")}
												subtitle={
													data.readAt && data.readOk != null
														? [
																date(data.readAt),
																t(
																	data.readOk ? "connectors.customDetails.success" : "connectors.customDetails.failure",
																),
															].join(" · ")
														: t("connectors.customDetails.unverified")
												}
											/>
										)}
										{poll && (
											<ListRow
												title={t("connectors.customDetails.poll")}
												subtitle={[checkedAt && date(checkedAt), pollResult].filter(Boolean).join(" · ")}
											/>
										)}
										{poll && showCoverage && !bound && (
											<ListRow
												title={t("connectors.customDetails.coverage")}
												subtitle={<span className="whitespace-normal break-words">{sourceStatus}</span>}
											/>
										)}
										{data.lastEventAt && (
											<ListRow title={t("connectors.customDetails.lastEvent")} subtitle={date(data.lastEventAt)} />
										)}
										{history && (
											<ListRow
												title={t("tasks.intakeHistory")}
												chevron
												onClick={() => {
													onClose();
													void navigate(`/tasks/${encodeURIComponent(history)}`);
												}}
											/>
										)}
										{poll && watches.isError && (
											<ListRow
												title={t("tasks.intakeHistory")}
												trailing={t("app.retry")}
												onClick={() => void watches.refetch()}
											/>
										)}
									</ListGroup>
									{manifest.tools.length > 0 && (
										<ListGroup title={t("connectors.customDetails.tools")}>
											{manifest.tools.map((tool) => (
												<ListRow
													key={tool.name}
													title={tool.description || tool.name}
													wrapTitle
													subtitle={[
														t(
															tool.name === poll?.tool
																? "connectors.customDetails.pollTool"
																: tool.mode === "query"
																	? "connectors.customDetails.query"
																	: "connectors.customDetails.act",
														),
														tool.description && tool.name,
													]
														.filter(Boolean)
														.join(" · ")}
												/>
											))}
										</ListGroup>
									)}
									<ListGroup title={t("connectors.customDetails.events")}>
										{!events.length && <ListRow title={t("connectors.customDetails.noEvents")} />}
										{events.map(([type, event]) => (
											<ListRow
												key={type}
												title={event.reason || type}
												wrapTitle
												subtitle={
													<span className="whitespace-normal break-words">
														{[
															event.reason && type,
															t(
																event.level === 0
																	? "connectors.customDetails.level0"
																	: "connectors.customDetails.level1",
															),
															t(`connectors.customDetails.${event.timeline}`),
															t(`connectors.customDetails.${event.visibility}`),
															t("connectors.customDetails.weight", { value: event.weight }),
														]
															.filter(Boolean)
															.join(" · ")}
													</span>
												}
											/>
										))}
									</ListGroup>
									{poll && !poll.reason && <p className="text-caption text-[var(--color-text-secondary)]">{policy}</p>}
								</CheckDetails>
							</>
						)}
						<CustomConnectorDisconnect key={`${item.id}:${item.revision}`} item={item} onClose={onClose} />
					</>
				),
			}}
		/>
	);
}

function CheckDetails({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
	const { t } = useTranslation();
	if (!collapsed) return children;
	return (
		<details>
			<summary className="cursor-pointer py-[var(--spacing-3)] text-caption text-[var(--color-text-secondary)]">
				{t("connectors.customDetails.checkDetails")}
			</summary>
			{children}
		</details>
	);
}

import { useQuery } from "@tanstack/react-query";
import type { ConnectorInstance } from "@yonder/protocol";
import { Button, ListGroup, ListRow } from "@yonder/ui-components";
import { useApi } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";
import { ConnectorPanel } from "./connector-panel.tsx";

export function CustomConnectorPanel({
	item,
	onClose,
	onChange,
}: {
	item: ConnectorInstance;
	onClose: () => void;
	onChange?: (() => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const api = useApi();
	const query = useQuery({
		queryKey: ["custom-connector-details", item.id, item.revision],
		queryFn: () => api.customConnectorDetails(item.id),
		retry: false,
		gcTime: 0,
	});
	const data = query.isSuccess && !query.isPlaceholderData && !query.isPaused ? query.data : undefined;
	const manifest = data?.manifest;
	const poll = manifest?.poll;
	const locale = i18n.language;
	const date = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
	const seconds = poll?.everySeconds ?? 0;
	const unit = seconds % 3600 === 0 ? "hour" : seconds % 60 === 0 ? "minute" : "second";
	const interval = new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(
		seconds / { hour: 3600, minute: 60, second: 1 }[unit],
	);
	const events = Object.entries(manifest?.events ?? {});
	return (
		<ConnectorPanel
			onClose={onClose}
			details={
				<div className="flex items-center justify-between gap-[var(--spacing-2)]">
					<span className="min-w-0 break-words text-body font-medium">
						{item.deviceName} · {t(item.status === "online" ? "tasks.watchOnline" : "tasks.watchOffline")}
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
				content:
					!data || !manifest ? (
						<p role="status" className="text-caption text-[var(--color-text-secondary)]">
							{query.isFetching ? t("app.loading") : t("connectors.customDetails.loading")}
						</p>
					) : (
						<>
							<ListGroup
								title={poll ? t("connectors.customDetails.every", { interval }) : t("connectors.customDetails.manual")}
							>
								<ListRow
									title={t("connectors.customDetails.read")}
									subtitle={
										data.readAt && data.readOk != null
											? [
													date(data.readAt),
													t(data.readOk ? "connectors.customDetails.success" : "connectors.customDetails.failure"),
												].join(" · ")
											: t("connectors.customDetails.unverified")
									}
								/>
								{poll && (
									<ListRow
										title={t("connectors.customDetails.poll")}
										subtitle={
											data.pollAt && data.pollFailed != null
												? [
														date(data.pollAt),
														data.pollFailed
															? t("tasks.watchFailed")
															: data.pollCount === 0
																? t("tasks.watchQuiet")
																: data.pollCount != null
																	? t("connectors.customDetails.updates", { count: data.pollCount })
																	: t("connectors.customDetails.pending"),
													].join(" · ")
												: t("connectors.customDetails.pending")
										}
									/>
								)}
								{data.lastEventAt && (
									<ListRow title={t("connectors.customDetails.lastEvent")} subtitle={date(data.lastEventAt)} />
								)}
							</ListGroup>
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
													t(event.level === 0 ? "connectors.customDetails.level0" : "connectors.customDetails.level1"),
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
							{poll && (
								<p className="text-caption text-[var(--color-text-secondary)]">
									{t(manifest.allowWake ? "connectors.customDetails.wake" : "connectors.customDetails.passive")}
								</p>
							)}
						</>
					),
			}}
		/>
	);
}

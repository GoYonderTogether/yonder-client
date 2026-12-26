import { InteractionCard, MessageBubble, MessageRun } from "@yonder/chat-presentation";
import type { ConnectorWatchItem, ItemDetail } from "@yonder/protocol";
import { useConnectors } from "@yonder/ui-data";
import { ChevronRight, CircleCheck, CircleX, History, Pause, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { ConnectorArtwork } from "../features/me/connectors/connector-artwork.tsx";
import { connectorKey, selectedPhotosOnly } from "../features/me/connectors/connector-groups.ts";
import { DeviceText } from "../features/shared/device-reference.tsx";
import { isIphoneAttachmentHost } from "../lib/ios-chat-attachments.ts";
import { ItemPhotoPreview } from "./item-photo-preview.tsx";
import { watchCheck } from "./watch-subtitle.ts";

function pauseMessage(reason: string) {
	switch (reason) {
		case "device_unavailable":
		case "connector_disconnected":
		case "connector_not_found":
			return "tasks.intakeDisconnected";
		case "connector_permission_denied":
			return "tasks.intakePermission";
		case "connector_timeout":
			return "tasks.intakeTimeout";
		case "upstream_unavailable":
			return "tasks.intakeUnavailable";
		default:
			return "tasks.intakeUnknownPause";
	}
}

type IntakeProps = { item: ItemDetail; watch: ConnectorWatchItem | undefined };

export function IntakeSubtitle({ item, watch }: IntakeProps) {
	const { t } = useTranslation();
	if (!watch)
		return (
			<span className="truncate text-caption font-normal text-[var(--color-text-secondary)]">
				{t("tasks.intakeSourceUnavailable")}
			</span>
		);
	const intake = item.connectorIntake;
	const window =
		watch?.deviceId && intake?.deviceId === watch.deviceId && intake.connectorId === watch.connectorId
			? intake.window
			: undefined;
	const range =
		window && [window.pastDays, window.futureDays].every((days) => Number.isSafeInteger(days) && days >= 0)
			? [
					window.pastDays ? t("chat.connectorIntake.past", { count: window.pastDays }) : null,
					window.futureDays ? t("chat.connectorIntake.ahead", { count: window.futureDays }) : null,
				]
					.filter(Boolean)
					.join(t("members.events.separator")) || t("tasks.intakeZeroDays")
			: null;

	return (
		<div
			data-intake-subtitle
			className="flex min-w-0 items-center gap-[var(--spacing-1)] text-caption font-normal text-[var(--color-text-secondary)]"
		>
			<span className="max-w-[55%] truncate">
				{watch.deviceName ? (
					<DeviceText name={watch.deviceName} deviceId={watch.deviceId} text={watch.deviceName} />
				) : (
					watch.name
				)}
			</span>
			<span aria-hidden>·</span>
			<span className="truncate" title={range ? t("tasks.intakeInitialRange", { range }) : undefined}>
				{range || t("tasks.intakeRangeUnknown")}
			</span>
		</div>
	);
}

export function ItemIntake({
	item,
	watch,
	hasResult,
	waiting,
}: IntakeProps & { hasResult: boolean; waiting: boolean }) {
	const { t, i18n } = useTranslation();
	const location = useLocation();
	const connections = useConnectors({ apple: true, android: true, enabled: Boolean(watch?.deviceId) });
	const grant =
		watch?.deviceId &&
		connections.isSuccess &&
		!connections.isPlaceholderData &&
		!connections.isPaused &&
		!connections.data.snapshotUnavailable
			? connections.data.items.find(
					(entry) => entry.connectorId === watch.connectorId && entry.deviceId === watch.deviceId,
				)
			: undefined;
	// The server snapshot can outlive local PhotoKit access. Only the preview verifies it.
	const localPhotos =
		watch?.connectorId === "apple-photos" && grant?.currentDevice !== false && isIphoneAttachmentHost();
	const access =
		!localPhotos && grant?.status === "online" && watch?.online && item.pause?.reason !== "connector_permission_denied"
			? grant.accessMode
			: null;
	const time = (at?: string | null) =>
		at && Number.isFinite(Date.parse(at))
			? new Date(at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })
			: null;
	const started = time(item.startedAt);
	const ended = time(item.endedAt);
	const check = time(watch?.lastCheckedAt);
	const retry = time(item.pause?.retryAt);

	const progress = item.progress;
	const photos = watch?.connectorId === "apple-photos";
	const source = watch && connectorKey(watch.connectorId);
	const name = source ? t(`connectors.${source}.name`) : watch?.name || t("tasks.watchConnectors");
	const count =
		progress &&
		(photos && progress.unit === "rows"
			? t("tasks.intakePhotoRows", { count: progress.done })
			: t(`tasks.intakeProgress.${progress.unit}`, { count: progress.done }));
	const total = progress?.total != null ? t("tasks.intakeTotal", { count: progress.total }) : null;
	const percent = progress?.percent != null ? `${progress.percent}%` : null;
	const paused = item.state === "paused";
	const finished = item.state === "completed";
	const failed = item.state === "failed" || item.state === "cancelled";
	const status = t(`tasks.intakeState.${item.state}`);
	const offline = watch && !watch.online ? t("tasks.watchOffline") : null;
	const reasonKey = paused && item.pause ? pauseMessage(item.pause.reason) : null;
	const reason =
		reasonKey === "tasks.intakeDisconnected" && watch?.deviceName ? (
			<DeviceText
				name={watch.deviceName}
				deviceId={watch.deviceId}
				text={t("tasks.intakeUnreachable", { device: watch.deviceName })}
			/>
		) : (
			reasonKey && t(reasonKey)
		);
	const permission =
		access === "limited" && grant
			? t(selectedPhotosOnly(grant) ? "connectors.selectedPhotosOnly" : "connectors.sheet.limited")
			: access === "full"
				? t("tasks.intakeFullAccess")
				: null;
	const lastCheck =
		watch && check ? [t("tasks.intakeChecked", { at: check }), watchCheck(watch, t)].filter(Boolean).join(" · ") : null;
	const progressText = progress ? [count, total, percent].filter(Boolean).join(" · ") : t("tasks.intakeNoProgress");
	return (
		<section
			aria-label={t("tasks.watchConnectors")}
			className="flex min-w-0 flex-col gap-[var(--spacing-4)] [overflow-wrap:anywhere]"
		>
			<MessageRun as="div" self>
				<InteractionCard
					as="div"
					className="interaction-card-preview self-end"
					title={name}
					glyph={watch ? <ConnectorArtwork id={watch.connectorId} size={32} /> : null}
					detail={
						<span className="flex flex-wrap gap-x-[var(--spacing-2)] tabular-nums">
							<span>{progressText}</span>
							{offline || permission ? <span>{offline || permission}</span> : null}
						</span>
					}
					markerAside
				>
					<div className="relative empty:hidden">
						<ItemPhotoPreview item={item} watch={watch} />
					</div>
					{grant || started || ended || lastCheck || retry ? (
						<div className="border-t border-[var(--color-border-subtle)] pt-[var(--spacing-2)] text-caption text-[var(--color-text-secondary)]">
							{grant ? (
								<Link
									className="float-right ml-[var(--spacing-3)] inline-flex min-h-[var(--control-sm)] items-center gap-[var(--spacing-1)] hover:underline"
									to="/me/connectors"
									state={{
										tabLocation: location.pathname + location.search + location.hash,
										fromTaskSources: true,
										connectorId: grant.connectorId,
										connectorDeviceId: grant.deviceId,
									}}
								>
									<Settings2 size={15} aria-hidden />
									{t("tasks.manageSources")}
								</Link>
							) : null}
							{started || ended || lastCheck || (retry && paused) ? (
								<details className="group">
									<summary className="flex min-h-[var(--control-sm)] cursor-pointer list-none items-center gap-[var(--spacing-1)] [&::-webkit-details-marker]:hidden">
										<History size={15} aria-hidden />
										{t("tasks.intakeHistory")}
										<ChevronRight size={14} className="group-open:rotate-90" aria-hidden />
									</summary>
									<div className="clear-both flex flex-col gap-[var(--spacing-1)] pt-[var(--spacing-2)] tabular-nums">
										{started ? <p>{t("tasks.itemStartedAt", { at: started })}</p> : null}
										{lastCheck ? <p>{lastCheck}</p> : null}
										{retry && paused ? <p>{t("tasks.intakeRetry", { at: retry })}</p> : null}
										{ended && (finished || failed) ? <p>{t("tasks.itemEndedAt", { at: ended })}</p> : null}
									</div>
								</details>
							) : null}
						</div>
					) : null}
				</InteractionCard>
			</MessageRun>
			{!waiting && !hasResult ? (
				<MessageRun as="div" self={false}>
					<div className="flex min-w-0">
						<MessageBubble as="div" self={false}>
							<h2 className="flex items-center gap-[var(--spacing-2)] font-medium">
								{paused ? (
									<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-warning-subtle)] text-[var(--color-warning)]">
										<Pause size={12} fill="currentColor" aria-hidden />
									</span>
								) : finished ? (
									<CircleCheck className="shrink-0 text-[var(--color-success)]" size={18} aria-hidden />
								) : failed ? (
									<CircleX className="shrink-0" size={18} aria-hidden />
								) : null}
								{status}
							</h2>
							{reason ? <p className="mt-[var(--spacing-1)]">{reason}</p> : null}
						</MessageBubble>
					</div>
				</MessageRun>
			) : null}
		</section>
	);
}

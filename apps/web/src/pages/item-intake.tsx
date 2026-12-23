import type { ConnectorWatchItem, ItemDetail } from "@yonder/protocol";
import { useConnectors } from "@yonder/ui-data";
import { ChevronRight, CircleCheck, CircleX, History, Images, Pause, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { selectedPhotosOnly } from "../features/me/connectors/connector-groups.ts";
import { isIphoneAttachmentHost } from "../lib/ios-chat-attachments.ts";
import { ItemPhotoPreview } from "./item-photo-preview.tsx";
import { taskStatement } from "./task-brief.ts";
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
			<span className="max-w-[55%] truncate">{watch.deviceName || watch.name}</span>
			<span aria-hidden>·</span>
			<span className="truncate" title={range ? t("tasks.intakeInitialRange", { range }) : undefined}>
				{range || t("tasks.intakeRangeUnknown")}
			</span>
		</div>
	);
}

export function ItemIntake({ item, watch }: IntakeProps) {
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
	const activity = taskStatement(item.activity?.currentLabel, item.title);
	const progress = item.progress;
	const photos = watch?.connectorId === "apple-photos";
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
	const status = item.state === "running" && activity ? activity : t(`tasks.intakeState.${item.state}`);
	const offline = watch && !watch.online ? t("tasks.watchOffline") : null;
	const reasonKey = paused && item.pause ? pauseMessage(item.pause.reason) : null;
	const reason =
		reasonKey === "tasks.intakeDisconnected" && watch?.deviceName
			? t("tasks.intakeUnreachable", { device: watch.deviceName })
			: reasonKey && t(reasonKey);
	const permission =
		access === "limited" && grant
			? t(selectedPhotosOnly(grant) ? "connectors.selectedPhotosOnly" : "connectors.sheet.limited")
			: access === "full"
				? t("tasks.intakeFullAccess")
				: null;
	const lastCheck =
		watch && check ? [t("tasks.intakeChecked", { at: check }), watchCheck(watch, t)].filter(Boolean).join(" · ") : null;
	return (
		<section aria-label={t("tasks.watchConnectors")} className="min-w-0 pt-[var(--spacing-3)] [overflow-wrap:anywhere]">
			<div className="flex flex-col gap-[var(--spacing-2)] pb-[var(--spacing-5)]">
				<h2 className="flex items-center gap-[var(--spacing-2)] text-[length:var(--text-h2)] font-semibold">
					{paused ? (
						<span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-warning-subtle)] text-[var(--color-warning)]">
							<Pause size={14} fill="currentColor" aria-hidden />
						</span>
					) : finished ? (
						<CircleCheck className="shrink-0 text-[var(--color-success)]" size={21} aria-hidden />
					) : failed ? (
						<CircleX className="shrink-0" size={21} aria-hidden />
					) : null}
					{status}
				</h2>
				{reason ? <p className="text-[var(--color-text-secondary)]">{reason}</p> : null}
				{offline || permission ? (
					<p className="text-caption text-[var(--color-text-secondary)]">{offline || permission}</p>
				) : null}
			</div>
			<div className="divide-y divide-[var(--color-border-default)] border-y border-[var(--color-border-default)]">
				<div className="relative flex items-start gap-[var(--spacing-3)] py-[var(--spacing-4)]">
					{photos ? (
						<Images aria-hidden className="mt-[2px] shrink-0 text-[var(--color-text-secondary)]" size={20} />
					) : null}
					<div className="min-w-0 flex-1">
						<p className="font-medium tabular-nums">
							{progress ? [count, total, percent].filter(Boolean).join(" · ") : t("tasks.intakeNoProgress")}
						</p>
						<ItemPhotoPreview item={item} watch={watch} />
					</div>
				</div>
				{grant ? (
					<Link
						className="flex items-center gap-[var(--spacing-3)] py-[var(--spacing-3)] text-[var(--color-accent-text)] hover:underline"
						to="/me/connectors"
						state={{
							tabLocation: location.pathname + location.search + location.hash,
							fromTaskSources: true,
							connectorId: grant.connectorId,
							connectorDeviceId: grant.deviceId,
						}}
					>
						<Settings2 size={20} aria-hidden />
						{t("tasks.manageSources")}
						<ChevronRight size={16} className="ml-auto" aria-hidden />
					</Link>
				) : null}
				{started || ended || lastCheck || (retry && paused) ? (
					<details className="group text-[var(--color-text-secondary)]">
						<summary className="flex cursor-pointer list-none items-center gap-[var(--spacing-3)] py-[var(--spacing-3)] [&::-webkit-details-marker]:hidden">
							<History size={20} aria-hidden />
							{t("tasks.intakeHistory")}
							<ChevronRight size={16} className="ml-auto group-open:rotate-90" aria-hidden />
						</summary>
						<div className="flex flex-col gap-[var(--spacing-1)] pb-[var(--spacing-3)] text-caption tabular-nums">
							{started ? <p>{t("tasks.itemStartedAt", { at: started })}</p> : null}
							{lastCheck ? <p>{lastCheck}</p> : null}
							{retry && paused ? <p>{t("tasks.intakeRetry", { at: retry })}</p> : null}
							{ended && (finished || failed) ? <p>{t("tasks.itemEndedAt", { at: ended })}</p> : null}
						</div>
					</details>
				) : null}
			</div>
		</section>
	);
}

import type { MeetingLiveCurrent, MeetingLiveSource } from "@yonder/protocol";
import { Avatar, Banner, Segmented } from "@yonder/ui-components";
import { Mic, Square, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { recordingDuration } from "./index.ts";
import type { LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";
import { MeetingLiveDocument } from "./meeting-live-document.tsx";
import { useMeetingLocalMedia } from "./meeting-local-media.tsx";
import { MeetingPhotoGallery } from "./meeting-photo-gallery.tsx";
import type { InputStatus } from "./meeting-recorder-capsule.tsx";
import { MeetingDevices } from "./meeting-sources.tsx";
import { MeetingTimeline } from "./meeting-timeline.tsx";
import { MeetingTranscriptScroll } from "./meeting-transcript-scroll.tsx";
import { MeetingWaveform } from "./meeting-waveform.tsx";
import type { RecordingBot } from "./recording-bot.ts";

function recordingNotice(reason: string) {
	switch (reason) {
		case "sync":
			return "meetingRecorder.syncRetry";
		case "background_quota_exhausted":
		case "main_quota_exhausted":
			return "meetingRecorder.previewQuota";
		case "speech_rate_limited":
		case "rate_limited":
			return "meetingRecorder.previewRate";
		case "speech_preview_read":
			return "meetingRecorder.previewRead";
		case "speech_preview_gap":
			return "meetingRecorder.previewGap";
		case "speech_stream_unavailable":
			return "meetingRecorder.previewReconnect";
		case "speech_timeout":
			return "meetingRecorder.previewTimeout";
		case "speech_not_configured":
			return "meetingRecorder.previewNotConfigured";
		default:
			return "meetingRecorder.liveUnavailable";
	}
}

export function MeetingRecordingPanel({
	bot,
	title,
	durationMs,
	paused,
	busy = false,
	audioLevel,
	input,
	sources,
	currentSourceId,
	transcript,
	photos,
	items,
	offline,
	previewError,
	liveSummary,
	liveSummaryState,
	onRemoveMedia,
	photoArchiveError,
	deviceLeftName,
	onEndRequest,
	onLocalMediaFinish,
	onPhoto,
	onClip,
	onRecordHere,
	onStopRecordHere,
	observerLabel,
	backupRecording,
	backupPending = false,
	onCamera,
	onSendToBot,
	onMessageOpen,
	cameraAvailable = true,
	ticking = false,
	micPicker,
}: {
	bot?: RecordingBot | undefined;
	title: string;
	durationMs: number;
	paused: boolean;
	busy?: boolean;
	audioLevel?: number | undefined;
	input?: InputStatus | undefined;
	sources: readonly MeetingLiveSource[];
	currentSourceId?: string | null | undefined;
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	offline: boolean;
	previewError?: string | undefined;
	liveSummary?: MeetingLiveCurrent["liveSummary"];
	liveSummaryState?: MeetingLiveCurrent["liveSummaryState"];
	onRemoveMedia?: ((kind: "photo" | "clip", id: string) => Promise<void>) | undefined;
	photoArchiveError?: boolean | undefined;
	deviceLeftName?: string | undefined;
	/** Ending a recording asks first (DESIGN 3.4), so the panel only raises the request. */
	onEndRequest: () => void;
	/** The confirmed end saves local screen clips before the recording is sealed. */
	onLocalMediaFinish?: ((finish: (() => Promise<void>) | null) => void) | undefined;
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	/** A recording's explicit local screen clip. */
	onClip?:
		| ((clip: Blob, info: { startedAtMs: number; durationMs: number; contentType: string }) => Promise<void>)
		| undefined;
	onRecordHere?: (() => Promise<void>) | undefined;
	onStopRecordHere?: (() => Promise<void> | void) | undefined;
	observerLabel?: string | undefined;
	backupRecording?: boolean | undefined;
	backupPending?: boolean | undefined;
	/** Prepares the camera source on the device's explicit camera action. */
	onCamera?: (() => void | Promise<void>) | undefined;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	cameraAvailable?: boolean;
	/** A joined device is not the recorder, so its clock comes from the server start, not the local one. */
	ticking?: boolean;
	/** The recording device's input picker (main's microphone switcher); absent on a joined device. */
	micPicker?: ReactNode;
}) {
	const { t } = useTranslation();
	const [photoPreview, setPhotoPreview] = useState<string>();
	const photoPreviewButton = useRef<HTMLButtonElement>(null);
	const [photoNotice, setPhotoNotice] = useState(false);
	const [recordHereBusy, setRecordHereBusy] = useState(false);
	const [recordHereError, setRecordHereError] = useState(false);
	const [view, setView] = useState<"speech" | "summary">("speech");
	const [, tick] = useState(0);
	useEffect(() => {
		if (!ticking) return;
		const timer = setInterval(() => tick((value) => value + 1), 1000);
		return () => clearInterval(timer);
	}, [ticking]);
	const current = sources.find((source) => source.id === currentSourceId && source.leftAt == null);
	const localAudioRole =
		backupRecording || (backupRecording === undefined && current?.role === "backup_audio")
			? "backup_audio"
			: current?.role === "separate_audio"
				? "separate_audio"
				: micPicker || current?.role === "primary_audio"
					? "primary_audio"
					: undefined;
	const backupAction = backupRecording ? onStopRecordHere : onRecordHere;
	const deviceCount = Math.max(
		sources.filter((source) => source.leftAt == null).length,
		Number(Boolean(localAudioRole)),
	);
	const { stage, cameraControl, screenControl, finish } = useMeetingLocalMedia({
		elapsedMs: durationMs,
		caption: transcript
			.slice(-2)
			.map(({ text }) => text)
			.join(" "),
		photos,
		cameraAvailable,
		onCamera,
		onClip,
		onPhoto: async (image, elapsedMs) => {
			await onPhoto(image, elapsedMs);
			setPhotoNotice(true);
		},
	});
	useEffect(() => {
		onLocalMediaFinish?.(finish);
		return () => onLocalMediaFinish?.(null);
	}, [finish, onLocalMediaFinish]);

	async function changeBackup() {
		if (!backupAction) return;
		setRecordHereError(false);
		setRecordHereBusy(true);
		try {
			await backupAction();
		} catch {
			setRecordHereError(true);
		} finally {
			setRecordHereBusy(false);
		}
	}

	return (
		<section className="meeting-recording-body" role="dialog" aria-label={title} data-recording-panel>
			<header className="meeting-recording-header">
				<Segmented
					className="meeting-recording-tabs min-w-0 justify-self-start"
					aria-label={t("meetingRecorder.panelTitle")}
					options={[
						{ value: "speech", label: t("meetingRecorder.liveTitle") },
						{ value: "summary", label: t("meetingRecorder.liveSummary") },
					]}
					value={view}
					onChange={(next) => setView(next === "summary" ? "summary" : "speech")}
				/>
				{observerLabel ? (
					<span
						className="meeting-capsule-caption"
						style={{ maxWidth: "min(38vw, 14rem)", fontSize: "var(--text-caption)" }}
						title={observerLabel}
					>
						{observerLabel}
					</span>
				) : (
					<div className="meeting-recording-status" data-paused={paused || undefined}>
						<span className="sr-only">{t(paused ? "meetingRecorder.paused" : "meetingRecorder.recording")}</span>
						{audioLevel !== undefined ? <MeetingWaveform elapsedMs={durationMs} level={audioLevel} /> : null}
						<output aria-live="off" aria-label={t("meetingRecorder.elapsed")} className="meeting-recording-clock">
							{recordingDuration(durationMs)}
						</output>
						{bot && (
							<span className="meeting-recording-bot" role="img" aria-label={bot.name} title={bot.name}>
								<Avatar
									name={bot.name}
									kind="bot"
									src={bot.portrait}
									color={bot.color}
									size={24}
									className="rounded-full!"
								/>
							</span>
						)}
					</div>
				)}
			</header>
			<div className="meeting-recording-center">
				{stage}
				{input && (
					<p className="meeting-input-notice" role="status" data-input={input}>
						{input === "inputFallback" ? (
							<Mic size={16} aria-hidden="true" />
						) : (
							<TriangleAlert size={16} aria-hidden="true" />
						)}
						{t(`meetingRecorder.${input}`)}
					</p>
				)}

				{deviceLeftName ? (
					<div className="meeting-recording-banner">
						<Banner tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />} role="status">
							{t("meetingRecorder.otherDeviceLeft", { device: deviceLeftName })}
						</Banner>
					</div>
				) : null}
				{offline ? (
					<p className="meeting-recording-notice" role="status">
						{t("meetingRecorder.offlineLive")}
					</p>
				) : null}
				{!offline && previewError ? (
					<p className="meeting-recording-notice" role="status">
						{t(recordingNotice(previewError))}
					</p>
				) : null}
				{photoArchiveError ? (
					<p className="meeting-recording-notice" role="status">
						{t("meetingRecorder.photoArchiveFailed")}
					</p>
				) : null}
				{recordHereError ? (
					<p className="meeting-recording-notice" role="alert">
						{t("meetingRecorder.backupRecordingFailed")}
					</p>
				) : null}
				{photoNotice ? (
					<span className="sr-only" role="status">
						{t("meetingRecorder.photoSaved")}
					</span>
				) : null}
				<div className="meeting-recording-content" data-summary={view === "summary" || undefined}>
					<MeetingTranscriptScroll transcript={transcript} photos={photos}>
						<div className="meeting-transcript-log" role="log" aria-live="off">
							<MeetingTimeline
								transcript={transcript}
								photos={photos}
								items={items}
								onPhotoOpen={(photoId, button) => {
									photoPreviewButton.current = button;
									setPhotoPreview(photoId);
								}}
								onSendToBot={onSendToBot}
								onRemoveMedia={onRemoveMedia}
								onMessageOpen={onMessageOpen}
							/>
						</div>
					</MeetingTranscriptScroll>
					<section className="meeting-live-summary" aria-label={t("meetingRecorder.liveSummary")}>
						<p role="status" className="meeting-summary-empty">
							{t(
								`meetingRecorder.liveDraftStatus.${offline ? "offline" : (liveSummaryState ?? (liveSummary ? "ready" : "waiting"))}`,
							)}
							{liveSummary ? (
								<small>{t("meetingRecorder.summaryThrough", { time: recordingDuration(liveSummary.throughMs) })}</small>
							) : null}
						</p>
						{liveSummary ? <MeetingLiveDocument summary={liveSummary} /> : null}
					</section>
				</div>
			</div>
			<footer className="meeting-recording-footer">
				<div className="meeting-recording-actions">
					{micPicker ??
						(backupAction ? (
							<button
								type="button"
								className="meeting-recording-button meeting-recording-tool"
								aria-label={t(backupRecording ? "meetingRecorder.backupStop" : "meetingRecorder.alsoRecordHere")}
								aria-pressed={backupRecording ?? false}
								aria-busy={recordHereBusy || backupPending || undefined}
								disabled={recordHereBusy || backupPending}
								onClick={() => void changeBackup()}
							>
								<Mic size={18} aria-hidden="true" />
							</button>
						) : null)}
					{cameraControl}
					{screenControl}
					{deviceCount > 1 ? <MeetingDevices sources={sources} localAudioRole={localAudioRole} /> : null}
					<button
						type="button"
						className="meeting-recording-button meeting-recording-tool meeting-recording-end"
						aria-label={t("meetingRecorder.stop")}
						disabled={busy}
						onClick={onEndRequest}
					>
						<Square size={12} fill="currentColor" aria-hidden="true" />
						{t("meetingRecorder.endShort")}
					</button>
				</div>
			</footer>
			{photoPreview ? (
				<MeetingPhotoGallery
					photos={photos}
					initialPhotoId={photoPreview}
					origin={photoPreviewButton.current}
					onClose={() => {
						setPhotoPreview(undefined);
						requestAnimationFrame(() => photoPreviewButton.current?.focus({ preventScroll: true }));
					}}
				/>
			) : null}
		</section>
	);
}

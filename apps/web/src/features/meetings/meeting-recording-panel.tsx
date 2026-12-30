import type { MeetingLiveCurrent, MeetingLiveSource } from "@yonder/protocol";
import { Banner, Segmented } from "@yonder/ui-components";
import { Captions, Mic, Square, TriangleAlert, Volume2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { useChatQuotaNavigation } from "../me/index.ts";
import { recordingDuration } from "./index.ts";
import { type LiveTimelineItem, liveRecordingRows, type liveTranscriptEntries } from "./live-transcript.ts";
import { MeetingLiveDocument } from "./meeting-live-document.tsx";
import { useMeetingLocalMedia } from "./meeting-local-media.tsx";
import { MeetingPhotoGallery } from "./meeting-photo-gallery.tsx";
import type { InputStatus } from "./meeting-recorder-capsule.tsx";
import { MeetingDevices } from "./meeting-sources.tsx";
import { MeetingMaterial, MeetingTimeline } from "./meeting-timeline.tsx";
import { MeetingTranscriptScroll } from "./meeting-transcript-scroll.tsx";
import { MeetingWaveform } from "./meeting-waveform.tsx";
import { CloudSpeakers, RecordingTools, useRecordingWriter } from "./recording-context.tsx";

function recordingNotice(reason: string) {
	switch (reason) {
		case "storage_limit":
			return "meetingRecorder.upload.storageFull";
		case "sync":
			return "meetingRecorder.syncRetry";
		case "background_quota_floor":
			return "meetingRecorder.previewReserve";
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

function RecordingQuotaAction({
	collapse,
	storage,
}: {
	storage?: boolean;
	collapse?: (() => Promise<boolean>) | undefined;
}) {
	const { t } = useTranslation();
	const open = useChatQuotaNavigation();
	return (
		<button
			type="button"
			className="ms-2 text-[var(--color-text-primary)] underline"
			onClick={async () => {
				if (!collapse || (await collapse())) open(storage ? "/me/quota/storage" : "/me/quota");
			}}
		>
			{t(storage ? "chat.manageStorage" : "me.quota.viewQuota")}
		</button>
	);
}

export function MeetingRecordingPanel({
	title,
	durationMs,
	paused,
	busy = false,
	audioLevel,
	input,
	foregroundOnly,
	sources,
	currentSourceId,
	transcript,
	photos,
	items,
	offline,
	previewError,
	onCollapse,
	contextId,
	onJoinViewer,
	cloudSpeakersAvailable,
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
	observer,
	backupRecording,
	backupPending = false,
	onCamera,
	onSendToBot,
	onMessageOpen,
	cameraAvailable = true,
	micPicker,
	systemAudio,
}: {
	title: string;
	durationMs: number;
	paused: boolean;
	busy?: boolean;
	audioLevel?: number | undefined;
	input?: InputStatus | undefined;
	foregroundOnly?: boolean | undefined;
	sources: readonly MeetingLiveSource[];
	currentSourceId?: string | null | undefined;
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	offline: boolean;
	previewError?: string | undefined;
	onCollapse?: (() => Promise<boolean>) | undefined;
	contextId?: string | undefined;
	cloudSpeakersAvailable?: boolean | undefined;
	onJoinViewer?: (() => Promise<unknown>) | undefined;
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
	observer?: ReactNode;
	backupRecording?: boolean | undefined;
	backupPending?: boolean | undefined;
	/** Prepares the camera source on the device's explicit camera action. */
	onCamera?: (() => void | Promise<void>) | undefined;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	cameraAvailable?: boolean;
	/** The recording device's input picker (main's microphone switcher); absent on a joined device. */
	micPicker?: ReactNode;
	/** Independent desktop system-audio track toggle (`source_kind: "system_audio"`). */
	systemAudio?:
		| {
				supported: boolean;
				active: boolean;
				busy: boolean;
				error: string | null;
				onToggle: () => void;
		  }
		| undefined;
}) {
	const { t } = useTranslation();
	const warning = !offline && previewError ? recordingNotice(previewError) : undefined;
	const [photoPreview, setPhotoPreview] = useState<string>();
	const photoPreviewButton = useRef<HTMLButtonElement>(null);
	const [photoNotice, setPhotoNotice] = useState(false);
	const [recordHereBusy, setRecordHereBusy] = useState(false);
	const [recordHereError, setRecordHereError] = useState(false);
	const { writer, notice } = useRecordingWriter(contextId, onJoinViewer, offline);
	const [selection, setView] = useState<string>();
	// Legacy servers and recordings without a live writer still open on their usable transcript.
	const drafting = liveSummary || (!offline && (liveSummaryState === "waiting" || liveSummaryState === "updating"));
	const view = selection ?? (drafting ? "summary" : "speech");
	const content = useRef<HTMLDivElement>(null);
	const latest = transcript.at(-1)?.text;
	function showSpeech(ms?: number) {
		setView("speech");
		requestAnimationFrame(() => {
			const scroll = content.current?.querySelector<HTMLElement>(".meeting-transcript");
			if (!scroll) return;
			const start =
				ms === undefined
					? undefined
					: transcript.find((entry) => entry.timing && entry.timing.endMs >= ms)?.timing?.startMs;
			const target = scroll.querySelector<HTMLElement>(`[data-transcript-start-ms="${start}"]`);
			if (target) target.scrollIntoView({ block: "center" });
			else scroll.scrollTop = scroll.scrollHeight;
			scroll.focus({ preventScroll: true });
		});
	}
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
	const { stage, cameraControl, visualContent, screenSupported, screenStatus, finish } = useMeetingLocalMedia({
		contextId,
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
	const savedCount = photos.length + (items?.filter((item) => item.kind === "clip").length ?? 0);
	const hasVisuals = screenSupported || savedCount > 0;
	if (view === "visual" && !hasVisuals) setView(undefined);
	const multipleDevices =
		new Set(sources.filter((source) => source.leftAt == null).map((source) => source.deviceId)).size > 1;
	const options = [
		{ value: "summary", label: t("meetingRecorder.summaryTab") },
		{ value: "speech", label: t("meetingRecorder.speechTab") },
	];
	if (hasVisuals) options.push({ value: "visual", label: t("meetingRecorder.visualTab") });

	function openPhoto(photoId: string, button: HTMLButtonElement) {
		photoPreviewButton.current = button;
		setPhotoPreview(photoId);
	}

	const material =
		view === "summary"
			? liveRecordingRows([], items ?? [], photos).flatMap((row) => {
					if (row.kind === "speech") return [];
					const entry = (
						<MeetingMaterial
							key={row.item.id}
							onMessageOpen={onMessageOpen}
							row={row}
							onPhotoOpen={openPhoto}
							onSendToBot={onSendToBot}
							onRemoveMedia={onRemoveMedia}
						/>
					);
					return [
						{
							id: row.kind === "note" ? row.item.id : `${row.kind}:${row.item.id}`,
							atMs: row.item.atMs,
							content: entry,
						},
					];
				})
			: [];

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
					options={options}
					value={view}
					onChange={setView}
				/>
				<div className="meeting-recording-header-end">
					{view !== "visual" && screenStatus && (
						<span className="meeting-visual-status" role="status">
							{screenStatus}
						</span>
					)}
					{observer ?? (
						<div className="meeting-recording-status" data-paused={paused || undefined}>
							{backupRecording ? (
								<span>{t(paused ? "meetingRecorder.paused" : "meetingRecorder.backingUp")}</span>
							) : (
								<span className="sr-only">{t(paused ? "meetingRecorder.paused" : "meetingRecorder.recording")}</span>
							)}
							{audioLevel !== undefined ? <MeetingWaveform elapsedMs={durationMs} level={audioLevel} /> : null}
							<output aria-live="off" aria-label={t("meetingRecorder.elapsed")} className="meeting-recording-clock">
								{recordingDuration(durationMs)}
							</output>
						</div>
					)}
					{(observer || multipleDevices) && (
						<MeetingDevices offline={offline} sources={sources} localAudioRole={localAudioRole} />
					)}
				</div>
			</header>
			<div className="meeting-recording-center">
				{stage}
				{foregroundOnly && (
					<p className="meeting-input-notice" role="status">
						<TriangleAlert className="shrink-0" size={16} aria-hidden="true" />
						<span className="text-balance">{t("meetingRecorder.foregroundOnly")}</span>
					</p>
				)}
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
				{warning ? (
					<p className="meeting-recording-notice" role="status">
						{t(warning)}
						{(warning === "meetingRecorder.upload.storageFull" ||
							warning === "meetingRecorder.previewQuota" ||
							warning === "meetingRecorder.previewReserve") && (
							<RecordingQuotaAction storage={warning === "meetingRecorder.upload.storageFull"} collapse={onCollapse} />
						)}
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
				{systemAudio?.error ? (
					<p className="meeting-recording-notice" role="alert">
						{t(`meetingRecorder.${systemAudio.error}`)}
					</p>
				) : null}
				{photoNotice ? (
					<span className="sr-only" role="status">
						{t("meetingRecorder.photoSaved")}
					</span>
				) : null}
				{cloudSpeakersAvailable &&
					writer &&
					transcript.some((row) => row.timing) &&
					!transcript.some((row) => row.timing?.speaker) && (
						<div hidden={view !== "speech"}>
							<CloudSpeakers key={contextId} writer={writer} />
						</div>
					)}
				<div className="meeting-recording-content" data-view={view} ref={content}>
					<MeetingTranscriptScroll content={transcript} photos={photos}>
						<div className="meeting-transcript-log" role="log" aria-live="off">
							<MeetingTimeline
								writer={writer}
								transcript={transcript}
								photos={photos}
								items={
									liveSummary
										? items?.filter((item) => item.kind !== "note" || !item.id.startsWith("suggestion:"))
										: items
								}
								onPhotoOpen={openPhoto}
								onSendToBot={onSendToBot}
								onRemoveMedia={onRemoveMedia}
								onMessageOpen={onMessageOpen}
							/>
						</div>
					</MeetingTranscriptScroll>
					<MeetingTranscriptScroll summary content={liveSummary} photos={photos}>
						<MeetingLiveDocument
							summary={liveSummary}
							items={material}
							onSeek={transcript.some((row) => row.timing) ? showSpeech : undefined}
						/>
						<p role="status" className="meeting-summary-empty">
							{!liveSummary || offline || liveSummaryState === "disabled" || liveSummaryState === "failed"
								? t(`meetingRecorder.liveDraftStatus.${offline ? "offline" : (liveSummaryState ?? "waiting")}`)
								: null}
							{liveSummary ? (
								<small>{t("meetingRecorder.summaryThrough", { time: recordingDuration(liveSummary.throughMs) })}</small>
							) : null}
						</p>
					</MeetingTranscriptScroll>
					{view === "visual" && (
						<section className="meeting-visuals" aria-label={t("meetingRecorder.visualTab")}>
							{visualContent}
							{savedCount > 0 && (
								<div className="meeting-saved-visuals">
									<h3>
										{t("meetingRecorder.savedVisuals")} <span>{savedCount}</span>
									</h3>
									<div className="meeting-visual-gallery">
										<MeetingTimeline
											transcript={[]}
											photos={photos}
											items={items?.filter((item) => item.kind === "photo" || item.kind === "clip")}
											onPhotoOpen={openPhoto}
											onRemoveMedia={onRemoveMedia}
										/>
									</div>
								</div>
							)}
						</section>
					)}
				</div>
				{view === "summary" && latest && (
					<button
						type="button"
						className="meeting-latest-caption"
						onClick={() => showSpeech()}
						title={t("meetingRecorder.liveTitle")}
					>
						<Captions size={16} aria-hidden="true" />
						<span>
							<bdi>{latest}</bdi>
						</span>
					</button>
				)}
			</div>
			<footer className="meeting-recording-footer">
				{notice && (
					<p className="recording-feedback" role={notice.error ? "alert" : "status"}>
						{notice.text}
					</p>
				)}
				<RecordingTools
					key={contextId}
					writer={writer}
					end={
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
					}
				>
					{micPicker ??
						(backupAction ? (
							<button
								type="button"
								className="meeting-recording-button meeting-recording-tool meeting-backup-action"
								aria-label={t(backupRecording ? "meetingRecorder.backupStop" : "meetingRecorder.alsoRecordHere")}
								aria-pressed={backupRecording ?? false}
								aria-busy={recordHereBusy || backupPending || undefined}
								disabled={recordHereBusy || backupPending}
								onClick={() => void changeBackup()}
							>
								<Mic size={16} aria-hidden="true" />
								<span>{t(backupRecording ? "meetingRecorder.stopBackup" : "meetingRecorder.startBackup")}</span>
							</button>
						) : null)}
					{systemAudio?.supported ? (
						<button
							type="button"
							className="meeting-recording-button meeting-recording-tool"
							aria-label={t(systemAudio.active ? "meetingRecorder.systemAudioOn" : "meetingRecorder.systemAudioOff")}
							aria-pressed={systemAudio.active}
							aria-busy={systemAudio.busy || undefined}
							disabled={systemAudio.busy}
							title={t("meetingRecorder.systemAudio")}
							onClick={systemAudio.onToggle}
						>
							<Volume2 size={18} aria-hidden="true" />
						</button>
					) : null}
					{cameraControl}
				</RecordingTools>
			</footer>
			{photoPreview ? (
				<MeetingPhotoGallery
					photos={photos}
					initialPhotoId={photoPreview}
					onRemoveMedia={onRemoveMedia}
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

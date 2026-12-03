import { recordingDuration } from "@yonder/feature-meetings";
import type { MeetingLiveSource } from "@yonder/protocol";
import { Banner } from "@yonder/ui-components";
import {
	Captions,
	CaptionsOff,
	ChevronDown,
	MessageSquare,
	Mic,
	MonitorSmartphone,
	NotebookPen,
	Square,
	TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MeetingPhoto } from "../lib/meeting-photos.ts";
import type { LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";
import { MeetingChatInput } from "./meeting-chat-input.tsx";
import { useMeetingLocalMedia } from "./meeting-local-media.tsx";
import { MeetingPhotoGallery } from "./meeting-photo-gallery.tsx";
import { MeetingDevices } from "./meeting-sources.tsx";
import { MeetingTimeline } from "./meeting-timeline.tsx";
import { MeetingTranscriptScroll } from "./meeting-transcript-scroll.tsx";
import { MeetingWaveform } from "./meeting-waveform.tsx";

/**
 * The recording panel shared by all three presentations (DESIGN 3.2): a side page on a desktop, a
 * covering side page in a mid-size window, and the full-screen page on a phone. Only the frame
 * around it changes, so the header, timeline and toolbar are built once here. A joined device can
 * explicitly start its own backup audio, while the media stage shows only this device's preview.
 */
export function MeetingRecordingPanel({
	title,
	durationMs,
	paused,
	busy = false,
	audioLevel,
	sources,
	currentSourceId,
	transcript,
	photos,
	items,
	offline,
	asrUnavailable,
	photoArchiveError,
	deviceLeftName,
	collapseLabel,
	onCollapse,
	onEndRequest,
	onLocalMediaFinish,
	previewEnabled,
	onPreviewChange,
	onPhoto,
	onClip,
	onRecordHere,
	onStopRecordHere,
	backupRecording,
	backupPending = false,
	onCamera,
	onSendToBot,
	onMessageOpen,
	onSendMessage,
	onAddRecordingNote,
	showComposer = false,
	cameraAvailable = true,
	ticking = false,
	headerExtra,
	micPicker,
}: {
	title: string;
	durationMs: number;
	paused: boolean;
	busy?: boolean;
	audioLevel?: number | undefined;
	sources: readonly MeetingLiveSource[];
	currentSourceId?: string | null | undefined;
	transcript: ReturnType<typeof liveTranscriptEntries>;
	photos: MeetingPhoto[];
	items?: readonly LiveTimelineItem[] | undefined;
	offline: boolean;
	asrUnavailable: boolean;
	photoArchiveError?: boolean | undefined;
	deviceLeftName?: string | undefined;
	collapseLabel: string;
	onCollapse: () => void;
	/** Ending a recording asks first (DESIGN 3.4), so the panel only raises the request. */
	onEndRequest: () => void;
	/** The confirmed end saves local screen clips before the recording is sealed. */
	onLocalMediaFinish?: ((finish: (() => Promise<void>) | null) => void) | undefined;
	previewEnabled?: boolean | undefined;
	onPreviewChange?: ((enabled: boolean) => void) | undefined;
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	/** A recording's explicit local screen clip. */
	onClip?:
		| ((clip: Blob, info: { startedAtMs: number; durationMs: number; contentType: string }) => Promise<void>)
		| undefined;
	onRecordHere?: (() => Promise<void>) | undefined;
	onStopRecordHere?: (() => Promise<void> | void) | undefined;
	backupRecording?: boolean | undefined;
	backupPending?: boolean | undefined;
	/** Prepares the camera source on the device's explicit camera action. */
	onCamera?: (() => void | Promise<void>) | undefined;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onSendMessage?: ((text: string) => Promise<void>) | undefined;
	onAddRecordingNote?: ((text: string, clientNoteId: string) => Promise<void>) | undefined;
	showComposer?: boolean;
	cameraAvailable?: boolean;
	/** A joined device is not the recorder, so its clock comes from the server start, not the local one. */
	ticking?: boolean;
	headerExtra?: ReactNode;
	/** The recording device's input picker (main's microphone switcher); absent on a joined device. */
	micPicker?: ReactNode;
}) {
	const { t } = useTranslation();
	const [photoPreview, setPhotoPreview] = useState<string>();
	const photoPreviewButton = useRef<HTMLButtonElement>(null);
	const [photoNotice, setPhotoNotice] = useState(false);
	const [recordHereBusy, setRecordHereBusy] = useState(false);
	const [recordHereError, setRecordHereError] = useState(false);
	const [collapsing, setCollapsing] = useState(false);
	const [notesOpen, setNotesOpen] = useState(false);
	const notesId = useId();
	const notes = useRef<HTMLFieldSetElement>(null);
	const notesButton = useRef<HTMLButtonElement>(null);
	const composerSend = showComposer ? (onAddRecordingNote ?? onSendMessage) : undefined;
	const ComposerIcon = onAddRecordingNote ? NotebookPen : MessageSquare;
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
	const { stage, cameraControl, screenControl, snapshotControl, finish } = useMeetingLocalMedia({
		elapsedMs: durationMs,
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

	function closeNotes() {
		setNotesOpen(false);
		notesButton.current?.focus();
	}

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

	async function collapse() {
		setCollapsing(true);
		try {
			await finish();
			onCollapse();
		} catch {
			// Keep the panel open with the media upload error and its retry action.
		} finally {
			setCollapsing(false);
		}
	}

	return (
		<section className="meeting-recording-body" role="dialog" aria-label={title} data-recording-panel>
			<header className="meeting-recording-header">
				<button
					type="button"
					className="meeting-recording-button meeting-recording-collapse"
					aria-label={collapseLabel}
					disabled={collapsing}
					onClick={() => void collapse()}
				>
					<ChevronDown size={18} aria-hidden="true" />
				</button>
				<div className="meeting-recording-header-title">
					<h2>{title}</h2>
					<div className="meeting-recording-status" data-paused={paused || undefined}>
						<span>{t(paused ? "meetingRecorder.paused" : "meetingRecorder.recording")}</span>
						<output aria-live="off" aria-label={t("meetingRecorder.elapsed")} className="meeting-recording-clock">
							{recordingDuration(durationMs)}
						</output>
					</div>
				</div>
				<div className="meeting-recording-header-end">
					{audioLevel !== undefined ? <MeetingWaveform elapsedMs={durationMs} level={audioLevel} /> : null}
					{deviceCount > 0 ? (
						<span className="meeting-recording-device-count">
							<MonitorSmartphone size={14} aria-hidden="true" />
							{t("meetingRecorder.devicesCount", { count: deviceCount })}
						</span>
					) : null}
					{headerExtra}
				</div>
			</header>
			<div className="meeting-recording-center">
				{stage}
				<MeetingTranscriptScroll transcript={transcript} photos={photos}>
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
					{!offline && asrUnavailable ? (
						<p className="meeting-recording-notice" role="status">
							{t("meetingRecorder.liveUnavailable")}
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
							onMessageOpen={onMessageOpen}
						/>
					</div>
				</MeetingTranscriptScroll>
			</div>
			<footer className="meeting-recording-footer">
				{composerSend ? (
					<fieldset
						id={notesId}
						ref={notes}
						hidden={!notesOpen}
						onKeyDown={(event) => {
							if (event.key !== "Escape") return;
							event.stopPropagation();
							closeNotes();
						}}
					>
						<MeetingChatInput
							key={onAddRecordingNote ? "note" : "chat"}
							onSend={composerSend}
							recordingNote={Boolean(onAddRecordingNote)}
						/>
					</fieldset>
				) : null}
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
						) : localAudioRole ? (
							<span
								className="meeting-recording-tool meeting-recording-mic-status"
								role="status"
								aria-label={t(
									localAudioRole === "backup_audio"
										? "meetingRecorder.backupRecording"
										: "meetingRecorder.localMicrophone",
								)}
							>
								<Mic size={18} aria-hidden="true" />
							</span>
						) : null)}
					{previewEnabled !== undefined && onPreviewChange ? (
						<button
							type="button"
							className="meeting-recording-button meeting-recording-tool"
							aria-label={t("meetingRecorder.liveTitle")}
							aria-pressed={previewEnabled}
							onClick={() => onPreviewChange(!previewEnabled)}
						>
							{previewEnabled ? (
								<Captions size={18} aria-hidden="true" />
							) : (
								<CaptionsOff size={18} aria-hidden="true" />
							)}
						</button>
					) : null}
					{cameraControl}
					{screenControl}
					{snapshotControl}
					{composerSend ? (
						<button
							type="button"
							ref={notesButton}
							className="meeting-recording-button meeting-recording-tool"
							aria-label={t(onAddRecordingNote ? "meetingRecorder.quickNote" : "meetingRecorder.recordingDuringChat")}
							aria-expanded={notesOpen}
							aria-controls={notesId}
							onClick={() => {
								if (notesOpen) closeNotes();
								else {
									setNotesOpen(true);
									requestAnimationFrame(() => notes.current?.querySelector("textarea")?.focus());
								}
							}}
						>
							<ComposerIcon size={18} aria-hidden="true" />
						</button>
					) : null}
					<MeetingDevices sources={sources} localAudioRole={localAudioRole} />
					<button
						type="button"
						className="meeting-recording-button meeting-recording-tool meeting-recording-end"
						aria-label={t("meetingRecorder.stop")}
						disabled={busy || collapsing}
						onClick={onEndRequest}
					>
						<Square size={16} fill="currentColor" aria-hidden="true" />
					</button>
				</div>
			</footer>
			{photoPreview ? (
				<MeetingPhotoGallery
					photos={photos}
					initialPhotoId={photoPreview}
					onClose={() => {
						setPhotoPreview(undefined);
						requestAnimationFrame(() => photoPreviewButton.current?.focus({ preventScroll: true }));
					}}
				/>
			) : null}
		</section>
	);
}

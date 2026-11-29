import { recordingDuration } from "@yonder/feature-meetings";
import type { MeetingLiveSource } from "@yonder/protocol";
import { Banner, Button } from "@yonder/ui-components";
import { Camera, Captions, CaptionsOff, ChevronDown, Mic, Square, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MEETING_PHOTO_LIMIT, type MeetingPhoto } from "../lib/meeting-photos.ts";
import type { LiveTimelineItem, liveTranscriptEntries } from "./live-transcript.ts";
import { MeetingCamera } from "./meeting-camera.tsx";
import { MeetingChatInput } from "./meeting-chat-input.tsx";
import { MeetingPhotoGallery } from "./meeting-photo-gallery.tsx";
import { MeetingSourceDots } from "./meeting-sources.tsx";
import { MeetingTimeline } from "./meeting-timeline.tsx";
import { MeetingTranscriptScroll } from "./meeting-transcript-scroll.tsx";
import { MeetingWaveform } from "./meeting-waveform.tsx";

/**
 * The recording panel shared by all three presentations (DESIGN 3.2): a side page on a desktop, a
 * covering side page in a mid-size window, and the full-screen page on a phone. Only the frame
 * around it changes, so the header, timeline and toolbar are built once here. It serves a device
 * that is recording and a device that joined to watch and chat: the toolbar shows a mic only where
 * audio is actually being captured, and offers 「也用这台录音」 otherwise.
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
	previewEnabled,
	onPreviewChange,
	onPhoto,
	onClip,
	onRecordHere,
	onCamera,
	onSendToBot,
	onMessageOpen,
	onSendMessage,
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
	previewEnabled?: boolean | undefined;
	onPreviewChange?: ((enabled: boolean) => void) | undefined;
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	/** A recorded video clip from the camera, where the recording can take one (DESIGN 4.3). */
	onClip?:
		| ((clip: Blob, info: { startedAtMs: number; durationMs: number; contentType: string }) => Promise<void>)
		| undefined;
	onRecordHere?: (() => Promise<void>) | undefined;
	/** Called when the person opens the camera: the device becomes this recording's photo source. */
	onCamera?: (() => void) | undefined;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onSendMessage?: ((text: string) => Promise<void>) | undefined;
	showComposer?: boolean;
	cameraAvailable?: boolean;
	/** A joined device is not the recorder, so its clock comes from the server start, not the local one. */
	ticking?: boolean;
	headerExtra?: ReactNode;
	/** The recording device's input picker (main's microphone switcher); absent on a joined device. */
	micPicker?: ReactNode;
}) {
	const { t } = useTranslation();
	const cameraButton = useRef<HTMLButtonElement>(null);
	const [camera, setCamera] = useState(false);
	const [photoPreview, setPhotoPreview] = useState<string>();
	const photoPreviewButton = useRef<HTMLButtonElement>(null);
	const [photoNotice, setPhotoNotice] = useState(false);
	const [recordHereBusy, setRecordHereBusy] = useState(false);
	const [, tick] = useState(0);
	useEffect(() => {
		if (!ticking) return;
		const timer = setInterval(() => tick((value) => value + 1), 1000);
		return () => clearInterval(timer);
	}, [ticking]);
	const current = sources.find((source) => source.id === currentSourceId);
	const recordsAudio = Boolean(micPicker) || current?.role === "primary_audio" || current?.role === "separate_audio";
	const cameraSource = current?.role === "camera";

	function closeCamera() {
		setCamera(false);
		requestAnimationFrame(() => cameraButton.current?.focus({ preventScroll: true }));
	}

	return (
		<section
			className="meeting-recording-body"
			role="dialog"
			aria-label={title}
			data-recording-panel
			data-camera={camera || undefined}
		>
			<header className="meeting-recording-header">
				<div className="meeting-recording-header-title">
					<button type="button" className="meeting-recording-button" onClick={onCollapse}>
						<ChevronDown size={18} aria-hidden="true" />
						{collapseLabel}
					</button>
					<h2>{title}</h2>
				</div>
				{/* DESIGN 3.2: the duration, and beside it one dot per joined device. */}
				<div className="meeting-recording-header-end">
					<output aria-live="off" aria-label={t("meetingRecorder.elapsed")} className="meeting-recording-clock">
						{recordingDuration(durationMs)}
					</output>
					{sources.length ? <MeetingSourceDots sources={sources} currentSourceId={currentSourceId} /> : null}
					{headerExtra}
				</div>
			</header>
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
			<footer className="meeting-recording-toolbar">
				<MeetingWaveform elapsedMs={durationMs} level={audioLevel} />
				{recordsAudio ? (
					<div className="meeting-recording-source">
						<span
							className={micPicker ? "sr-only" : "meeting-recording-mic"}
							role="status"
							aria-label={t("meetingRecorder.recording")}
						>
							<span className="meeting-recording-mic-dot" aria-hidden="true" />
							<Mic size={16} aria-hidden="true" />
						</span>
						{micPicker}
					</div>
				) : onRecordHere ? (
					<Button
						variant="secondary"
						size="sm"
						loading={recordHereBusy}
						onClick={() => {
							setRecordHereBusy(true);
							void onRecordHere().finally(() => setRecordHereBusy(false));
						}}
					>
						{t("meetingRecorder.alsoRecordHere")}
					</Button>
				) : (
					<span />
				)}
				<div className="meeting-recording-actions">
					{previewEnabled !== undefined && onPreviewChange ? (
						<button
							type="button"
							className="meeting-recording-button meeting-preview-toggle"
							aria-pressed={previewEnabled}
							onClick={() => onPreviewChange(!previewEnabled)}
						>
							{previewEnabled ? (
								<Captions size={18} aria-hidden="true" />
							) : (
								<CaptionsOff size={18} aria-hidden="true" />
							)}
							{t("meetingRecorder.liveTitle")}
						</button>
					) : null}
					{cameraAvailable ? (
						<button
							ref={cameraButton}
							type="button"
							className="meeting-recording-button meeting-recording-icon"
							aria-label={t("meetingRecorder.camera")}
							data-active={cameraSource || undefined}
							disabled={photos.length >= MEETING_PHOTO_LIMIT}
							onClick={() => {
								setPhotoNotice(false);
								onCamera?.();
								setCamera(true);
							}}
						>
							<Camera size={20} aria-hidden="true" />
						</button>
					) : null}
					<button
						type="button"
						className="meeting-recording-button meeting-recording-icon meeting-recording-end"
						aria-label={t("meetingRecorder.stop")}
						disabled={busy}
						onClick={onEndRequest}
					>
						<Square size={16} fill="currentColor" aria-hidden="true" />
					</button>
				</div>
			</footer>
			{showComposer && onSendMessage ? <MeetingChatInput onSend={onSendMessage} /> : null}

			{camera ? (
				<div className="meeting-recording-camera">
					<MeetingCamera
						elapsedMs={durationMs}
						photoLimitReached={photos.length >= MEETING_PHOTO_LIMIT}
						photos={photos}
						paused={paused}
						pauseBusy={busy}
						onTogglePause={undefined}
						onClose={closeCamera}
						onPhoto={async (image, elapsedMs) => {
							await onPhoto(image, elapsedMs);
							setPhotoNotice(true);
						}}
						{...(onClip ? { onClip } : {})}
					/>
				</div>
			) : null}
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

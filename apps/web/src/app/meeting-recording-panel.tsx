import { recordingDuration } from "@yonder/feature-meetings";
import type { MeetingLiveSource } from "@yonder/protocol";
import { Banner, Button } from "@yonder/ui-components";
import { ConfirmDialog } from "@yonder/ui-shell";
import { Camera, ChevronDown, Mic, Square, TriangleAlert } from "lucide-react";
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
	onStop,
	onPhoto,
	onRecordHere,
	onSendToBot,
	onMessageOpen,
	onSendMessage,
	showComposer,
	cameraAvailable = true,
	ticking = false,
	headerExtra,
}: {
	title: string;
	durationMs: number;
	paused: boolean;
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
	onStop: () => Promise<void>;
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	onRecordHere?: (() => Promise<void>) | undefined;
	onSendToBot?: ((photoId: string) => void) | undefined;
	onMessageOpen?: ((messageId: string) => void) | undefined;
	onSendMessage?: ((text: string) => Promise<void>) | undefined;
	showComposer: boolean;
	cameraAvailable?: boolean;
	/** A joined device is not the recorder, so its clock comes from the server start, not the local one. */
	ticking?: boolean;
	headerExtra?: ReactNode;
}) {
	const { t } = useTranslation();
	const cameraButton = useRef<HTMLButtonElement>(null);
	const [camera, setCamera] = useState(false);
	const [photoPreview, setPhotoPreview] = useState<string>();
	const photoPreviewButton = useRef<HTMLButtonElement>(null);
	const [photoNotice, setPhotoNotice] = useState(false);
	const [confirmEnd, setConfirmEnd] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();
	const [recordHereBusy, setRecordHereBusy] = useState(false);
	const [, tick] = useState(0);
	useEffect(() => {
		if (!ticking) return;
		const timer = setInterval(() => tick((value) => value + 1), 1000);
		return () => clearInterval(timer);
	}, [ticking]);
	const current = sources.find((source) => source.id === currentSourceId);
	const recordsAudio = current?.role === "primary_audio" || current?.role === "separate_audio";
	const cameraSource = current?.role === "camera";

	function closeCamera() {
		setCamera(false);
		requestAnimationFrame(() => cameraButton.current?.focus({ preventScroll: true }));
	}

	async function end() {
		setBusy(true);
		setError(undefined);
		try {
			await onStop();
			setConfirmEnd(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("meetingRecorder.errors.failed"));
		} finally {
			setBusy(false);
		}
	}

	return (
		<section className="meeting-recording-body" aria-label={title} data-recording-panel hidden={camera}>
			<header className="meeting-recording-header">
				<button type="button" className="meeting-recording-button" onClick={onCollapse}>
					<ChevronDown size={18} aria-hidden="true" />
					{collapseLabel}
				</button>
				<h2>{title}</h2>
				<output aria-live="off" aria-label={t("meetingRecorder.elapsed")} className="meeting-recording-clock">
					{recordingDuration(durationMs)}
				</output>
			</header>
			<div className="meeting-recording-headmeta">
				<MeetingSourceDots sources={sources} currentSourceId={currentSourceId} />
				{headerExtra}
			</div>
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
					<span className="meeting-recording-mic" role="status" aria-label={t("meetingRecorder.recording")}>
						<span className="meeting-recording-dot" aria-hidden="true" />
						<Mic size={16} aria-hidden="true" />
					</span>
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
							setCamera(true);
						}}
					>
						<Camera size={20} aria-hidden="true" />
					</button>
				) : (
					<span />
				)}
				<button
					type="button"
					className="meeting-recording-button meeting-recording-icon meeting-recording-end"
					aria-label={t("meetingRecorder.stop")}
					disabled={busy}
					onClick={() => setConfirmEnd(true)}
				>
					<Square size={16} fill="currentColor" aria-hidden="true" />
				</button>
			</footer>
			{showComposer && onSendMessage ? <MeetingChatInput onSend={onSendMessage} /> : null}
			{camera ? (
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
				/>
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
			<ConfirmDialog
				open={confirmEnd}
				title={t("meetingRecorder.confirmEndTitle")}
				body={t("meetingRecorder.confirmEndBody")}
				confirmLabel={t("meetingRecorder.confirmEnd")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={busy}
				error={error}
				onConfirm={() => void end()}
				onCancel={() => setConfirmEnd(false)}
			/>
		</section>
	);
}

import { IconButton } from "@yonder/ui-components";
import { GesturePanel } from "@yonder/ui-shell";
import { Camera, Monitor, Plus, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type SaveMeetingClip, useMeetingScreenCapture } from "../../app/use-meeting-screen-capture.ts";
import { MEETING_PHOTO_LIMIT, type MeetingPhoto } from "../../lib/meeting-photos.ts";
import { isDesktopExperience } from "../../lib/platform.ts";
import { CameraDraftError, useCameraDraft } from "./camera-draft.tsx";
import { requestPhotoOrientation } from "./camera-orientation.ts";
import { MeetingCamera } from "./meeting-camera.tsx";
import { cameraCanvas } from "./meeting-camera-frame.ts";
import "./meeting-local-media.css";

const toolbarButton = "meeting-recording-button meeting-recording-tool";

export function useMeetingLocalMedia({
	contextId,
	elapsedMs,
	caption,
	photos,
	onPhoto,
	onClip,
	onCamera,
	cameraAvailable,
}: {
	contextId?: string | undefined;
	elapsedMs: number;
	caption?: string | undefined;
	photos: readonly MeetingPhoto[];
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	onClip?: SaveMeetingClip | undefined;
	onCamera?: (() => void | Promise<void>) | undefined;
	cameraAvailable: boolean;
}) {
	const { t } = useTranslation();
	const [camera, setCamera] = useState(false);
	const [openingCamera, setOpeningCamera] = useState(false);
	const [cameraFailed, setCameraFailed] = useState(false);
	const draft = useCameraDraft(contextId, onClip);
	const finishCamera = useRef<() => Promise<void>>(null);
	const cameraRequest = useRef(0);
	// A permission dialog may outlive the recording panel.
	useEffect(
		() => () => {
			cameraRequest.current++;
		},
		[],
	);
	// A joined device registers its source before the camera is mounted.
	// Ignore a late join instead of unexpectedly reopening the camera.
	useEffect(() => {
		if (!openingCamera) return;
		const timer = window.setTimeout(() => {
			cameraRequest.current++;
			setOpeningCamera(false);
			setCameraFailed(true);
		}, 12_000);
		return () => window.clearTimeout(timer);
	}, [openingCamera]);
	const screen = useMeetingScreenCapture(
		onClip,
		async (blob) => {
			if (photos.length >= MEETING_PHOTO_LIMIT) throw new Error("photo_limit");
			await onPhoto(Promise.resolve(blob), elapsedMs);
			setShotMessage("snapshotSaved");
		},
		photos.length >= MEETING_PHOTO_LIMIT,
	);
	const snapshot = useRef<Promise<void> | null>(null);
	const [capturing, setCapturing] = useState(false);
	const [shotMessage, setShotMessage] = useState<"snapshotSaved" | "snapshotFailed">();

	useEffect(() => {
		if (!shotMessage) return;
		const timer = window.setTimeout(() => setShotMessage(undefined), 2_800);
		return () => window.clearTimeout(timer);
	}, [shotMessage]);

	async function takeScreenshot(video: HTMLVideoElement) {
		if (snapshot.current || photos.length >= MEETING_PHOTO_LIMIT) return;
		setCapturing(true);
		setShotMessage(undefined);
		try {
			const { canvas } = cameraCanvas(video, 1, false);
			const image = new Promise<Blob>((resolve, reject) =>
				canvas.toBlob(
					(blob) => (blob?.size ? resolve(blob) : reject(new Error("screenshot_empty"))),
					"image/jpeg",
					0.9,
				),
			);
			snapshot.current = onPhoto(image, elapsedMs);
			await snapshot.current;
			setShotMessage("snapshotSaved");
		} catch {
			setShotMessage("snapshotFailed");
		} finally {
			snapshot.current = null;
			setCapturing(false);
		}
	}
	const cameraAllowed =
		cameraAvailable && typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
	const screenLabel = (source: (typeof screen.sources)[number]) =>
		source.label || t("meetingRecorder.media.screenNumber", { number: Number(source.id) });

	function closeCamera() {
		cameraRequest.current++;
		setCamera(false);
		setOpeningCamera(false);
		setCameraFailed(false);
	}

	async function toggleCamera() {
		if (camera) {
			await (finishCamera.current?.() ?? Promise.resolve()).then(closeCamera, () => {});
			return;
		}
		const request = ++cameraRequest.current;
		if (!isDesktopExperience()) await requestPhotoOrientation();
		if (request !== cameraRequest.current) return;
		setOpeningCamera(true);
		setCameraFailed(false);
		try {
			await onCamera?.();
			if (request !== cameraRequest.current) return;
			setCamera(true);
		} catch {
			if (request === cameraRequest.current) setCameraFailed(true);
		} finally {
			if (request === cameraRequest.current) setOpeningCamera(false);
		}
	}

	async function finish() {
		try {
			await finishCamera.current?.();
			await draft.retry();
		} catch {
			throw new CameraDraftError(t("meetingRecorder.clipPending"));
		}
		closeCamera();
		await Promise.all([snapshot.current, screen.finish()]);
	}

	const recording = screen.sources.some((source) => source.phase === "recording");
	const capturingScreen = screen.sources.some(
		(source) => source.autoCapture && (source.phase === "preview" || source.phase === "recording"),
	);
	const screenStatus = recording
		? t(capturingScreen ? "meetingRecorder.media.recordingAndCapturing" : "meetingRecorder.media.recordingShort")
		: capturingScreen
			? t("meetingRecorder.media.capturingShort")
			: screen.sources.some((source) => source.phase === "failed")
				? t("meetingRecorder.media.failedShort")
				: screen.sources.some((source) => source.phase === "saving")
					? t("meetingRecorder.media.savingShort")
					: screen.sources.length
						? t("meetingRecorder.media.previewOnly")
						: undefined;

	const visualContent = screen.supported ? (
		<section className="meeting-screen-sources" aria-label={t("meetingRecorder.media.previewRegion")}>
			{!screen.sources.length && (
				<button
					type="button"
					className="meeting-recording-button meeting-screen-add"
					disabled={screen.selecting}
					onClick={() => void screen.add()}
				>
					<Monitor size={17} aria-hidden="true" />
					{t("meetingRecorder.media.chooseScreen")}
				</button>
			)}
			{screen.sources.map((source, index) => (
				<MeetingScreenPreview
					key={source.id}
					source={source}
					label={screenLabel(source)}
					addControl={
						index === 0 ? (
							<button
								type="button"
								className="meeting-recording-button meeting-screen-icon"
								disabled={screen.selecting}
								aria-label={t("meetingRecorder.media.addScreen")}
								title={t("meetingRecorder.media.addScreen")}
								onClick={() => void screen.add()}
							>
								<Plus size={17} aria-hidden="true" />
							</button>
						) : null
					}
					onStart={() => screen.start(source.id)}
					onClose={() => {
						if (source.phase === "failed" && !source.clip?.blob.size) screen.dismissFailed(source.id);
						else void screen.stop(source.id).catch(() => {});
					}}
					onCapture={takeScreenshot}
					onToggleAutoCapture={() => screen.toggleAutoCapture(source.id)}
					blocked={capturing || photos.length >= MEETING_PHOTO_LIMIT}
				/>
			))}
			{photos.length >= MEETING_PHOTO_LIMIT ? (
				<p className="meeting-screen-feedback" role="status">
					{t("meetingRecorder.media.snapshotLimit")}
				</p>
			) : null}
			{shotMessage ? (
				<p
					className={shotMessage === "snapshotSaved" ? "sr-only" : "meeting-screen-error"}
					role={shotMessage === "snapshotSaved" ? "status" : "alert"}
				>
					{t(`meetingRecorder.media.${shotMessage}`)}
				</p>
			) : null}
		</section>
	) : null;

	const mediaNotices =
		screen.error || cameraFailed || (!camera && draft.notice) ? (
			<div className="meeting-media-notices">
				{!camera && draft.notice}
				{screen.error ? (
					<div className="meeting-screen-error">
						<p role="alert">{t(`meetingRecorder.media.${screen.error}`)}</p>
						<IconButton aria-label={t("app.close")} onClick={screen.dismissError}>
							<X size={16} />
						</IconButton>
					</div>
				) : null}
				{cameraFailed ? (
					<p className="meeting-screen-error" role="alert">
						{t("meetingRecorder.cameraUnavailable")}
					</p>
				) : null}
			</div>
		) : null;

	const cameraControl = cameraAllowed ? (
		<button
			type="button"
			className={toolbarButton}
			aria-label={t("meetingRecorder.media.camera")}
			aria-pressed={camera}
			title={t("meetingRecorder.media.camera")}
			disabled={openingCamera}
			onClick={() => void toggleCamera()}
		>
			<Camera size={20} aria-hidden="true" />
		</button>
	) : null;
	const viewfinder = camera ? (
		<MeetingCamera
			elapsedMs={elapsedMs}
			photoLimitReached={photos.length >= MEETING_PHOTO_LIMIT}
			photos={photos}
			caption={caption}
			onPhoto={onPhoto}
			onClip={draft.onClip}
			clipNotice={draft.notice}
			onClose={closeCamera}
			finishRef={finishCamera}
		/>
	) : null;
	const stage = (
		<>
			{mediaNotices}
			{viewfinder && !isDesktopExperience()
				? createPortal(
						<GesturePanel
							open
							initial={false}
							layerKey="recording-camera"
							modal
							priority={35}
							label={t("meetingRecorder.camera")}
							className="meeting-camera-layer"
							onBack={() => {
								void (finishCamera.current?.() ?? Promise.resolve()).then(closeCamera, () => {});
							}}
						>
							{viewfinder}
						</GesturePanel>,
						document.body,
					)
				: viewfinder}
		</>
	);
	return { stage, cameraControl, visualContent, screenSupported: screen.supported, screenStatus, finish };
}

function MeetingScreenPreview({
	source,
	label,
	addControl,
	onStart,
	onClose,
	onCapture,
	onToggleAutoCapture,
	blocked,
}: {
	source: ReturnType<typeof useMeetingScreenCapture>["sources"][number];
	label: string;
	addControl: ReactNode;
	onStart: () => void;
	onClose: () => void;
	onCapture: (video: HTMLVideoElement) => Promise<void>;
	onToggleAutoCapture: () => void;
	blocked: boolean;
}) {
	const { t } = useTranslation();
	const [ready, setReady] = useState(false);
	const ref = useRef<HTMLVideoElement>(null);
	const active = source.phase === "preview" || source.phase === "recording";
	const recording = source.phase === "recording";
	const close =
		source.phase === "failed" && !source.clip?.blob.size
			? t("meetingRecorder.media.dismissFailed", { name: label })
			: t(`meetingRecorder.media.${source.phase}`, { name: label });
	useEffect(() => {
		const element = ref.current;
		if (!active || !element) return;
		element.srcObject = source.stream;
		return () => {
			element.srcObject = null;
		};
	}, [active, source.stream]);
	return (
		<fieldset className="meeting-local-media-tile" data-active={active || undefined} aria-label={label}>
			{active ? (
				<video ref={ref} autoPlay muted playsInline aria-label={label} onLoadedData={() => setReady(true)} />
			) : null}
			<div className="meeting-local-media-label">
				<span className="meeting-local-media-name" title={label}>
					{label}
				</span>
				{active ? (
					<span className={recording ? "meeting-local-media-live" : "meeting-screen-preview-only"}>
						{t(
							recording
								? "meetingRecorder.media.screenRecording"
								: source.autoCapture
									? "meetingRecorder.media.capturingShort"
									: "meetingRecorder.media.previewOnly",
						)}
					</span>
				) : null}
				{addControl}
				{source.phase === "preview" ? (
					<button
						type="button"
						className="meeting-recording-button meeting-screen-icon"
						aria-label={close}
						title={close}
						onClick={onClose}
					>
						<X size={16} aria-hidden="true" />
					</button>
				) : null}
			</div>
			<div className="meeting-screen-actions">
				{active ? (
					<>
						<button
							type="button"
							className="meeting-recording-button meeting-screen-action-btn"
							disabled={blocked || !ready}
							onClick={() => {
								if (ref.current) void onCapture(ref.current);
							}}
						>
							<Camera size={15} aria-hidden="true" />
							{t("meetingRecorder.media.snapshot")}
						</button>
						{source.nativeToken ? (
							<button
								type="button"
								className="meeting-recording-button meeting-screen-action-btn"
								aria-pressed={Boolean(source.autoCapture)}
								disabled={Boolean(source.pending) || (!source.autoCapture && blocked)}
								title={t(
									source.autoCapture ? "meetingRecorder.media.autoCaptureOn" : "meetingRecorder.media.autoCaptureOff",
								)}
								onClick={onToggleAutoCapture}
							>
								{t("meetingRecorder.media.autoCapture")}
							</button>
						) : null}
					</>
				) : null}
				{source.phase === "preview" ? (
					<button
						type="button"
						className="meeting-recording-button meeting-screen-action-btn"
						disabled={Boolean(source.pending)}
						onClick={onStart}
					>
						<span className="meeting-screen-record-dot" aria-hidden="true" />
						{t("meetingRecorder.media.startOne")}
					</button>
				) : (
					<button
						type="button"
						className="meeting-recording-button meeting-screen-action-btn"
						aria-label={close}
						disabled={source.phase === "saving" || Boolean(source.pending)}
						onClick={onClose}
					>
						{recording ? <span className="meeting-screen-record-dot" data-stop aria-hidden="true" /> : null}
						{recording
							? t("meetingRecorder.media.stopOne")
							: source.phase === "saving"
								? t("meetingRecorder.media.savingShort")
								: source.clip?.blob.size
									? t("app.retry")
									: t("app.close")}
					</button>
				)}
			</div>
		</fieldset>
	);
}

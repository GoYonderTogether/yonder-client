import { Captions, Pause, Play, SwitchCamera, X } from "lucide-react";
import { type Ref, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SaveMeetingClip } from "../../app/use-meeting-screen-capture.ts";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";
import { isDesktopExperience } from "../../lib/platform.ts";
import { useObjectUrl } from "../../lib/use-object-url.ts";
import { meetingPhotoId, PhotoThumbnail } from "../../preview/photo-rotation.tsx";
import { watchPhotoOrientation } from "./camera-orientation.ts";
import { cameraCanvas, recordCameraClip, requestCameraFocus } from "./meeting-camera-frame.ts";
import { MeetingPhotoGallery } from "./meeting-photo-gallery.tsx";
import { recordingDuration } from "./meeting-recorder-capsule.tsx";
import "./meeting-camera.css";

const CAMERA_TIMEOUT_MS = 12_000;
const CAMERA_FALLBACK = { ideal: "environment" };
type Zoom = { digital?: boolean; min: number; max: number; step?: number };
type Facing = "user" | "environment";
type Selection = { facing?: Facing; deviceId?: string };

export function MeetingCamera({
	elapsedMs,
	photoLimitReached,
	photos = [],
	paused = false,
	pauseBusy,
	onTogglePause,
	onClose,
	onPhoto,
	onClip,
	caption,
	finishRef,
}: {
	elapsedMs: number;
	photoLimitReached: boolean;
	photos?: readonly MeetingPhoto[];
	paused?: boolean;
	pauseBusy?: boolean;
	onTogglePause?: (() => Promise<void>) | undefined;
	onClose: () => void;
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	caption?: string | undefined;
	finishRef?: Ref<() => Promise<void>>;
	onClip?: SaveMeetingClip | undefined;
}) {
	const { t } = useTranslation();
	const video = useRef<HTMLVideoElement>(null);
	const close = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		close.current?.focus();
	}, []);
	const track = useRef<MediaStreamTrack | null>(null);
	const orientation = useRef<ReturnType<typeof watchPhotoOrientation>>(undefined);
	const active = useRef(true);
	const previous = useRef<{ facing: Facing; deviceId: string | undefined } | undefined>(undefined);
	const [requested, setRequested] = useState<Selection>();
	const tap = useRef<{ x: number; y: number } | undefined>(undefined);
	const [focus, setFocus] = useState<{ x: number; y: number }>();
	const focusRequest = useRef(0);
	const [deviceIds, setDeviceIds] = useState<string[]>([]);
	const mobile = !isDesktopExperience();
	const [canSwitch, setCanSwitch] = useState(false);
	const [error, setError] = useState<
		"cameraForeground" | "cameraUnavailable" | "cameraPermission" | "photoFailed" | "clipSaveFailed"
	>();
	const [ready, setReady] = useState(false);
	const [saving, setSaving] = useState(false);
	const [zoom, setZoom] = useState<Zoom>();
	const [zoomValue, setZoomValue] = useState<number>();
	const [zoomBusy, setZoomBusy] = useState(false);
	const pinch = useRef<{ distance: number; zoom: number } | undefined>(undefined);
	const zoomTarget = useRef<number | undefined>(undefined);
	const zoomApplying = useRef(false);
	const digitalZoom = zoom?.digital ? (zoomValue ?? 1) : 1;
	const supportsClip = Boolean(onClip) && typeof MediaRecorder !== "undefined";
	const canCrop = mobile && (!supportsClip || typeof HTMLCanvasElement.prototype.captureStream === "function");
	useEffect(() => {
		if (!focus) return;
		const handle = window.setTimeout(() => setFocus(undefined), 900);
		return () => window.clearTimeout(handle);
	}, [focus]);
	const [flash, setFlash] = useState(0);
	const [animatePhoto, setAnimatePhoto] = useState(false);
	const [gallery, setGallery] = useState<string>();
	const thumbnail = useRef<HTMLButtonElement>(null);
	const latest = photos.at(-1);
	const presets = [0.5, 1, 2, 3, 5].filter((value) => {
		if (!zoom || value < zoom.min || value > zoom.max) return false;
		const offset = zoom.step ? (value - zoom.min) / zoom.step : 0;
		return Math.abs(offset - Math.round(offset)) < 0.0001;
	});

	useEffect(() => {
		active.current = true;
		const element = video.current;
		let stream: MediaStream | undefined;
		let removed = false;
		let camera: MediaStreamTrack | undefined;
		let failed = false;
		const inBackground = () => document.hidden || (!mobile && !document.hasFocus());
		function visibilityChanged() {
			if (document.hidden) ended();
		}
		function stopWaiting() {
			clearTimeout(timeout);
			document.removeEventListener("visibilitychange", visibilityChanged);
		}
		function dispose() {
			camera?.removeEventListener("ended", ended);
			for (const part of stream?.getTracks() ?? []) part.stop();
			stream = undefined;
			if (element) element.srcObject = null;
			orientation.current?.stop();
			orientation.current = undefined;
			track.current = null;
		}
		function ended() {
			failed = true;
			stopWaiting();
			dispose();
			setReady(false);
			setError(inBackground() ? "cameraForeground" : "cameraUnavailable");
		}
		const timeout = setTimeout(ended, CAMERA_TIMEOUT_MS);
		setFocus(undefined);
		tap.current = undefined;
		setReady(false);
		setError(undefined);
		setZoom(undefined);
		pinch.current = undefined;
		zoomTarget.current = undefined;
		zoomApplying.current = false;
		setZoomValue(undefined);
		setZoomBusy(false);
		const last = previous.current;
		const requestedFacing = requested?.facing;
		const requestedDevice = requested?.deviceId;
		const flipping = Boolean(requestedFacing && requestedFacing !== last?.facing);
		const changingDevice = Boolean(requestedDevice && requestedDevice !== last?.deviceId);
		async function start() {
			try {
				// WebKit can defer permission indefinitely for an inactive window.
				// A system prompt may itself blur the window, so only cancel on hide.
				if (inBackground()) return ended();
				document.addEventListener("visibilitychange", visibilityChanged);
				if (!element || !navigator.mediaDevices?.getUserMedia) throw new Error("camera_unavailable");
				stream = await navigator.mediaDevices.getUserMedia({
					audio: false,
					video: requestedDevice
						? { deviceId: { exact: requestedDevice } }
						: { facingMode: requestedFacing ? { exact: requestedFacing } : CAMERA_FALLBACK },
				});
				if (removed || failed) {
					for (const part of stream.getTracks()) part.stop();
					stream = undefined;
					return;
				}
				camera = stream.getVideoTracks()[0];
				if (!camera || camera.readyState === "ended") throw new Error("camera_unavailable");
				const settings = camera.getSettings() as MediaTrackSettings & { zoom?: number };
				if (
					(flipping &&
						((settings.facingMode && settings.facingMode !== requestedFacing) ||
							(settings.deviceId && settings.deviceId === last?.deviceId))) ||
					(changingDevice && settings.deviceId && settings.deviceId !== requestedDevice)
				) {
					throw new Error("camera_switch_unverified");
				}
				track.current = camera;
				camera.addEventListener("ended", ended);
				const capabilities = camera.getCapabilities?.() as (MediaTrackCapabilities & { zoom?: Zoom }) | undefined;
				if (capabilities?.zoom && capabilities.zoom.max > capabilities.zoom.min) {
					setZoom(capabilities.zoom);
					setZoomValue(settings.zoom ?? capabilities.zoom.min);
				} else if (canCrop) {
					setZoom({ min: 1, max: 2, step: 0.01, digital: true });
					setZoomValue(1);
				}
				element.srcObject = stream;
				await element.play();
				if (removed || failed) return;
				stopWaiting();
				const facing = settings.facingMode;
				if (mobile) orientation.current = watchPhotoOrientation(facing);
				const canFlip =
					mobile &&
					(flipping ||
						(capabilities?.facingMode?.length ?? 0) > 1 ||
						(navigator.maxTouchPoints > 0 &&
							Boolean(facing || navigator.mediaDevices.getSupportedConstraints?.().facingMode)));
				previous.current = {
					facing: facing === "user" || facing === "environment" ? facing : (requestedFacing ?? "environment"),
					deviceId: settings.deviceId,
				};
				setReady(true);
				if (canFlip) setCanSwitch(true);
				const inputs = await navigator.mediaDevices.enumerateDevices?.().catch(() => []);
				if (!removed && !failed) {
					const candidates =
						inputs?.filter((item) => item.kind === "videoinput" && item.deviceId).map((item) => item.deviceId) ?? [];
					setDeviceIds(candidates);
					setCanSwitch(canFlip || candidates.length > 1);
				}
			} catch (cause) {
				if (removed || failed) return;
				stopWaiting();
				dispose();
				if ((flipping || changingDevice) && last) {
					setRequested(changingDevice && last.deviceId ? { deviceId: last.deviceId } : { facing: last.facing });
					return;
				}
				setReady(false);
				setError(
					cause instanceof DOMException && cause.name === "NotAllowedError" ? "cameraPermission" : "cameraUnavailable",
				);
			}
		}
		void start();
		return () => {
			removed = true;
			active.current = false;
			focusRequest.current++;
			stopWaiting();
			dispose();
		};
	}, [requested, mobile, canCrop]);

	function switchCamera() {
		if (mobile) {
			setReady(false);
			setRequested({ facing: previous.current?.facing === "user" ? "environment" : "user" });
			return;
		}
		const current = previous.current?.deviceId;
		const next = current ? deviceIds[(deviceIds.indexOf(current) + 1) % deviceIds.length] : deviceIds[0];
		if (next && next !== current) {
			setReady(false);
			setRequested({ deviceId: next });
		}
	}

	async function changeZoom(value: number) {
		const camera = track.current;
		if (!camera || !zoom) return;
		const step = zoom.step || 0.01;
		zoomTarget.current = Math.min(
			zoom.max,
			Math.max(zoom.min, zoom.min + Math.round((value - zoom.min) / step) * step),
		);
		if (zoom.digital) {
			setZoomValue(zoomTarget.current);
			return;
		}
		if (zoomApplying.current) return;
		zoomApplying.current = true;
		setZoomBusy(true);
		try {
			while (track.current === camera && zoomTarget.current !== undefined) {
				const target = zoomTarget.current;
				zoomTarget.current = undefined;
				await camera.applyConstraints({ advanced: [{ zoom: target } as MediaTrackConstraintSet] });
				if (track.current === camera)
					setZoomValue((camera.getSettings() as MediaTrackSettings & { zoom?: number }).zoom);
			}
		} catch {
			if (track.current === camera) setZoom(undefined);
		} finally {
			if (track.current === camera) {
				zoomApplying.current = false;
				setZoomBusy(false);
			}
		}
	}

	async function capture() {
		const element = video.current;
		if (saving || photoLimitReached || !element || !element.videoWidth || !element.videoHeight) return;
		const time = elapsedMs;
		setSaving(true);
		setError(undefined);
		try {
			const { canvas } = cameraCanvas(element, digitalZoom, mobile, orientation.current?.rotation(element));
			setFlash((count) => count + 1);
			const image = new Promise<Blob>((resolve, reject) =>
				canvas.toBlob(
					(blob) => {
						if (blob?.size) resolve(blob);
						else reject(new Error("camera_image_unavailable"));
					},
					"image/jpeg",
					0.88,
				),
			);
			await onPhoto(image, time);
			if (active.current) setAnimatePhoto(true);
		} catch {
			if (active.current) setError("photoFailed");
		} finally {
			if (active.current) setSaving(false);
		}
	}

	const [showCaptions, setShowCaptions] = useState(true);
	const [videoMode, setVideoMode] = useState(false);
	const [recordingClip, setRecordingClip] = useState(false);
	const recording = useRef<ReturnType<typeof recordCameraClip> | null>(null);
	const pending = useRef<Promise<void> | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const held = useRef(false);
	function pinchDistance(touches: React.TouchList) {
		const a = touches[0],
			b = touches[1];
		return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
	}
	function startClip() {
		const element = video.current;
		const stream = element?.srcObject as MediaStream | undefined;
		if (!element || !stream || recording.current || pending.current || !supportsClip || !ready || saving) return;
		try {
			setError(undefined);
			recording.current = recordCameraClip(element, stream, digitalZoom);
			setRecordingClip(true);
			recording.current.recorder.addEventListener(
				"stop",
				() => {
					void stopClip().catch(() => {});
				},
				{ once: true },
			);
		} catch {
			setError("clipSaveFailed");
		}
	}
	function stopClip(): Promise<void> {
		clearTimeout(timer.current);
		if (pending.current) return pending.current;
		const current = recording.current;
		if (!current || !onClip) return Promise.resolve();
		recording.current = null;
		setSaving(true);
		setRecordingClip(false);
		const save = async () => {
			if (current.recorder.state !== "inactive") current.recorder.stop();
			const clip = await current.clip;
			if (!clip.blob.size) throw new Error("empty_clip");
			await onClip(clip.blob, {
				startedAtMs: clip.startedAtMs,
				durationMs: clip.durationMs,
				contentType: clip.contentType,
			});
		};
		pending.current = save()
			.catch((cause) => {
				if (active.current) setError("clipSaveFailed");
				throw cause;
			})
			.finally(() => {
				pending.current = null;
				if (active.current) setSaving(false);
			});
		return pending.current;
	}
	const finishOnUnmount = useEffectEvent(stopClip);
	useEffect(
		() => () => {
			void finishOnUnmount().catch(() => {});
		},
		[],
	);
	useImperativeHandle(finishRef, () => stopClip);
	function release() {
		clearTimeout(timer.current);
		if (held.current) void stopClip().catch(() => {});
	}
	function exitCamera() {
		if (recording.current || pending.current) void stopClip().then(onClose, () => {});
		else onClose();
	}

	return (
		<section
			className="meeting-camera"
			data-compact={!mobile || undefined}
			data-ready={ready}
			data-theme="dark"
			aria-label={t("meetingRecorder.camera")}
		>
			<video
				ref={video}
				style={digitalZoom > 1 ? { transform: `scale(${digitalZoom})` } : undefined}
				onPointerDown={(event) => {
					tap.current =
						mobile && event.isPrimary && event.button === 0 && ready
							? { x: event.clientX, y: event.clientY }
							: undefined;
				}}
				onPointerCancel={() => {
					tap.current = undefined;
				}}
				onPointerUp={(event) => {
					const from = tap.current;
					tap.current = undefined;
					if (!from || !event.isPrimary || Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) return;
					const camera = track.current;
					const element = event.currentTarget;
					if (!camera || zoomBusy || !ready) return;
					const bounds = element.parentElement?.getBoundingClientRect();
					if (!bounds?.width || !bounds.height) return;
					const point = {
						x: (event.clientX - bounds.left) / bounds.width,
						y: (event.clientY - bounds.top) / bounds.height,
					};
					const request = ++focusRequest.current;
					void requestCameraFocus(element, camera, digitalZoom, point.x, point.y)
						.then((applied) => {
							if (applied && track.current === camera && request === focusRequest.current) setFocus(point);
						})
						.catch(() => {});
				}}
				autoPlay
				muted
				playsInline
				aria-label={t("meetingRecorder.camera")}
				onTouchStart={({ touches }) => {
					const distance = pinchDistance(touches);
					if (distance) tap.current = undefined;
					pinch.current =
						zoom && distance && !(zoom.digital && recordingClip)
							? { distance, zoom: zoomValue ?? zoom.min }
							: undefined;
				}}
				onTouchMove={({ touches }) => {
					const from = pinch.current;
					const distance = pinchDistance(touches);
					if (from && distance) void changeZoom((from.zoom * distance) / from.distance);
				}}
				onTouchEnd={() => {
					pinch.current = undefined;
				}}
				onTouchCancel={() => {
					pinch.current = undefined;
				}}
			/>
			{focus && ready ? (
				<span
					aria-hidden="true"
					className="meeting-camera-focus"
					style={{ left: `${focus.x * 100}%`, top: `${focus.y * 100}%` }}
				/>
			) : null}
			{flash ? <span key={flash} className="meeting-camera-flash" aria-hidden="true" /> : null}
			<header>
				<button
					ref={close}
					type="button"
					className="meeting-camera-control"
					aria-label={t("app.close")}
					onClick={exitCamera}
				>
					<X size={22} aria-hidden="true" />
				</button>
				{mobile && (
					<output aria-live="off" className="meeting-camera-recording" aria-label={t("meetingRecorder.elapsed")}>
						<span aria-hidden="true" data-paused={paused} />
						{recordingDuration(elapsedMs)}
						<span className="sr-only">{t(paused ? "meetingRecorder.paused" : "meetingRecorder.recording")}</span>
					</output>
				)}
				{onTogglePause ? (
					<button
						type="button"
						className="meeting-camera-control meeting-camera-pause"
						disabled={pauseBusy}
						aria-label={t(paused ? "meetingRecorder.resume" : "meetingRecorder.pause")}
						onClick={() => void onTogglePause()}
					>
						{paused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
					</button>
				) : (
					mobile && (
						<button
							type="button"
							className="meeting-camera-control meeting-camera-cc"
							aria-label={t("meetingRecorder.captions")}
							aria-pressed={showCaptions}
							onClick={() => setShowCaptions(!showCaptions)}
						>
							<Captions size={22} />
						</button>
					)
				)}
			</header>
			{error ? (
				<p role="status">
					{t(`meetingRecorder.${error}`)}
					{!ready && (
						<button type="button" disabled={saving || recordingClip} onClick={() => setRequested({ ...requested })}>
							{t("app.retry")}
						</button>
					)}
				</p>
			) : !ready ? (
				<p role="status">{t("app.loading")}</p>
			) : null}
			<footer>
				{mobile && showCaptions && caption ? (
					<div className="meeting-camera-caption">
						<span>{caption}</span>
					</div>
				) : null}
				{ready && presets.length > 1 ? (
					<fieldset className="meeting-camera-zoom" aria-label={t("meetingRecorder.cameraZoom")}>
						{presets.map((value) => (
							<button
								type="button"
								key={value}
								disabled={zoomBusy || saving || (zoom?.digital && recordingClip)}
								aria-pressed={zoomValue === value}
								onClick={() => void changeZoom(value)}
							>
								{value}×
							</button>
						))}
					</fieldset>
				) : null}
				{supportsClip ? (
					<div className="meeting-camera-modes">
						<button
							type="button"
							disabled={recordingClip || saving}
							aria-pressed={!videoMode}
							onClick={() => setVideoMode(false)}
						>
							{t("meetingRecorder.photoMode")}
						</button>
						<button
							type="button"
							disabled={recordingClip || saving}
							aria-pressed={videoMode}
							onClick={() => setVideoMode(true)}
						>
							{t("meetingRecorder.videoMode")}
						</button>
					</div>
				) : null}
				<div className="meeting-camera-actions">
					{latest ? (
						<button
							ref={thumbnail}
							type="button"
							className="meeting-camera-thumbnail"
							aria-label={t("meetingRecorder.photosOnDevice")}
							disabled={recordingClip}
							onClick={() => setGallery(latest.id)}
						>
							<CameraThumbnail key={latest.id} photo={latest} animate={animatePhoto} />
						</button>
					) : (
						<span />
					)}
					<button
						type="button"
						className="meeting-camera-shutter"
						data-recording-clip={recordingClip || undefined}
						data-video={videoMode || recordingClip || undefined}
						disabled={!recordingClip && (!ready || saving || (!videoMode && photoLimitReached))}
						aria-label={t(
							recordingClip
								? "meetingRecorder.stopClip"
								: videoMode
									? "meetingRecorder.startClip"
									: "meetingRecorder.cameraCapture",
						)}
						onContextMenu={(event) => event.preventDefault()}
						onPointerDown={(event) => {
							if (!event.isPrimary || event.button !== 0) return;
							held.current = false;
							if (videoMode || !supportsClip) return;
							event.currentTarget.setPointerCapture?.(event.pointerId);
							timer.current = setTimeout(() => {
								held.current = true;
								startClip();
							}, 400);
						}}
						onPointerUp={release}
						onPointerCancel={() => {
							release();
							held.current = true;
						}}
						onLostPointerCapture={release}
						onClick={() => {
							if (held.current) {
								held.current = false;
								return;
							}
							if (recording.current) void stopClip().catch(() => {});
							else if (videoMode) startClip();
							else void capture();
						}}
					>
						<span aria-hidden="true" />
					</button>
					{canSwitch ? (
						<button
							type="button"
							className="meeting-camera-control"
							disabled={!ready || saving || zoomBusy || recordingClip}
							aria-label={t("meetingRecorder.cameraSwitch")}
							onClick={switchCamera}
						>
							<SwitchCamera size={21} aria-hidden="true" />
						</button>
					) : null}
				</div>
			</footer>
			{gallery ? (
				<MeetingPhotoGallery
					photos={photos}
					initialPhotoId={gallery}
					origin={thumbnail.current}
					onClose={() => {
						setGallery(undefined);
						requestAnimationFrame(() => thumbnail.current?.focus({ preventScroll: true }));
					}}
				/>
			) : null}
		</section>
	);
}

function CameraThumbnail({ photo, animate }: { photo: MeetingPhoto; animate: boolean }) {
	const url = useObjectUrl(photo.image);
	return url ? <PhotoThumbnail photoId={meetingPhotoId(photo.id)} data-new={animate} src={url} alt="" /> : null;
}

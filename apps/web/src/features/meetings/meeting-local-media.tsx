import { IconButton, Menu } from "@yonder/ui-components";
import { GesturePanel } from "@yonder/ui-shell";
import { Camera, Ellipsis, Monitor, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type SaveMeetingClip, useMeetingScreenCapture } from "../../app/use-meeting-screen-capture.ts";
import { MEETING_PHOTO_LIMIT, type MeetingPhoto } from "../../lib/meeting-photos.ts";
import { isDesktopExperience } from "../../lib/platform.ts";
import { MeetingCamera } from "./meeting-camera.tsx";
import { cameraCanvas } from "./meeting-camera-frame.ts";
import "./meeting-local-media.css";

const toolbarButton = "meeting-recording-button meeting-recording-tool";

export function useMeetingLocalMedia({
	elapsedMs,
	caption,
	photos,
	onPhoto,
	onClip,
	onCamera,
	cameraAvailable,
}: {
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
	const [layout, setLayout] = useState<"focus" | "grid">("focus");
	const [selected, setSelected] = useState<string>();
	const [showThumbnails, setShowThumbnails] = useState(true);
	const finishCamera = useRef<() => Promise<void>>(null);
	const cameraRequest = useRef(0);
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
	const screen = useMeetingScreenCapture(onClip);
	const recordings = screen.sources.filter(({ phase }) => phase === "recording");
	const snapshot = useRef<Promise<void> | null>(null);
	const [capturing, setCapturing] = useState(false);
	const [shotMessage, setShotMessage] = useState<"snapshotSaved" | "snapshotFailed">();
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
	const sourceIds = screen.sources.map(({ id }) => id);
	const focused = selected && sourceIds.includes(selected) ? selected : sourceIds[0];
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
		await finishCamera.current?.();
		closeCamera();
		await Promise.all([snapshot.current, screen.finish()]);
	}

	function selectSource(id: string) {
		setSelected(id);
		setLayout("focus");
	}

	function selectScreenAction(id: string) {
		if (id === "finish") void screen.finish().catch(() => {});
		else if (id.startsWith("discard:")) screen.dismissFailed(id.slice(8));
		else if (id.startsWith("stop:")) void screen.stop(id.slice(5)).catch(() => {});
	}

	const screenItems = [
		...(recordings.length > 1 ? [{ id: "finish", label: t("meetingRecorder.media.stopScreens") }] : []),
		...screen.sources.map((source) => {
			const name = screenLabel(source);
			if (source.phase === "failed" && !source.clip?.blob.size)
				return { id: `discard:${source.id}`, label: t("meetingRecorder.media.dismissFailed", { name }) };
			return {
				id: `stop:${source.id}`,
				label: t(`meetingRecorder.media.${source.phase}`, { name }),
				disabled: source.phase === "saving",
			};
		}),
	];
	const sourceItems = [
		...(sourceIds.length > 1
			? [
					{ id: "focus", label: t("meetingRecorder.media.focus"), checked: layout === "focus" },
					{ id: "grid", label: t("meetingRecorder.media.grid"), checked: layout === "grid" },
					...(layout === "focus"
						? [{ id: "thumbnails", label: t("meetingRecorder.media.thumbnails"), checked: showThumbnails }]
						: []),
				]
			: []),
		...(sourceIds.length > 1 && layout === "focus" && !showThumbnails
			? [
					...screen.sources.map((source) => ({
						id: `show:${source.id}`,
						label: screenLabel(source),
						checked: focused === source.id,
					})),
				]
			: []),
		...screenItems,
	];

	const screenStage =
		sourceIds.length > 0 || screen.error || cameraFailed ? (
			<section className="meeting-local-media" aria-label={t("meetingRecorder.media.previewRegion")}>
				{sourceIds.length > 0 ? (
					<>
						<header>
							<span>{t("meetingRecorder.media.previewRegion")}</span>
							{sourceIds.length > 1 ? (
								<Menu
									label={t("meetingRecorder.media.options")}
									align="end"
									items={sourceItems}
									onSelect={(id) => {
										if (id === "focus" || id === "grid") setLayout(id);
										else if (id === "thumbnails") setShowThumbnails((previous) => !previous);
										else if (id.startsWith("show:")) selectSource(id.slice(5));
										else selectScreenAction(id);
									}}
									trigger={(button) => (
										<button
											{...button}
											type="button"
											className="meeting-recording-button"
											aria-label={t("meetingRecorder.media.options")}
										>
											<Ellipsis size={16} aria-hidden="true" />
										</button>
									)}
								/>
							) : null}
						</header>
						<div
							className="meeting-local-media-layout"
							data-layout={sourceIds.length > 1 ? layout : "single"}
							data-thumbnails={showThumbnails}
						>
							{screen.sources.map((source) => (
								<MeetingScreenPreview
									key={source.id}
									source={source}
									label={screenLabel(source)}
									focused={focused === source.id}
									onFocus={() => selectSource(source.id)}
									onStart={() => screen.start(source.id)}
									onClose={() =>
										selectScreenAction(
											(source.phase === "failed" && !source.clip?.blob.size ? "discard:" : "stop:") + source.id,
										)
									}
									onCapture={takeScreenshot}
									blocked={capturing || photos.length >= MEETING_PHOTO_LIMIT}
								/>
							))}
						</div>
					</>
				) : null}
				{shotMessage && sourceIds.length ? <p role="status">{t(`meetingRecorder.media.${shotMessage}`)}</p> : null}
				{screen.error ? (
					<div className="meeting-screen-error">
						<p role="alert">{t(`meetingRecorder.media.${screen.error}`)}</p>
						<IconButton aria-label={t("app.close")} onClick={screen.dismissError}>
							<X size={16} />
						</IconButton>
					</div>
				) : null}
				{cameraFailed ? <p role="alert">{t("meetingRecorder.cameraUnavailable")}</p> : null}
			</section>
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
	const screenControl = screen.supported ? (
		<button
			type="button"
			className={toolbarButton}
			aria-label={t("meetingRecorder.media.screen")}
			aria-pressed={screen.sources.length > 0}
			disabled={screen.selecting}
			title={t("meetingRecorder.media.addScreen")}
			onClick={() => {
				setShotMessage(undefined);
				void screen.add().then((id) => {
					if (id) setSelected(id);
				});
			}}
		>
			<Monitor size={18} aria-hidden="true" />
		</button>
	) : null;
	const viewfinder = camera ? (
		<MeetingCamera
			elapsedMs={elapsedMs}
			photoLimitReached={photos.length >= MEETING_PHOTO_LIMIT}
			photos={photos}
			caption={caption}
			onPhoto={onPhoto}
			onClip={onClip}
			onClose={closeCamera}
			finishRef={finishCamera}
		/>
	) : null;
	const stage = (
		<>
			{screenStage}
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
	return { stage, cameraControl, screenControl, finish };
}

function MeetingScreenPreview({
	source,
	label,
	focused,
	onFocus,
	onStart,
	onClose,
	onCapture,
	blocked,
}: {
	source: ReturnType<typeof useMeetingScreenCapture>["sources"][number];
	label: string;
	focused: boolean;
	onFocus: () => void;
	onStart: () => void;
	onClose: () => void;
	onCapture: (video: HTMLVideoElement) => Promise<void>;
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
		<fieldset className="meeting-local-media-tile" data-focused={focused} aria-label={label}>
			{active ? (
				<video ref={ref} autoPlay muted playsInline aria-label={label} onLoadedData={() => setReady(true)} />
			) : null}
			<button type="button" className="meeting-local-media-label" onClick={onFocus}>
				<span className="meeting-local-media-name" title={label}>
					{label}
				</span>
				{active ? (
					<span className={recording ? "meeting-local-media-live" : "meeting-screen-preview-only"}>
						{t(recording ? "meetingRecorder.media.screenRecording" : "meetingRecorder.media.previewOnly")}
					</span>
				) : null}
			</button>
			<div className="meeting-screen-actions">
				{active ? (
					<button
						type="button"
						className="meeting-recording-button"
						disabled={blocked || !ready}
						onClick={() => {
							if (ref.current) void onCapture(ref.current);
						}}
					>
						{t("meetingRecorder.media.snapshot")}
					</button>
				) : null}
				{source.phase === "preview" ? (
					<>
						<button type="button" className="meeting-recording-button" onClick={onStart}>
							{t("meetingRecorder.media.startOne")}
						</button>
						<IconButton aria-label={close} title={close} onClick={onClose}>
							<X size={15} />
						</IconButton>
					</>
				) : (
					<button
						type="button"
						className="meeting-recording-button"
						aria-label={close}
						disabled={source.phase === "saving"}
						onClick={onClose}
					>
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

import { Menu } from "@yonder/ui-components";
import { Camera, Ellipsis, Monitor, Video, VideoOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type SaveMeetingClip, useMeetingScreenCapture } from "../../app/use-meeting-screen-capture.ts";
import { MEETING_PHOTO_LIMIT, type MeetingPhoto } from "../../lib/meeting-photos.ts";
import { MeetingCamera } from "./meeting-camera.tsx";
import "./meeting-local-media.css";

const toolbarButton = "meeting-recording-button meeting-recording-tool";

export function useMeetingLocalMedia({
	elapsedMs,
	photos,
	onPhoto,
	onClip,
	onCamera,
	cameraAvailable,
}: {
	elapsedMs: number;
	photos: readonly MeetingPhoto[];
	onPhoto: (image: Promise<Blob>, elapsedMs: number) => Promise<void>;
	onClip?: SaveMeetingClip | undefined;
	onCamera?: (() => void | Promise<void>) | undefined;
	cameraAvailable: boolean;
}) {
	const { t } = useTranslation();
	const [camera, setCamera] = useState(false);
	const [cameraReady, setCameraReady] = useState(false);
	const [openingCamera, setOpeningCamera] = useState(false);
	const [cameraFailed, setCameraFailed] = useState(false);
	const [layout, setLayout] = useState<"focus" | "grid">("focus");
	const [selected, setSelected] = useState<string>();
	const [showThumbnails, setShowThumbnails] = useState(true);
	const capture = useRef<() => Promise<void>>(null);
	const cameraRequest = useRef(0);
	const screen = useMeetingScreenCapture(onClip);
	const recordings = screen.sources.filter(({ phase }) => phase === "recording");
	const canStart = screen.sources.some(({ phase }) => phase === "preview");
	const cameraAllowed =
		cameraAvailable && typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
	const sourceIds = [...(camera ? ["camera"] : []), ...screen.sources.map(({ id }) => id)];
	const focused = selected && sourceIds.includes(selected) ? selected : sourceIds[0];
	const screenLabel = (source: (typeof screen.sources)[number]) =>
		source.label || t("meetingRecorder.media.screenNumber", { number: Number(source.id) });
	const cameraLabel = t("meetingRecorder.media.camera");

	function closeCamera() {
		cameraRequest.current++;
		setCamera(false);
		setCameraReady(false);
		setOpeningCamera(false);
		setCameraFailed(false);
	}

	async function toggleCamera() {
		if (camera) {
			closeCamera();
			return;
		}
		const request = ++cameraRequest.current;
		setOpeningCamera(true);
		setCameraFailed(false);
		try {
			await onCamera?.();
			if (request !== cameraRequest.current) return;
			setCamera(true);
			setSelected("camera");
		} catch {
			if (request === cameraRequest.current) setCameraFailed(true);
		} finally {
			if (request === cameraRequest.current) setOpeningCamera(false);
		}
	}

	async function finish() {
		closeCamera();
		await screen.finish();
	}

	function selectSource(id: string) {
		setSelected(id);
		setLayout("focus");
	}

	function selectScreenAction(id: string) {
		if (id === "add") void screen.add();
		else if (id === "start") screen.start();
		else if (id === "finish") void screen.finish().catch(() => {});
		else if (id.startsWith("discard:")) screen.dismissFailed(id.slice(8));
		else if (id.startsWith("stop:")) void screen.stop(id.slice(5)).catch(() => {});
	}

	const screenItems = [
		{ id: "add", label: t("meetingRecorder.media.addScreen"), disabled: screen.selecting },
		...(canStart ? [{ id: "start", label: t("meetingRecorder.media.startScreens") }] : []),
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
					...(camera ? [{ id: "show:camera", label: cameraLabel, checked: focused === "camera" }] : []),
					...screen.sources.map((source) => ({
						id: `show:${source.id}`,
						label: screenLabel(source),
						checked: focused === source.id,
					})),
				]
			: []),
		...(camera ? [{ id: "closeCamera", label: t("meetingRecorder.media.closeCamera") }] : []),
		...screenItems.filter(({ id }) => id.startsWith("stop:") || id.startsWith("discard:")),
	];

	const stage =
		sourceIds.length > 0 || screen.error || cameraFailed ? (
			<section className="meeting-local-media" aria-label={t("meetingRecorder.media.previewRegion")}>
				{sourceIds.length > 0 ? (
					<>
						<header>
							<span>{t("meetingRecorder.media.previewRegion")}</span>
							<Menu
								label={t("meetingRecorder.media.options")}
								align="end"
								items={sourceItems}
								onSelect={(id) => {
									if (id === "focus" || id === "grid") setLayout(id);
									else if (id === "closeCamera") closeCamera();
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
						</header>
						<div
							className="meeting-local-media-layout"
							data-layout={sourceIds.length > 1 ? layout : "single"}
							data-thumbnails={showThumbnails}
						>
							{camera ? (
								<div className="meeting-local-media-tile" data-focused={focused === "camera"}>
									<MeetingCamera
										inline
										elapsedMs={elapsedMs}
										photoLimitReached={photos.length >= MEETING_PHOTO_LIMIT}
										onPhoto={onPhoto}
										onClose={closeCamera}
										captureRef={capture}
										onCaptureReady={setCameraReady}
									/>
									{layout === "grid" || focused !== "camera" ? (
										<button type="button" className="meeting-local-media-label" onClick={() => selectSource("camera")}>
											<span className="meeting-local-media-name">{cameraLabel}</span>
										</button>
									) : (
										<div className="meeting-local-media-label">
											<span className="meeting-local-media-name">{cameraLabel}</span>
										</div>
									)}
								</div>
							) : null}
							{screen.sources.map((source) => (
								<div key={source.id} className="meeting-local-media-tile" data-focused={focused === source.id}>
									{source.phase === "preview" || source.phase === "recording" ? (
										<MeetingScreenPreview stream={source.stream} label={screenLabel(source)} />
									) : null}
									<button type="button" className="meeting-local-media-label" onClick={() => selectSource(source.id)}>
										<span className="meeting-local-media-name" title={screenLabel(source)}>
											{screenLabel(source)}
										</span>
										{source.phase === "recording" ? (
											<span className="meeting-local-media-live">{t("meetingRecorder.media.screenRecording")}</span>
										) : null}
									</button>
								</div>
							))}
						</div>
					</>
				) : null}
				{screen.error ? <p role="alert">{t(`meetingRecorder.media.${screen.error}`)}</p> : null}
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
			{camera ? <Video size={18} aria-hidden="true" /> : <VideoOff size={18} aria-hidden="true" />}
		</button>
	) : null;
	const screenControl = screen.supported ? (
		<Menu
			label={t("meetingRecorder.media.screen")}
			className="meeting-screen-menu"
			side="top"
			align="end"
			items={screenItems}
			onSelect={selectScreenAction}
			trigger={(button) => (
				<button
					{...button}
					type="button"
					className={toolbarButton}
					aria-label={t("meetingRecorder.media.screen")}
					aria-pressed={screen.sources.length > 0}
					title={t("meetingRecorder.media.screen")}
				>
					<Monitor size={18} aria-hidden="true" />
				</button>
			)}
		/>
	) : null;
	const snapshotControl = cameraAllowed ? (
		<button
			type="button"
			className={toolbarButton}
			aria-label={t("meetingRecorder.cameraCapture")}
			title={t("meetingRecorder.cameraCapture")}
			disabled={!camera || !cameraReady}
			onClick={() => void capture.current?.()}
		>
			<Camera size={18} aria-hidden="true" />
		</button>
	) : null;

	return { stage, cameraControl, screenControl, snapshotControl, finish };
}

function MeetingScreenPreview({ stream, label }: { stream: MediaStream; label: string }) {
	const video = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		const element = video.current;
		if (!element) return;
		element.srcObject = stream;
		return () => {
			element.srcObject = null;
		};
	}, [stream]);
	return <video ref={video} autoPlay muted playsInline aria-label={label} />;
}

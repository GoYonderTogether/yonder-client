import { recordMeetingClip } from "../../app/use-meeting-screen-capture.ts";
import type { PhotoRotation } from "./camera-orientation.ts";

// The phone uses object-fit:cover. Work in source coordinates, including the
// portion of a landscape sensor that isn't visible in a portrait finder.
export function viewfinderFrame(video: HTMLVideoElement, zoom: number, cover: boolean) {
	const { videoWidth: width, videoHeight: height, clientWidth, clientHeight } = video;
	const ratio = cover && clientWidth && clientHeight ? clientWidth / clientHeight : width / height;
	const w = Math.min(width, height * ratio) / zoom;
	const h = Math.min(height, width / ratio) / zoom;
	return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

type FocusCapabilities = { focusMode?: string[] };

export function enableContinuousFocus(track: MediaStreamTrack) {
	const modes = (track.getCapabilities?.() as FocusCapabilities | undefined)?.focusMode;
	if (modes?.includes("continuous") && track.applyConstraints) {
		void track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
	}
}

export async function requestCameraFocus(
	video: HTMLVideoElement,
	track: MediaStreamTrack,
	zoom: number,
	x: number,
	y: number,
	cover = true,
) {
	const supported = navigator.mediaDevices?.getSupportedConstraints?.() as { pointsOfInterest?: boolean } | undefined;
	if (!supported?.pointsOfInterest || !track.applyConstraints || !video.videoWidth || !video.videoHeight) return false;
	if (!cover && video.clientWidth && video.clientHeight) {
		// The desktop preview is letterboxed. Ignore taps outside the displayed sensor frame.
		const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
		x = 0.5 + ((x - 0.5) * video.clientWidth) / (scale * video.videoWidth);
		y = 0.5 + ((y - 0.5) * video.clientHeight) / (scale * video.videoHeight);
		if (x < 0 || x > 1 || y < 0 || y > 1) return false;
	}
	const frame = viewfinderFrame(video, zoom, cover);
	const point = { x: (frame.x + x * frame.w) / video.videoWidth, y: (frame.y + y * frame.h) / video.videoHeight };
	const modes = (track.getCapabilities?.() as FocusCapabilities | undefined)?.focusMode;
	if (modes && !modes.includes("single-shot") && !modes.includes("continuous")) return false;
	const focusMode = modes?.includes("continuous")
		? "continuous"
		: modes?.includes("single-shot")
			? "single-shot"
			: undefined;
	const prior = track.getConstraints?.() ?? {};
	const focus = { pointsOfInterest: [point], ...(focusMode ? { focusMode } : {}) } as MediaTrackConstraintSet;
	await track.applyConstraints({
		...prior,
		advanced: [
			...(prior.advanced ?? []).filter((item) => !("pointsOfInterest" in item) && !("focusMode" in item)),
			focus,
		],
	});
	// Advanced constraints can be silently skipped. Never confirm a focus point
	// when the track reports no active point or the lens remains in manual mode.
	const settings = track.getSettings?.() as { pointsOfInterest?: unknown[]; focusMode?: string } | undefined;
	return settings?.pointsOfInterest?.length !== 0 && settings?.focusMode !== "manual" && settings?.focusMode !== "none";
}

export function cameraCanvas(video: HTMLVideoElement, zoom: number, cover: boolean, rotation: PhotoRotation = 0) {
	const { x, y, w, h } = viewfinderFrame(video, zoom, cover);
	const canvas = document.createElement("canvas");
	const scale = Math.min(1, 1920 / Math.max(w, h));
	const width = Math.max(1, Math.round(w * scale));
	const height = Math.max(1, Math.round(h * scale));
	const sideways = Math.abs(rotation) === 90;
	canvas.width = sideways ? height : width;
	canvas.height = sideways ? width : height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("camera_canvas_unavailable");
	if (rotation) {
		context.translate(canvas.width / 2, canvas.height / 2);
		context.rotate((rotation * Math.PI) / 180);
		context.translate(-width / 2, -height / 2);
	}
	const draw = () => context.drawImage(video, x, y, w, h, 0, 0, width, height);
	draw();
	return { canvas, draw };
}

// A recording must use the same crop shown in the finder. Never stop the
// original camera when the short-lived cropped stream is released.
export function recordCameraClip(video: HTMLVideoElement, stream: MediaStream, zoom: number) {
	if (zoom === 1) return recordMeetingClip(stream);
	const { canvas, draw } = cameraCanvas(video, zoom, true);
	const cropped = canvas.captureStream(24);
	const source = stream.getVideoTracks()[0];
	const interval = window.setInterval(() => {
		if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) draw();
	}, 1000 / 24);
	const stop = () => {
		for (const track of cropped.getTracks()) track.stop();
	};
	function release() {
		window.clearInterval(interval);
		source?.removeEventListener("ended", stop);
		stop();
	}
	try {
		const clip = recordMeetingClip(cropped);
		source?.addEventListener("ended", stop, { once: true });
		clip.recorder.addEventListener("stop", release, { once: true });
		return clip;
	} catch (error) {
		release();
		throw error;
	}
}

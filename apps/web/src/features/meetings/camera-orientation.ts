// Some mobile browsers (notably WebKit) require a user gesture for motion permission.
// Ask before any asynchronous source registration, without making it a camera requirement.
export async function requestPhotoOrientation() {
	if (!window.screen.orientation?.type) return;
	const sensor = window.DeviceOrientationEvent as { requestPermission?: () => Promise<string> } | undefined;
	try {
		await sensor?.requestPermission?.();
	} catch {
		// A denied or unavailable sensor leaves the camera's orientation unchanged.
	}
}

export type PhotoRotation = 0 | 90 | 180 | -90;

function physicalAngle({ beta, gamma }: DeviceOrientationEvent) {
	if (beta === null || gamma === null || !(Math.abs(beta) <= 180 && Math.abs(gamma) <= 90)) return;
	// Device Orientation's Z-X'-Y'' matrix, last row. Project world up onto
	// the device plane; yaw (and therefore compass permission) is irrelevant.
	const rad = Math.PI / 180;
	const x = -Math.cos(beta * rad) * Math.sin(gamma * rad);
	const y = Math.sin(beta * rad);
	// Reject near-flat devices and diagonal holds between two orientations.
	if (Math.max(Math.abs(x), Math.abs(y)) < 0.6) return;
	if (Math.abs(x) > Math.abs(y) * 1.5) return x > 0 ? 90 : 270;
	if (Math.abs(y) > Math.abs(x) * 1.5) return y > 0 ? 0 : 180;
}

export function watchPhotoOrientation(facing: string | undefined) {
	const screen = window.screen.orientation;
	if (!screen?.type || (facing !== "environment" && facing !== "user")) return;
	let angle: number | undefined;
	let screenAngle = screen.angle;
	let since = 0;
	// Orientation events may only fire on significant changes. Keep a settled
	// pose while this finder stays active, never across an interruption.
	function reset() {
		angle = undefined;
	}
	function sample(event: DeviceOrientationEvent) {
		const next = physicalAngle(event);
		if (next !== angle || screenAngle !== screen.angle) since = performance.now();
		angle = next;
		screenAngle = screen.angle;
	}
	const controller = new AbortController();
	const { signal } = controller;
	window.addEventListener("deviceorientation", sample, { signal });
	window.addEventListener("blur", reset, { signal });
	window.addEventListener("focus", reset, { signal });
	document.addEventListener("visibilitychange", reset, { signal });
	screen.addEventListener?.("change", reset, { signal });
	return {
		stop: () => {
			controller.abort();
			reset();
		},
		rotation(video: HTMLVideoElement): PhotoRotation {
			if (document.hidden || angle === undefined || screen.angle !== screenAngle || performance.now() - since < 150)
				return 0;
			// The browser normally delivers screen-aligned frames. A different axis
			// could already be corrected by the camera, or be mid-transition.
			const { videoWidth: w, videoHeight: h } = video;
			if (w === h || w > h !== screen.type.startsWith("landscape")) return 0;
			const delta = (angle - screenAngle + 360) % 360;
			if (delta === 180) return 180;
			// Front-facing pixels are unmirrored, so their horizontal axis is reversed.
			if (delta === 90) return facing === "user" ? 90 : -90;
			if (delta === 270) return facing === "user" ? -90 : 90;
			return 0;
		},
	};
}

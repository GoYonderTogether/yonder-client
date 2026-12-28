// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { requestPhotoOrientation, watchPhotoOrientation } from "./camera-orientation.ts";
import { cameraCanvas } from "./meeting-camera-frame.ts";

const portrait = { videoWidth: 640, videoHeight: 960 } as HTMLVideoElement;
const landscape = { videoWidth: 960, videoHeight: 640 } as HTMLVideoElement;
function setup(angle = 0) {
	const orientation = { angle, type: angle % 180 ? "landscape-primary" : "portrait-primary" };
	vi.stubGlobal("screen", { orientation });
	vi.useFakeTimers({ toFake: ["performance"] });
	return orientation;
}

function sample(beta: number | null, gamma: number | null) {
	window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta, gamma }));
}
function hold(beta: number | null, gamma: number | null) {
	sample(beta, gamma);
	vi.advanceTimersByTime(200);
	sample(beta, gamma);
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test("portrait lock corrects a settled sideways or inverted device, with opposite front lens handling", () => {
	setup();
	const rear = watchPhotoOrientation("environment");
	const front = watchPhotoOrientation("user");
	const rotations = () => [rear?.rotation(portrait), front?.rotation(portrait)];
	hold(85, 1);
	expect(rotations()).toEqual([0, 0]);
	hold(0, -86);
	expect(rotations()).toEqual([-90, 90]);
	hold(1, 88);
	expect(rotations()).toEqual([90, -90]);
	hold(-82, 0);
	expect(rotations()).toEqual([180, 180]);
	front?.stop();
	rear?.stop();
});

test("already rotated screens, corrected streams and orientation transitions do not rotate twice", () => {
	const screen = setup(90);
	const rear = watchPhotoOrientation("environment");
	hold(0, -85);
	expect(rear?.rotation(landscape)).toBe(0);
	hold(0, 85);
	expect(rear?.rotation(landscape)).toBe(180);
	screen.angle = 0;
	screen.type = "portrait-primary";
	expect(rear?.rotation(portrait)).toBe(0);
	hold(0, 85);
	expect(rear?.rotation(landscape)).toBe(0);
	expect(rear?.rotation(portrait)).toBe(90);
	screen.angle = 180;
	hold(-88, 0);
	expect(rear?.rotation(portrait)).toBe(0);
	rear?.stop();
});

test("a single stable reading remains valid until the camera loses visibility or focus", () => {
	setup();
	const rear = watchPhotoOrientation("environment");
	sample(0, -86);
	vi.advanceTimersByTime(120);
	expect(rear?.rotation(portrait)).toBe(0);
	vi.advanceTimersByTime(30_000);
	expect(rear?.rotation(portrait)).toBe(-90);
	window.dispatchEvent(new Event("blur"));
	expect(rear?.rotation(portrait)).toBe(0);
	window.dispatchEvent(new Event("focus"));
	hold(0, 86);
	expect(rear?.rotation(portrait)).toBe(90);
	document.dispatchEvent(new Event("visibilitychange"));
	expect(rear?.rotation(portrait)).toBe(0);
	rear?.stop();
});

test("flat, diagonal and unavailable gravity never reuse an earlier pose", () => {
	setup();
	expect(watchPhotoOrientation(undefined)).toBeUndefined();
	const rear = watchPhotoOrientation("environment");
	hold(0, -85);
	sample(0, 80);
	expect(rear?.rotation(portrait)).toBe(0);
	hold(0, 80);
	expect(rear?.rotation(portrait)).toBe(90);
	hold(6, 8);
	expect(rear?.rotation(portrait)).toBe(0);
	hold(45, 88);
	expect(rear?.rotation(portrait)).toBe(0);
	hold(null, null);
	expect(rear?.rotation(portrait)).toBe(0);
	rear?.stop();
	hold(0, 86);
	expect(rear?.rotation(portrait)).toBe(0);
});

test("unavailable and denied motion permission leave camera opening possible", async () => {
	setup();
	const requestPermission = vi.fn().mockRejectedValueOnce(new DOMException("denied")).mockResolvedValueOnce("denied");
	vi.stubGlobal("DeviceOrientationEvent", { requestPermission });
	await requestPhotoOrientation();
	await requestPhotoOrientation();
	vi.stubGlobal("screen", {});
	await requestPhotoOrientation();
	expect(requestPermission).toHaveBeenCalledTimes(2);
});

test("the zoomed crop rotates once; unconfigured video and screenshot draws keep their original axes", () => {
	const context = { drawImage: vi.fn(), rotate: vi.fn(), translate: vi.fn() };
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
	const photo = cameraCanvas(portrait, 2, true, -90);
	expect([photo.canvas.width, photo.canvas.height]).toEqual([480, 320]);
	expect(context.rotate).toHaveBeenCalledWith(-Math.PI / 2);
	expect(context.drawImage).toHaveBeenCalledWith(portrait, 160, 240, 320, 480, 0, 0, 320, 480);
	const clip = cameraCanvas(portrait, 2, true);
	clip.draw();
	expect([clip.canvas.width, clip.canvas.height]).toEqual([320, 480]);
	const snapshot = cameraCanvas(landscape, 1, false);
	expect([snapshot.canvas.width, snapshot.canvas.height]).toEqual([960, 640]);
	expect(context.rotate).toHaveBeenCalledTimes(1);
});

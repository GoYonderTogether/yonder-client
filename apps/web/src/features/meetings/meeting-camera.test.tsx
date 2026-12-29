// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MeetingCamera } from "./meeting-camera.tsx";
import { enableContinuousFocus, requestCameraFocus } from "./meeting-camera-frame.ts";

const originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

afterEach(() => {
	if (originalMediaDevices) Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
	else Reflect.deleteProperty(navigator, "mediaDevices");
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const i18n = createI18n("en");

test("the camera requests only video, timestamps consecutive JPEGs, enforces the cap, and stops only its stream", async () => {
	const stop = vi.fn();
	const camera = {
		stop,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({ deviceId: "only-camera" }),
		getCapabilities: () => ({}),
	};
	const getUserMedia = vi.fn(async () => ({
		getTracks: () => [camera],
		getVideoTracks: () => [camera],
	}));
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia, enumerateDevices: async () => [{ kind: "videoinput", deviceId: "only-camera" }] },
	});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(320);
	vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(240);
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		drawImage: vi.fn(),
	} as unknown as CanvasRenderingContext2D);
	const jpeg = new Blob(["photo frame"], { type: "image/jpeg" });
	vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(jpeg));
	const onPhoto = vi.fn(async (image: Promise<Blob>) => expect(await image).toBe(jpeg));
	const onClose = vi.fn();
	const panel = (elapsedMs: number, photoLimitReached = false) => (
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={elapsedMs} photoLimitReached={photoLimitReached} onClose={onClose} onPhoto={onPhoto} />
		</I18nextProvider>
	);
	const view = render(panel(1234));
	const shutter = screen.getByRole("button", { name: "Take photo" });
	await waitFor(() => expect(shutter).toBeEnabled());
	expect(getUserMedia).toHaveBeenCalledWith({ audio: false, video: { facingMode: { ideal: "environment" } } });
	expect(screen.queryByRole("button", { name: "Switch camera" })).not.toBeInTheDocument();
	expect(screen.queryByRole("slider", { name: "Camera zoom" })).not.toBeInTheDocument();
	fireEvent.click(shutter);
	await waitFor(() => expect(shutter).toBeEnabled());
	expect(onPhoto).toHaveBeenNthCalledWith(1, expect.any(Promise), 1234);
	view.rerender(panel(2456));
	fireEvent.click(shutter);
	await waitFor(() => expect(shutter).toBeEnabled());
	expect(onPhoto).toHaveBeenNthCalledWith(2, expect.any(Promise), 2456);
	expect(getUserMedia).toHaveBeenCalledOnce();
	expect(onClose).not.toHaveBeenCalled();
	expect(stop).not.toHaveBeenCalled();
	view.rerender(panel(3000, true));
	expect(shutter).toBeDisabled();
	fireEvent.click(shutter);
	expect(onPhoto).toHaveBeenCalledTimes(2);
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	expect(onClose).toHaveBeenCalledOnce();
	view.unmount();
	expect(stop).toHaveBeenCalledOnce();
});

test("denied camera access leaves an honest closeable fallback without taking photos", async () => {
	const getUserMedia = vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError"));
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
	const onPhoto = vi.fn();
	const onClose = vi.fn();
	render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={0} photoLimitReached={false} onClose={onClose} onPhoto={onPhoto} />
		</I18nextProvider>,
	);
	expect(await screen.findByText("Camera access is off. Your audio recording is still running.")).toBeVisible();
	expect(screen.getByRole("button", { name: "Take photo" })).toBeDisabled();
	fireEvent.click(screen.getByRole("button", { name: "Close" }));
	expect(onClose).toHaveBeenCalledOnce();
	expect(onPhoto).not.toHaveBeenCalled();
});

test("camera switch requests the opposite facing, restores the previous side on false success, and uses only supported focal buttons", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	let zoom = 1;
	const applyConstraints = vi.fn(async () => {
		zoom = 2;
	});
	const track = (id: string, facingMode: string) => ({
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({ deviceId: id, facingMode, zoom }),
		getCapabilities: () => ({ zoom: { min: 1, max: 2, step: 0.5 } }),
		applyConstraints,
	});
	const back = track("rear-camera", "environment");
	const mistaken = track("rear-camera", "environment");
	const restored = track("rear-camera", "environment");
	const front = track("front-camera", "user");
	const candidates = [back, mistaken, restored, front];
	const getUserMedia = vi.fn(async () => {
		const camera = candidates.shift();
		return { getTracks: () => [camera], getVideoTracks: () => [camera] };
	});
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: {
			getUserMedia,
			enumerateDevices: async () =>
				["rear-camera", "front-camera"].map((deviceId) => ({ kind: "videoinput", deviceId })),
		},
	});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	const pause = vi.fn(async () => {});
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera
				elapsedMs={8123}
				photoLimitReached={false}
				onClose={vi.fn()}
				onPhoto={vi.fn()}
				onTogglePause={pause}
			/>
		</I18nextProvider>,
	);
	expect(screen.getByLabelText("Recording duration")).toHaveTextContent("00:00:08");
	fireEvent.click(screen.getByRole("button", { name: "Pause recording" }));
	expect(pause).toHaveBeenCalledOnce();
	const switcher = await screen.findByRole("button", { name: "Switch camera" });
	expect(screen.queryByRole("button", { name: "0.5×" })).toBeNull();
	expect(screen.queryByRole("slider")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "2×" }));
	await waitFor(() => expect(screen.getByRole("button", { name: "2×" })).toHaveAttribute("aria-pressed", "true"));
	expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ zoom: 2 }] });
	const lens = view.container.querySelector("video");
	if (!lens) throw new Error("camera missing");
	const touches = (distance: number) => [
		{ clientX: 0, clientY: 0 },
		{ clientX: distance, clientY: 0 },
	];
	fireEvent.touchStart(lens, { touches: touches(100) });
	fireEvent.touchMove(lens, { touches: touches(75) });
	fireEvent.touchEnd(lens, { touches: [] });
	await waitFor(() => expect(applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ zoom: 1.5 }] }));
	await waitFor(() => expect(switcher).toBeEnabled());
	fireEvent.click(switcher);
	await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(3));
	expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: false, video: { facingMode: { exact: "user" } } });
	expect(getUserMedia).toHaveBeenNthCalledWith(3, { audio: false, video: { facingMode: { exact: "environment" } } });
	expect(back.stop).toHaveBeenCalledOnce();
	expect(mistaken.stop).toHaveBeenCalledOnce();
	await waitFor(() => expect(switcher).toBeEnabled());
	fireEvent.click(switcher);
	await waitFor(() => expect(switcher).toBeEnabled());
	expect(getUserMedia).toHaveBeenNthCalledWith(4, { audio: false, video: { facingMode: { exact: "user" } } });
	expect(restored.stop).toHaveBeenCalledOnce();
	expect(front.stop).not.toHaveBeenCalled();
	view.unmount();
	expect(front.stop).toHaveBeenCalledOnce();
});

test("desktop cycles exact device IDs even if both cameras report the same facing", async () => {
	const track = (deviceId: string) => ({
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({ deviceId, facingMode: "user" }),
		getCapabilities: () => ({}),
	});
	const first = track("built-in");
	const second = track("external");
	const candidates = [first, second];
	const getUserMedia = vi.fn(async () => {
		const camera = candidates.shift();
		return { getTracks: () => [camera], getVideoTracks: () => [camera] };
	});
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: {
			getUserMedia,
			enumerateDevices: async () => ["built-in", "external"].map((deviceId) => ({ kind: "videoinput", deviceId })),
		},
	});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={0} photoLimitReached={false} onClose={vi.fn()} onPhoto={vi.fn()} />
		</I18nextProvider>,
	);
	const switcher = await screen.findByRole("button", { name: "Switch camera" });
	fireEvent.click(switcher);
	await waitFor(() => expect(switcher).toBeEnabled());
	expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: { deviceId: { exact: "external" } } });
	expect(first.stop).toHaveBeenCalledOnce();
	expect(second.stop).not.toHaveBeenCalled();
	view.unmount();
	expect(second.stop).toHaveBeenCalledOnce();
});

test("an inactive window waits for a deliberate retry and device enumeration never blocks the shutter", async () => {
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
	const camera = {
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({}),
	};
	const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [camera], getVideoTracks: () => [camera] });
	const enumerateDevices = vi.fn(() => new Promise<MediaDeviceInfo[]>(() => {}));
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia, enumerateDevices } });
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={0} photoLimitReached={false} onClose={vi.fn()} onPhoto={vi.fn()} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("status")).toHaveTextContent("Return to this window");
	focus.mockReturnValue(true);
	fireEvent.focus(window);
	expect(getUserMedia).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(() => expect(screen.getByRole("button", { name: "Take photo" })).toBeEnabled());
	expect(getUserMedia).toHaveBeenCalledOnce();
	expect(enumerateDevices).toHaveBeenCalledOnce();
});

test("a stuck camera can be retried and its late stream cannot replace the new one", async () => {
	vi.useFakeTimers();
	let resolveLateStream!: (stream: MediaStream) => void;
	const pending = new Promise<MediaStream>((resolve) => {
		resolveLateStream = resolve;
	});
	const oldStop = vi.fn();
	const fresh = {
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({ deviceId: "active-camera" }),
	};
	const usable = { getVideoTracks: () => [fresh], getTracks: () => [fresh] };
	const getUserMedia = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(usable);
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={0} photoLimitReached={false} onClose={vi.fn()} onPhoto={vi.fn()} />
		</I18nextProvider>,
	);
	const shutter = screen.getByRole("button", { name: "Take photo" });
	expect(shutter).toBeDisabled();
	await act(async () => {
		await vi.advanceTimersByTimeAsync(12001);
	});
	const feedback = view.container.querySelector(".meeting-camera p");
	const retry = feedback?.querySelector("button");
	if (!retry) throw new Error("missing retry button");
	expect(feedback).toHaveTextContent("Camera is unavailable");
	await act(async () => {
		fireEvent.click(retry);
	});
	expect(shutter).toBeEnabled();
	await act(async () => {
		resolveLateStream({ getTracks: () => [{ stop: oldStop }] } as unknown as MediaStream);
	});
	expect(oldStop).toHaveBeenCalledOnce();
	expect(fresh.stop).not.toHaveBeenCalled();
	expect(view.container.querySelector("video")?.srcObject).toBe(usable);
	expect(shutter).toBeEnabled();
	view.unmount();
	expect(fresh.stop).toHaveBeenCalledOnce();
});

test("phone digital zoom crops the actual JPEG and a tap addresses the same sensor region without focusing on drag", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
	const applyConstraints = vi.fn().mockResolvedValue(undefined);
	const camera = {
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		getSettings: () => ({ facingMode: "environment" }),
		getCapabilities: () => ({ focusMode: ["single-shot"] }),
		applyConstraints,
	};
	const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [camera], getVideoTracks: () => [camera] });
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia, getSupportedConstraints: () => ({ pointsOfInterest: true }) },
	});
	vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
	vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1600);
	vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(800);
	const drawImage = vi.fn();
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
		drawImage,
	} as unknown as CanvasRenderingContext2D);
	vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["test"])));
	const onPhoto = vi.fn(async (image: Promise<Blob>) => {
		await image;
	});
	const view = render(
		<I18nextProvider i18n={i18n}>
			<MeetingCamera elapsedMs={123} photoLimitReached={false} onClose={vi.fn()} onPhoto={onPhoto} />
		</I18nextProvider>,
	);
	const zoom = await screen.findByRole("button", { name: "2×" });
	fireEvent.click(zoom);
	const lens = view.container.querySelector("video");
	if (!lens?.parentElement) throw new Error("missing viewfinder");
	Object.defineProperties(lens, { clientWidth: { value: 300 }, clientHeight: { value: 600 } });
	vi.spyOn(lens.parentElement, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 600));
	expect(lens).toHaveStyle("transform:scale(2)");
	const touch = { isPrimary: true, button: 0, clientX: 75, clientY: 300 };
	fireEvent.pointerDown(lens, touch);
	fireEvent.pointerUp(lens, { ...touch, clientX: 145 });
	expect(applyConstraints).not.toHaveBeenCalled();
	fireEvent.pointerDown(lens, touch);
	fireEvent.pointerUp(lens, touch);
	await waitFor(() =>
		expect(applyConstraints).toHaveBeenCalledWith({
			advanced: [{ focusMode: "single-shot", pointsOfInterest: [{ x: 0.46875, y: 0.5 }] }],
		}),
	);
	await waitFor(() => expect(view.container.querySelector(".meeting-camera-focus")).toBeVisible());
	fireEvent.click(screen.getByRole("button", { name: "Take photo" }));
	await waitFor(() => expect(onPhoto).toHaveBeenCalledOnce());
	expect(drawImage).toHaveBeenCalledWith(lens, 700, 200, 200, 400, 0, 0, 200, 400);
	expect(getUserMedia).toHaveBeenCalledOnce();
});

test("a camera that silently skips optional focus constraints does not confirm a tap", async () => {
	const video = document.createElement("video");
	Object.defineProperties(video, { videoWidth: { value: 800 }, videoHeight: { value: 600 } });
	const applyConstraints = vi.fn().mockResolvedValue(undefined);
	const track = {
		applyConstraints,
		getSettings: () => ({ pointsOfInterest: [], focusMode: "manual" }),
		getCapabilities: () => ({ focusMode: ["single-shot"] }),
	} as unknown as MediaStreamTrack;
	const supported = { pointsOfInterest: false };
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getSupportedConstraints: () => supported },
	});
	expect(await requestCameraFocus(video, track, 1, 0.2, 0.3)).toBe(false);
	expect(applyConstraints).not.toHaveBeenCalled();
	supported.pointsOfInterest = true;
	expect(await requestCameraFocus(video, track, 1, 0.2, 0.3)).toBe(false);
	expect(applyConstraints).toHaveBeenCalledOnce();
});

test("continuous autofocus remains on after a desktop tap and ignores letterbox bars", async () => {
	const video = document.createElement("video");
	Object.defineProperties(video, {
		videoWidth: { value: 800 },
		videoHeight: { value: 600 },
		clientWidth: { value: 1000 },
		clientHeight: { value: 600 },
	});
	const applyConstraints = vi.fn().mockResolvedValue(undefined);
	const track = {
		applyConstraints,
		getSettings: () => ({ pointsOfInterest: [{ x: 0.25, y: 0.5 }], focusMode: "continuous" }),
		getCapabilities: () => ({ focusMode: ["single-shot", "continuous"] }),
		getConstraints: () => ({ advanced: [{ zoom: 2 }, { focusMode: "continuous" }] }),
	} as unknown as MediaStreamTrack;
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getSupportedConstraints: () => ({ pointsOfInterest: true }) },
	});
	enableContinuousFocus(track);
	expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ focusMode: "continuous" }] });
	expect(await requestCameraFocus(video, track, 1, 0.05, 0.5, false)).toBe(false);
	expect(applyConstraints).toHaveBeenCalledOnce();
	expect(await requestCameraFocus(video, track, 1, 0.3, 0.5, false)).toBe(true);
	expect(applyConstraints).toHaveBeenLastCalledWith({
		advanced: [{ zoom: 2 }, { focusMode: "continuous", pointsOfInterest: [{ x: 0.25, y: 0.5 }] }],
	});
});

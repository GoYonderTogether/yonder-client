// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import * as native from "../lib/mac-meeting-screen.ts";
import * as bridge from "../lib/meeting-recorder.ts";
import * as platform from "../lib/platform.ts";
import { recordMeetingClip, useMeetingScreenCapture } from "./use-meeting-screen-capture.ts";

function deferredChange() {
	let resolve!: (value: boolean) => void;
	const promise = new Promise<boolean>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

class Track extends EventTarget {
	label = "Screen";
	readyState = "live";
	stop = vi.fn();
}

class Recorder extends EventTarget {
	static isTypeSupported() {
		return true;
	}

	state = "inactive";
	mimeType = "video/webm;codecs=vp8";
	start() {
		this.state = "recording";
	}
	stop() {
		this.state = "inactive";
		this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["screen recording"]) }));
		this.dispatchEvent(new Event("stop"));
	}
}

const preferences = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	if (preferences) Object.defineProperty(navigator, "mediaDevices", preferences);
	else Reflect.deleteProperty(navigator, "mediaDevices");
});

test("captures each selected local screen once, preserves a failed upload, and waits for both before finishing", async () => {
	const tracks = [new Track(), new Track()];
	const getDisplayMedia = vi.fn(async () => {
		const track = tracks[getDisplayMedia.mock.calls.length - 1];
		return { getVideoTracks: () => [track], getTracks: () => [track] };
	});
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
	vi.stubGlobal("MediaRecorder", Recorder);
	const onClip = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
	const { result } = renderHook(() => useMeetingScreenCapture(onClip));
	expect(result.current.supported).toBe(true);
	await act(async () => {
		await result.current.add();
		await result.current.add();
	});
	expect(getDisplayMedia.mock.calls).toEqual([[{ video: true, audio: false }], [{ video: true, audio: false }]]);
	expect(result.current.sources.map(({ phase }) => phase)).toEqual(["preview", "preview"]);
	expect(onClip).not.toHaveBeenCalled();
	act(() => result.current.start("1"));
	expect(result.current.sources.map(({ phase }) => phase)).toEqual(["recording", "preview"]);
	act(() => result.current.start("2"));
	expect(result.current.sources.map(({ phase }) => phase)).toEqual(["recording", "recording"]);
	await act(async () => {
		await expect(result.current.stop("1")).rejects.toThrow("offline");
	});
	expect(result.current.sources.map(({ phase }) => phase)).toEqual(["failed", "recording"]);
	expect(tracks[1]?.stop).not.toHaveBeenCalled();
	await act(async () => result.current.finish());
	expect(result.current.sources).toEqual([]);
	expect(onClip).toHaveBeenCalledTimes(3);
	expect(onClip.mock.calls[0]?.[0]).toBe(onClip.mock.calls[1]?.[0]);
	for (const [blob, info] of onClip.mock.calls) {
		expect(blob.type).toBe("video/webm");
		expect(info.contentType).toBe("video/webm");
		expect(info.durationMs).toBeGreaterThan(0);
	}
	for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
});

test.each([
	["AbortError", undefined],
	["NotAllowedError", "screenDenied"],
	["NotReadableError", "screenInterrupted"],
	["NotSupportedError", "screenUnsupported"],
] as const)("classifies %s without attempting to record or switching sources", async (code, message) => {
	const getDisplayMedia = vi.fn().mockRejectedValue(new DOMException("", code));
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
	vi.stubGlobal("MediaRecorder", Recorder);
	const save = vi.fn();
	const { result } = renderHook(() => useMeetingScreenCapture(save));
	await act(async () => {
		await result.current.add();
	});
	expect(result.current.sources).toEqual([]);
	expect(result.current.selecting).toBe(false);
	expect(result.current.error).toEqual(message);
	expect(getDisplayMedia).toHaveBeenCalledOnce();
	expect(save).not.toHaveBeenCalled();
});

test("an OS-ended stream saves once and a late selection cannot reopen a closed session", async () => {
	const track = new Track();
	const late = new Track();
	const media = (video: Track) => ({ getVideoTracks: () => [video], getTracks: () => [video] });
	let resolvePick!: (stream: ReturnType<typeof media>) => void;
	const pick = new Promise<ReturnType<typeof media>>((resolve) => {
		resolvePick = resolve;
	});
	const getDisplayMedia = vi.fn().mockResolvedValueOnce(media(track)).mockReturnValueOnce(pick);
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia } });
	vi.stubGlobal("MediaRecorder", Recorder);
	const save = vi.fn();
	const { result } = renderHook(() => useMeetingScreenCapture(save));
	await act(async () => {
		await result.current.add();
	});
	await act(async () => {
		result.current.start("1");
		const adding = result.current.add();
		track.dispatchEvent(new Event("ended"));
		await result.current.finish();
		resolvePick(media(late));
		await adding;
	});
	expect(result.current.sources).toHaveLength(0);
	expect(late.stop).toHaveBeenCalledOnce();
	expect(save).toHaveBeenCalledOnce();
});

async function openNativeScreen() {
	vi.stubGlobal("MediaRecorder", Recorder);
	const track = new Track();
	vi.spyOn(platform, "isMacDesktopShell").mockReturnValue(true);
	vi.spyOn(native, "macMeetingScreen").mockResolvedValue({ getVideoTracks: () => [track] } as unknown as MediaStream);
	vi.spyOn(native, "macScreenToken").mockReturnValue("selected");
	const invoke = vi.spyOn(bridge, "invokeMeetingRecorder").mockResolvedValue(true);
	const save = vi.fn().mockResolvedValue(undefined);
	const photo = vi.fn().mockResolvedValue(undefined);
	const { result, rerender } = renderHook((limit: boolean) => useMeetingScreenCapture(save, photo, limit), {
		initialProps: false,
	});
	await act(async () => {
		await result.current.add();
	});
	return { result, rerender, invoke, save, photo };
}

test("only explicit confirmed auto-capture saves images, reports failure and stops on the photo limit", async () => {
	const { result, invoke, photo, rerender } = await openNativeScreen();
	vi.useFakeTimers();
	await act(async () => vi.advanceTimersByTimeAsync(3000).then(() => {}));
	expect(invoke).not.toHaveBeenCalled();
	const change = deferredChange();
	invoke.mockReturnValueOnce(change.promise);
	act(() => {
		result.current.toggleAutoCapture("1");
		result.current.toggleAutoCapture("1");
	});
	expect(invoke).toHaveBeenCalledOnce();
	expect(result.current.sources[0]?.autoCapture).toBe(false);
	await act(async () => {
		change.resolve(true);
	});
	expect(result.current.sources[0]?.autoCapture).toBe(true);
	invoke.mockResolvedValueOnce([42]);
	photo.mockRejectedValueOnce(new Error("storage"));
	await act(async () => {
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(photo).toHaveBeenCalledOnce();
	expect(result.current.error).toBe("snapshotFailed");
	invoke.mockRejectedValueOnce(new Error("denied"));
	await act(async () => {
		result.current.toggleAutoCapture("1");
	});
	expect(result.current.error).toBe("autoCaptureFailed");
	expect(result.current.sources[0]?.autoCapture).toBe(true);
	await act(async () => {
		rerender(true);
	});
	expect(invoke).toHaveBeenLastCalledWith("screen_set_auto_capture", { token: "selected", enabled: false });
	expect(result.current.sources[0]?.autoCapture).toBe(false);
	await act(async () => {
		await vi.advanceTimersByTimeAsync(3000);
	});
	expect(photo).toHaveBeenCalledOnce();
});

test("native start can be retried, and ending during its acknowledgement still saves once", async () => {
	const { result, invoke, save } = await openNativeScreen();
	invoke.mockResolvedValueOnce(false);
	await act(async () => {
		result.current.start("1");
	});
	expect(result.current.sources[0]?.phase).toBe("preview");
	expect(result.current.error).toBe("screenStartFailed");
	const change = deferredChange();
	invoke
		.mockReturnValueOnce(change.promise)
		.mockResolvedValueOnce({ clipToken: "clip", durationMs: 300, contentType: "video/mp4" })
		.mockResolvedValueOnce([1, 2, 3]);
	act(() => {
		result.current.start("1");
	});
	expect(result.current.sources[0]?.phase).toBe("preview");
	await act(async () => {
		const finish = result.current.finish();
		change.resolve(true);
		await finish;
	});
	expect(save).toHaveBeenCalledOnce();
	expect(result.current.sources).toEqual([]);
});

test("falls back when a WebView advertises a codec it cannot start for this stream", async () => {
	const attempts: string[] = [];
	class PartialRecorder extends Recorder {
		constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
			super();
			this.mimeType = options?.mimeType ?? "video/mp4";
			attempts.push(this.mimeType);
		}
		override start() {
			if (this.mimeType !== "video/mp4") throw new DOMException("unsupported", "NotSupportedError");
			super.start();
		}
	}
	vi.stubGlobal("MediaRecorder", PartialRecorder);
	const { recorder, clip } = recordMeetingClip({} as MediaStream);
	recorder.stop();
	expect((await clip).contentType).toBe("video/mp4");
	expect(attempts.at(-1)).toBe("video/mp4");
});

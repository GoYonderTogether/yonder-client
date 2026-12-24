// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useMeetingScreenCapture } from "./use-meeting-screen-capture.ts";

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

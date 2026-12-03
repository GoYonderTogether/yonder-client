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
	act(() => result.current.start());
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

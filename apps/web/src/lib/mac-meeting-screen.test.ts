// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { macMeetingScreen } from "./mac-meeting-screen.ts";
import { invokeMeetingRecorder } from "./meeting-recorder.ts";

vi.mock("./meeting-recorder.ts", () => ({ invokeMeetingRecorder: vi.fn() }));

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.mocked(invokeMeetingRecorder).mockReset();
});

function setup() {
	vi.useFakeTimers();
	const track = Object.assign(new EventTarget(), { stop: vi.fn() });
	const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
	const drawImage = vi.fn();
	const canvas = Object.assign(document.createElement("canvas"), {
		getContext: () => ({ drawImage }),
		captureStream: () => stream,
	});
	vi.spyOn(document, "createElement").mockReturnValue(canvas);
	vi.stubGlobal(
		"createImageBitmap",
		vi.fn(async () => ({ width: 800, height: 600, close: vi.fn() })),
	);
	const invoke = vi.mocked(invokeMeetingRecorder).mockResolvedValue(undefined);
	return { track, drawImage, invoke, controller: new AbortController() };
}

test("one native picker supplies the first frame, binary updates and a held frame until the OS ends sharing", async () => {
	const { track, drawImage, invoke, controller } = setup();
	invoke
		.mockResolvedValueOnce([1])
		.mockResolvedValueOnce(new Uint8Array([2]))
		.mockResolvedValueOnce(new ArrayBuffer(0))
		.mockRejectedValueOnce("screen_ended");
	await macMeetingScreen(controller.signal);
	const ended = vi.fn();
	track.addEventListener("ended", ended);
	await vi.advanceTimersByTimeAsync(800);
	expect(drawImage).toHaveBeenCalledTimes(3);
	expect(ended).toHaveBeenCalledTimes(1);
	expect(track.stop).toHaveBeenCalledTimes(1);
	expect(invoke.mock.calls.map(([command]) => command)).toEqual([
		"screen_open",
		"screen_frame",
		"screen_frame",
		"screen_frame",
		"screen_close",
	]);
	expect(new Set(invoke.mock.calls.map(([, args]) => args.token)).size).toBe(1);
});

test("ending the meeting during system selection drops a late first frame", async () => {
	const { controller, drawImage, invoke } = setup();
	invoke.mockResolvedValueOnce([1]);
	const pick = macMeetingScreen(controller.signal);
	controller.abort();
	await expect(pick).rejects.toMatchObject({ name: "AbortError" });
	expect(drawImage).not.toHaveBeenCalled();
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["screen_open", "screen_close"]);
});

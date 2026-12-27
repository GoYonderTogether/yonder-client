// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useMeetingSystemAudio } from "./use-meeting-system-audio.ts";

const { api, start, stop, state, read, remove, closePreview } = vi.hoisted(() => ({
	api: {
		joinLiveMeetingSource: vi.fn(),
		liveMeeting: vi.fn(),
		uploadLiveMeetingSegment: vi.fn(),
		updateLiveMeetingSource: vi.fn(),
	},
	start: vi.fn(),
	stop: vi.fn(),
	state: vi.fn(),
	read: vi.fn(),
	remove: vi.fn(),
	closePreview: vi.fn(),
}));

vi.mock("@yonder/ui-data", () => ({ useApi: () => api }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (s: string) => s }) }));
vi.mock("../lib/platform.ts", () => ({ isDesktopExperience: () => true }));
vi.mock("../features/meetings/meeting-live-scene.ts", () => ({ deviceIdentity: () => "device" }));
vi.mock("../lib/meeting-preview.ts", () => ({ readMeetingPreview: () => closePreview }));
vi.mock("../lib/meeting-recorder.ts", () => ({
	systemAudioSupported: async () => true,
	startSystemAudio: start,
	stopSystemAudio: stop,
	systemAudioState: state,
	readSystemAudio: read,
	removeSystemAudioRecording: remove,
}));

const source = { id: "system", sourceKind: "system_audio", role: "separate_audio", leftAt: null };
const capture = {
	recordingId: "local",
	meetingId: "meeting",
	sourceId: source.id,
	active: true,
	error: null,
	segmentCount: 1,
};
const ended = { ...capture, active: false };
const receipt = { meetingId: "meeting", nextSegmentIndex: 1 };
const props = { ownerId: "owner", meetingId: "meeting", conversationId: "chat", title: "test", enabled: true };

beforeEach(() => {
	vi.useFakeTimers();
	api.joinLiveMeetingSource.mockResolvedValue({ sourceId: source.id, sources: [source] });
	api.liveMeeting.mockResolvedValue({ ...receipt, nextSegmentIndex: 0, recording: true, captureState: "recording" });
	api.uploadLiveMeetingSegment.mockResolvedValue(receipt);
	api.updateLiveMeetingSource.mockResolvedValue({ sources: [{ ...source, leftAt: 2000 }] });
	start.mockResolvedValue(capture);
	state.mockResolvedValue(capture);
	stop.mockResolvedValue(ended);
	read.mockImplementation(async (_: string, __: string, index: number) => {
		if (index > 0) throw new Error("unavailable");
		return new Uint8Array([1]);
	});
	closePreview.mockResolvedValue(undefined);
	remove.mockResolvedValue(true);
});
afterEach(() => {
	vi.useRealTimers();
	vi.resetAllMocks();
});

async function mount() {
	const hook = renderHook(useMeetingSystemAudio, { initialProps: props });
	await act(async () => {});
	await act(() => hook.result.current.toggle());
	return hook;
}

test("a local read error is not proof that every segment was uploaded", async () => {
	read.mockRejectedValue(new Error("read failed"));
	const { result } = await mount();
	await act(() => result.current.finish());
	expect(remove).not.toHaveBeenCalled();
});

test("a rejoined track reads local zero and appends at the source cursor", async () => {
	api.liveMeeting.mockResolvedValue({ ...receipt, nextSegmentIndex: 8, recording: true, captureState: "recording" });
	api.uploadLiveMeetingSegment.mockResolvedValue({ ...receipt, nextSegmentIndex: 9 });
	const { result } = await mount();
	await act(() => result.current.finish());
	expect(api.liveMeeting).toHaveBeenCalledWith("meeting", expect.anything(), source.id);
	expect(start).toHaveBeenCalledWith("owner", "meeting", source.id, "test", "chat", 8);
	expect(read.mock.calls).toEqual([["owner", "local", 0]]);
	expect(api.uploadLiveMeetingSegment).toHaveBeenCalledWith("meeting", 8, expect.any(Blob), expect.anything(), {
		sourceId: source.id,
	});
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", "local");
});

test("finishing twice waits for the in-flight segment, then uploads only the sealed tail", async () => {
	let acknowledge!: (value: typeof receipt) => void;
	api.uploadLiveMeetingSegment
		.mockReturnValueOnce(
			new Promise<typeof receipt>((resolve) => {
				acknowledge = resolve;
			}),
		)
		.mockResolvedValue({ ...receipt, nextSegmentIndex: 2 });
	stop.mockResolvedValue({ ...ended, segmentCount: 2 });
	read.mockResolvedValue(new Uint8Array([1]));
	const { result } = await mount();
	await act(async () => vi.advanceTimersByTimeAsync(1500));
	expect(api.uploadLiveMeetingSegment).toHaveBeenCalledTimes(1);
	await act(async () => {
		const first = result.current.finish();
		const second = result.current.finish();
		await vi.advanceTimersByTimeAsync(4000);
		expect(stop).toHaveBeenCalledTimes(1);
		expect(read).toHaveBeenCalledTimes(1);
		expect(api.updateLiveMeetingSource).not.toHaveBeenCalled();
		acknowledge(receipt);
		await Promise.all([first, second]);
	});
	expect(api.uploadLiveMeetingSegment.mock.calls.map(([, index]) => index)).toEqual([0, 1]);
	expect(closePreview).toHaveBeenCalledTimes(1);
	expect(api.updateLiveMeetingSource).toHaveBeenCalledTimes(1);
	expect(remove).toHaveBeenCalledExactlyOnceWith("owner", "local");
});

test("a stalled upload cannot hold the primary recorder or authorize late deletion", async () => {
	let acknowledge!: (value: typeof receipt) => void;
	api.uploadLiveMeetingSegment.mockReturnValueOnce(
		new Promise<typeof receipt>((resolve) => {
			acknowledge = resolve;
		}),
	);
	const { result } = await mount();
	await act(async () => {
		const pending = result.current.finish();
		await vi.advanceTimersByTimeAsync(15_000);
		await pending;
		acknowledge(receipt);
	});
	expect(result.current.busy).toBe(false);
	expect(remove).not.toHaveBeenCalled();
	expect(api.updateLiveMeetingSource).not.toHaveBeenCalled();
});

test.each([
	["stop rejected", () => stop.mockRejectedValue(new Error("failed"))],
	["tail commit failed", () => stop.mockResolvedValue({ ...ended, error: "failed" })],
	["wrong recording", () => stop.mockResolvedValue({ ...ended, recordingId: "other" })],
	["zero bytes", () => read.mockResolvedValue(new Uint8Array())],
	["wrong meeting", () => api.uploadLiveMeetingSegment.mockResolvedValue({ ...receipt, meetingId: "other" })],
	["cursor stalled", () => api.uploadLiveMeetingSegment.mockResolvedValue({ ...receipt, nextSegmentIndex: 0 })],
	["cursor jumped", () => api.uploadLiveMeetingSegment.mockResolvedValue({ ...receipt, nextSegmentIndex: 2 })],
	["leave failed", () => api.updateLiveMeetingSource.mockRejectedValue(new Error("offline"))],
	["still joined", () => api.updateLiveMeetingSource.mockResolvedValue({ sources: [source] })],
	[
		"wrong source left",
		() => api.updateLiveMeetingSource.mockResolvedValue({ sources: [{ ...source, id: "other", leftAt: 1 }] }),
	],
] as const)("preserves audio when %s", async (_, fail) => {
	fail();
	const { result } = await mount();
	await act(() => result.current.finish());
	expect(stop).toHaveBeenCalledTimes(1);
	expect(remove).not.toHaveBeenCalled();
});

test("switching owner while a segment is being read stops capture without sending bytes with the next identity", async () => {
	let resolve!: (bytes: Uint8Array) => void;
	read.mockReturnValue(
		new Promise<Uint8Array>((done) => {
			resolve = done;
		}),
	);
	const { rerender } = await mount();
	await act(async () => vi.advanceTimersByTimeAsync(1500));
	expect(read).toHaveBeenCalledTimes(1);
	rerender({ ...props, ownerId: "other" });
	await act(async () => resolve(new Uint8Array([1])));
	expect(stop).toHaveBeenCalledExactlyOnceWith("owner");
	expect(api.uploadLiveMeetingSegment).not.toHaveBeenCalled();
	expect(api.updateLiveMeetingSource).not.toHaveBeenCalled();
	expect(remove).not.toHaveBeenCalled();
});

test("a late start after changing account is stopped without uploading", async () => {
	let ready!: (value: typeof capture) => void;
	start.mockReturnValueOnce(
		new Promise<typeof capture>((resolve) => {
			ready = resolve;
		}),
	);
	const { result, rerender } = renderHook(useMeetingSystemAudio, { initialProps: props });
	await act(async () => {});
	let opening!: Promise<void>;
	await act(async () => {
		opening = result.current.toggle();
	});
	expect(start).toHaveBeenCalledTimes(1);
	rerender({ ...props, ownerId: "other" });
	await act(async () => {
		ready(capture);
		await opening;
		await vi.advanceTimersByTimeAsync(2000);
	});
	expect(stop).toHaveBeenCalledExactlyOnceWith("owner");
	expect(result.current.active).toBe(false);
	expect(read).not.toHaveBeenCalled();
	expect(api.updateLiveMeetingSource).not.toHaveBeenCalled();
	expect(remove).not.toHaveBeenCalled();
});

test("a source without a valid system audio cursor never starts capture", async () => {
	api.liveMeeting.mockResolvedValue({ ...receipt, recording: true, captureState: "recording", nextSegmentIndex: -1 });
	const { result } = await mount();
	expect(start).not.toHaveBeenCalled();
	expect(result.current.active).toBe(false);
	expect(remove).not.toHaveBeenCalled();
});

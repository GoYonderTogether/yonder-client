// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { haptic } from "../lib/haptics.ts";
import { startIosChatCapture } from "../lib/ios-chat-capture.ts";
import { HoldToTalk } from "./hold-to-talk.tsx";

vi.mock("../lib/ios-chat-capture.ts", () => ({ isIosChatCaptureSupported: () => true, startIosChatCapture: vi.fn() }));
vi.mock("../lib/haptics.ts", () => ({ chatRecordingHaptics: vi.fn(), haptic: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({ chatCacheGeneration: () => 1 }));

const stream = vi.hoisted(() => ({ frame: vi.fn(), finish: vi.fn(), stop: vi.fn() }));
vi.mock("../lib/voice-transcript.ts", () => ({ startVoiceTranscript: () => stream }));

beforeEach(() => {
	vi.clearAllMocks();
	stream.finish.mockResolvedValue("先不要发布。");
});

function defer<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function press() {
	const send = vi.fn().mockResolvedValue(undefined);
	const error = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<HoldToTalk
				visible
				disabled={false}
				pendingMicrophonePermission={() => undefined}
				onSend={send}
				onError={error}
				textEditor={{ current: null }}
				transcription={{ openVoiceSocket: vi.fn() }}
			/>
		</I18nextProvider>,
	);
	const hold = screen.getByRole("button", { name: "Hold to talk" });
	await act(async () => {
		fireEvent.keyDown(hold, { key: " " });
	});
	const input = vi.mocked(startIosChatCapture).mock.calls[0]?.[0];
	if (!input) throw new Error("The microphone was not requested");
	return { ...input, send, error, release: () => fireEvent.keyUp(hold, { key: " " }) };
}

test("press cues only on the first native samples and drains the last native frame before finishing recognition once", async () => {
	const drain = defer<boolean>();
	const finish = vi.fn(() => drain.promise);
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish, cancel: vi.fn() });
	const mic = await press();
	expect(screen.getByRole("status")).toHaveTextContent("Starting microphone…");
	expect(haptic).not.toHaveBeenCalled();
	const head = new ArrayBuffer(640);
	const body = new ArrayBuffer(6400);
	const tail = new ArrayBuffer(88);
	act(() => mic.onFrame(head));
	act(() => mic.onFrame(body));
	expect(screen.getByRole("status")).toHaveTextContent("Release to send");
	expect(haptic).toHaveBeenCalledExactlyOnceWith("medium");
	mic.release();
	mic.release();
	expect(finish).toHaveBeenCalledOnce();
	expect(stream.finish).not.toHaveBeenCalled();
	await act(async () => {
		mic.onFrame(tail);
		drain.resolve(true);
	});
	expect(stream.frame.mock.calls).toEqual([[head], [body], [tail]]);
	expect(stream.finish).toHaveBeenCalledOnce();
	expect(mic.send).toHaveBeenCalledExactlyOnceWith(
		{ text: "先不要发布。", nonce: expect.stringMatching(/^hold:/) },
		expect.anything(),
	);
});

test("a cancelled native request cannot deliver late audio or start a second microphone", async () => {
	const request = defer<Awaited<ReturnType<typeof startIosChatCapture>>>();
	vi.mocked(startIosChatCapture).mockReturnValue(request.promise);
	const mic = await press();
	mic.release();
	expect(mic.signal.aborted).toBe(true);
	const cancel = vi.fn();
	await act(async () => {
		request.resolve({ finish: vi.fn(), cancel });
		mic.onFrame(new ArrayBuffer(8000));
	});
	expect(cancel).toHaveBeenCalledOnce();
	expect(stream.frame).not.toHaveBeenCalled();
	expect(mic.send).not.toHaveBeenCalled();
	expect(haptic).not.toHaveBeenCalled();
});

test("an incomplete native drain preserves the original without sending a partial transcript", async () => {
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: vi.fn().mockResolvedValue(false), cancel: vi.fn() });
	const mic = await press();
	act(() => mic.onFrame(new ArrayBuffer(8000)));
	await act(async () => {
		mic.release();
	});
	expect(stream.finish).not.toHaveBeenCalled();
	expect(mic.send).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ audioOnly: true, parts: [expect.any(Blob)] }),
		expect.anything(),
	);
});

test("leaving the page during native finalization discards the tail and never sends", async () => {
	const drain = defer<boolean>();
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: () => drain.promise, cancel: vi.fn() });
	const mic = await press();
	act(() => mic.onFrame(new ArrayBuffer(8000)));
	mic.release();
	await act(async () => {
		window.dispatchEvent(new Event("pagehide"));
		mic.onFrame(new ArrayBuffer(64));
		drain.resolve(true);
	});
	expect(mic.signal.aborted).toBe(true);
	expect(stream.frame).toHaveBeenCalledOnce();
	expect(stream.finish).not.toHaveBeenCalled();
	expect(mic.send).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { useRef } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { haptic } from "../lib/haptics.ts";
import { startIosChatCapture } from "../lib/ios-chat-capture.ts";
import { HoldToTalk } from "./hold-to-talk.tsx";

vi.mock("../lib/ios-chat-capture.ts", () => ({ isIosChatCaptureSupported: () => true, startIosChatCapture: vi.fn() }));
vi.mock("../lib/haptics.ts", () => ({ chatRecordingHaptics: vi.fn(), haptic: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({ chatCacheGeneration: () => 1 }));

const stream = vi.hoisted(() => ({
	result: new Promise<string | undefined>(() => {}),
	frame: vi.fn(),
	finish: vi.fn(),
	stop: vi.fn(),
}));
vi.mock("../lib/voice-transcript.ts", () => ({ startVoiceTranscript: () => stream }));

beforeEach(() => {
	vi.clearAllMocks();
	stream.result = new Promise(() => {});
	stream.finish.mockResolvedValue("先不要发布。");
});

afterEach(() => {
	vi.useRealTimers();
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

test("leaving during native finalization keeps a local draft without accepting late frames", async () => {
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
	expect(mic.send).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ audioOnly: true, parts: [expect.objectContaining({ size: 8000 })] }),
		expect.objectContaining({ aborted: false }),
	);
});

test("stream failure is visible and release submits the entire clip once for recovery", async () => {
	const failure = defer<undefined>();
	stream.result = failure.promise;
	stream.finish.mockResolvedValue(undefined);
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: vi.fn().mockResolvedValue(true), cancel: vi.fn() });
	const mic = await press();
	act(() => mic.onFrame(new ArrayBuffer(32000)));
	await act(async () => failure.resolve(undefined));
	expect(screen.getByRole("status")).toHaveTextContent("Live transcription stopped");
	act(() => mic.onFrame(new ArrayBuffer(254 * 32000)));
	expect(screen.getByText("4:15")).toBeVisible();
	await act(async () => mic.release());
	expect(mic.send).toHaveBeenCalledOnce();
	const clip = mic.send.mock.calls[0]?.[0];
	expect(clip.audioOnly).toBeUndefined();
	expect(new Blob(clip.parts).size).toBe(255 * 32000);
});

test("the ten minute boundary stops recording, signals the limit and still allows cancellation", async () => {
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: vi.fn(), cancel: vi.fn() });
	const mic = await press();
	act(() => mic.onFrame(new ArrayBuffer(601 * 32000)));
	expect(mic.signal.aborted).toBe(true);
	expect(screen.getByRole("status")).toHaveTextContent("10-minute limit reached");
	expect(screen.getByText("10:00")).toBeVisible();
	expect(mic.send).not.toHaveBeenCalled();
	fireEvent.keyDown(window, { key: "Escape" });
	mic.release();
	expect(mic.send).not.toHaveBeenCalled();
});

test("the microphone stopping mid-hold preserves a draft once, without finalizing partial text", async () => {
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: vi.fn(), cancel: vi.fn() });
	const mic = await press();
	act(() => mic.onFrame(new ArrayBuffer(8000)));
	act(() => mic.onInterrupted());
	mic.release();
	expect(mic.send).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ audioOnly: true, parts: [expect.objectContaining({ size: 8000 })] }),
		expect.objectContaining({ aborted: false }),
	);
	expect(stream.finish).not.toHaveBeenCalled();
});

function pointerEvent(type: string, init: Record<string, unknown> = {}) {
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(
		event,
		{ button: 0, isPrimary: true, pointerId: 1, pointerType: "touch", clientX: 20, clientY: 20 },
		init,
	);
	return event;
}

function TextSurfaceHarness() {
	const editor = useRef<HTMLTextAreaElement>(null);
	return (
		<I18nextProvider i18n={createI18n("en")}>
			<dialog open>
				<textarea ref={editor} data-empty="true" data-text-hold="true" />
			</dialog>
			<HoldToTalk
				visible={false}
				disabled={false}
				pendingMicrophonePermission={() => undefined}
				onSend={vi.fn().mockResolvedValue(undefined)}
				onError={vi.fn()}
				textEditor={editor}
				transcription={{ openVoiceSocket: vi.fn() }}
			/>
		</I18nextProvider>
	);
}

function renderTextSurface() {
	render(<TextSurfaceHarness />);
	const input = screen.getByRole("textbox") as HTMLTextAreaElement;
	const surface = input.parentElement as HTMLElement;
	return { input, surface };
}

test("empty editor touch tap preserves native activation, focuses once, and skips duplicate click", () => {
	const { input, surface } = renderTextSurface();
	const focusSpy = vi.spyOn(input, "focus");
	const clickSpy = vi.spyOn(input, "click");
	const down = pointerEvent("pointerdown");
	const touch = new Event("touchstart", { bubbles: true, cancelable: true });
	surface.dispatchEvent(down);
	surface.dispatchEvent(touch);
	expect(down.defaultPrevented).toBe(false);
	expect(touch.defaultPrevented).toBe(false);
	window.dispatchEvent(pointerEvent("pointerup"));
	expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
	expect(clickSpy).toHaveBeenCalledOnce();
	expect(input.matches(":focus")).toBe(true);
	fireEvent.click(surface);
	expect(focusSpy).toHaveBeenCalledOnce();
	expect(clickSpy).toHaveBeenCalledOnce();
});

test("touch tap suppresses trailing compatibility mousedown and click on siblings until the next pointerdown", () => {
	const { surface } = renderTextSurface();
	const sibling = document.createElement("div");
	document.body.appendChild(sibling);
	const onMouseDown = vi.fn();
	const onClick = vi.fn();
	sibling.addEventListener("mousedown", onMouseDown);
	sibling.addEventListener("click", onClick);
	try {
		surface.dispatchEvent(pointerEvent("pointerdown"));
		window.dispatchEvent(pointerEvent("pointerup"));

		const ghostMouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 });
		const ghostClick = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });
		sibling.dispatchEvent(ghostMouseDown);
		sibling.dispatchEvent(ghostClick);
		expect(ghostMouseDown.defaultPrevented).toBe(true);
		expect(ghostClick.defaultPrevented).toBe(true);
		expect(onMouseDown).not.toHaveBeenCalled();
		expect(onClick).not.toHaveBeenCalled();

		// A second tap also clears the guard immediately on pointerdown even before any click arrives.
		surface.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }));
		window.dispatchEvent(pointerEvent("pointerup", { pointerId: 2 }));
		sibling.dispatchEvent(pointerEvent("pointerdown", { pointerId: 3 }));
		const nextMouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true, detail: 1 });
		const nextClick = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });
		sibling.dispatchEvent(nextMouseDown);
		sibling.dispatchEvent(nextClick);
		expect(nextMouseDown.defaultPrevented).toBe(false);
		expect(nextClick.defaultPrevented).toBe(false);
		expect(onMouseDown).toHaveBeenCalledOnce();
		expect(onClick).toHaveBeenCalledOnce();
	} finally {
		sibling.remove();
	}
});

test("empty editor tap still focuses when activeElement is stuck without :focus", () => {
	const { input, surface } = renderTextSurface();
	input.focus();
	const focusSpy = vi.spyOn(input, "focus");
	const clickSpy = vi.spyOn(input, "click");
	const matchesSpy = vi.spyOn(input, "matches").mockReturnValue(false);
	try {
		expect(document.activeElement).toBe(input);
		surface.dispatchEvent(pointerEvent("pointerdown"));
		window.dispatchEvent(pointerEvent("pointerup"));
		expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
		expect(clickSpy).toHaveBeenCalledOnce();
	} finally {
		matchesSpy.mockRestore();
	}
});

test("jitter past 10px cancels hold timer without blocking click fallback focus", () => {
	vi.useFakeTimers();
	const { input, surface } = renderTextSurface();
	const focusSpy = vi.spyOn(input, "focus");
	const clickSpy = vi.spyOn(input, "click");
	surface.dispatchEvent(pointerEvent("pointerdown", { clientX: 20, clientY: 20 }));
	window.dispatchEvent(pointerEvent("pointermove", { clientX: 35, clientY: 20 }));
	vi.advanceTimersByTime(300);
	expect(startIosChatCapture).not.toHaveBeenCalled();
	fireEvent.click(surface);
	expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
	expect(clickSpy).toHaveBeenCalledOnce();
});

test("hold release suppresses trailing click focus while an immediate fresh tap still focuses", async () => {
	vi.useFakeTimers();
	const cancel = vi.fn();
	vi.mocked(startIosChatCapture).mockResolvedValue({ finish: vi.fn().mockResolvedValue(true), cancel });
	const { input, surface } = renderTextSurface();
	const focusSpy = vi.spyOn(input, "focus");
	const clickSpy = vi.spyOn(input, "click");
	surface.dispatchEvent(pointerEvent("pointerdown"));
	await act(async () => {
		vi.advanceTimersByTime(250);
	});
	expect(startIosChatCapture).toHaveBeenCalledOnce();
	await act(async () => {
		window.dispatchEvent(pointerEvent("pointerup"));
	});
	fireEvent.click(surface, { detail: 1 });
	expect(focusSpy).not.toHaveBeenCalled();
	expect(clickSpy).not.toHaveBeenCalled();
	surface.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }));
	window.dispatchEvent(pointerEvent("pointerup", { pointerId: 2 }));
	expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
	expect(clickSpy).toHaveBeenCalledOnce();
});

test("early-aborted hold suppresses trailing click even if finger lifts over 400ms later", async () => {
	vi.useFakeTimers();
	vi.mocked(startIosChatCapture).mockResolvedValue(undefined);
	const { input, surface } = renderTextSurface();
	const focusSpy = vi.spyOn(input, "focus");
	const clickSpy = vi.spyOn(input, "click");
	surface.dispatchEvent(pointerEvent("pointerdown"));
	await act(async () => {
		vi.advanceTimersByTime(250);
	});
	expect(startIosChatCapture).toHaveBeenCalledOnce();
	await act(async () => {
		vi.advanceTimersByTime(800);
	});
	window.dispatchEvent(pointerEvent("pointerup"));
	fireEvent.click(surface, { detail: 1 });
	expect(focusSpy).not.toHaveBeenCalled();
	expect(clickSpy).not.toHaveBeenCalled();
	surface.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }));
	window.dispatchEvent(pointerEvent("pointerup", { pointerId: 2 }));
	expect(focusSpy).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
	expect(clickSpy).toHaveBeenCalledOnce();
});

test("hold button mode still cancels pointerdown and touchstart immediately", () => {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<HoldToTalk
				visible
				disabled={false}
				pendingMicrophonePermission={() => undefined}
				onSend={vi.fn().mockResolvedValue(undefined)}
				onError={vi.fn()}
				textEditor={{ current: null }}
				transcription={{ openVoiceSocket: vi.fn() }}
			/>
		</I18nextProvider>,
	);
	const hold = screen.getByRole("button", { name: "Hold to talk" });
	const down = pointerEvent("pointerdown");
	const touch = new Event("touchstart", { bubbles: true, cancelable: true });
	hold.dispatchEvent(down);
	hold.dispatchEvent(touch);
	expect(down.defaultPrevented).toBe(true);
	expect(touch.defaultPrevented).toBe(true);
	window.dispatchEvent(pointerEvent("pointerup"));
});

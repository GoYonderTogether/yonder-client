// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AppNoticeProvider } from "../features/shared/notice.tsx";
import { Composer } from "./composer.tsx";

const feedback = vi.hoisted(() => ({ haptic: vi.fn(), chatRecordingHaptics: vi.fn() }));
vi.mock("../lib/haptics.ts", () => feedback);

const voice = vi.hoisted(() => ({
	isListening: false,
	error: "",
	cancel: vi.fn(),
	start: vi.fn(),
	finish: vi.fn().mockResolvedValue(undefined),
}));
const prepareIosChatMicrophone = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock("../lib/ios-chat-microphone.ts", () => ({ prepareIosChatMicrophone }));
vi.mock("./use-voice-input.ts", () => ({ useVoiceInput: () => voice }));

test("meeting capture blocks only chat microphone startup, while its own pause stays available", () => {
	const onActivity = vi.fn();
	const props = {
		recipientName: "Bot",
		draft: "",
		onDraftChange: vi.fn(),
		onSend: vi.fn(),
		disabled: false,
		disconnected: false,
		sendOnEnter: true,
		microphoneOccupied: true,
		onVoiceActivityChange: onActivity,
	};
	const view = render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} />
		</I18nextProvider>,
	);
	expect(screen.getByRole("button", { name: "Voice input" })).toBeDisabled();
	fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
	expect(voice.start).not.toHaveBeenCalled();
	voice.isListening = true;
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} />
		</I18nextProvider>,
	);
	expect(onActivity).toHaveBeenLastCalledWith(true);
	expect(screen.getByRole("button", { name: "Stop recording" })).toBeEnabled();
	expect(voice.cancel).not.toHaveBeenCalled();
	view.unmount();
	voice.isListening = false;
});

test("entering mobile voice mode prepares permission, and release during permission never starts capture", async () => {
	const getUserMedia = vi.fn();
	const onSendVoice = vi.fn();
	let grant!: () => void;
	prepareIosChatMicrophone.mockReturnValueOnce(
		new Promise<void>((resolve) => {
			grant = resolve;
		}),
	);
	const mediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
	Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
	vi.stubGlobal(
		"AudioContext",
		class {
			resume = vi.fn().mockResolvedValue(undefined);
			close = vi.fn().mockResolvedValue(undefined);
			audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
		},
	);
	vi.stubGlobal("AudioWorkletNode", class {});
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<Composer
					recipientName="Bot"
					draft=""
					onDraftChange={vi.fn()}
					onSend={vi.fn()}
					onSendVoice={onSendVoice}
					disabled={false}
					disconnected={false}
					sendOnEnter={true}
					mobilePicker
				/>
			</I18nextProvider>,
		);
		expect(prepareIosChatMicrophone).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
		expect(prepareIosChatMicrophone).toHaveBeenCalledTimes(1);
		expect(getUserMedia).not.toHaveBeenCalled();
		const hold = screen.getByRole("button", { name: "Hold to talk" });
		await act(async () => {});
		fireEvent.keyDown(hold, { key: " " });
		expect(hold).toHaveAttribute("data-held", "true");
		expect(feedback.chatRecordingHaptics).toHaveBeenLastCalledWith(true);
		expect(feedback.haptic).not.toHaveBeenCalledWith("medium");
		expect(screen.getByRole("status")).toHaveTextContent("Starting microphone…");
		fireEvent.keyUp(hold, { key: " " });
		expect(feedback.chatRecordingHaptics).toHaveBeenLastCalledWith(false);
		await act(async () => grant());
		expect(hold).not.toHaveAttribute("data-held");
		expect(getUserMedia).not.toHaveBeenCalled();
		expect(onSendVoice).not.toHaveBeenCalled();
	} finally {
		if (mediaDevices) Object.defineProperty(navigator, "mediaDevices", mediaDevices);
		else Reflect.deleteProperty(navigator, "mediaDevices");
		vi.unstubAllGlobals();
	}
});

function feedbackFrame(scope: string, cacheFailed = false, error = "") {
	return (
		<I18nextProvider i18n={createI18n("en")}>
			<AppNoticeProvider>
				<Composer
					scope={scope}
					recipientName={null}
					disabled={false}
					disconnected={false}
					sendOnEnter
					draft=""
					onDraftChange={vi.fn()}
					onSend={vi.fn()}
					cacheFailed={cacheFailed}
					error={error}
				/>
			</AppNoticeProvider>
		</I18nextProvider>
	);
}

test("dictation ends on error and cannot cover cache or send risk, repeat alerts or leak to another chat", () => {
	vi.useFakeTimers();
	try {
		const view = render(feedbackFrame("a", true, "chat.sendPreserved"));
		const speak = screen.getByRole("button", { name: "Voice input" });
		feedback.haptic.mockClear();
		fireEvent.click(speak);
		const end = voice.start.mock.lastCall?.[1];
		act(() => end("chat.voiceFailed"));
		act(() => end("chat.voiceFailed"));
		expect(screen.getByText("Could not finish transcribing.").closest('[role="status"]')).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
		expect(screen.getAllByRole("alert")).toHaveLength(2);
		view.rerender(feedbackFrame("a", false, "chat.sendPreserved"));
		expect(screen.getAllByRole("alert")).toHaveLength(1);
		expect(feedback.haptic).toHaveBeenCalledExactlyOnceWith("error");
		act(() => vi.advanceTimersByTime(10000));
		expect(screen.queryByText("Could not finish transcribing.")).toBeNull();
		expect(screen.getByRole("alert")).toBeVisible();
		fireEvent.click(speak);
		act(() => voice.start.mock.lastCall?.[1]("chat.voiceFailed"));
		expect(screen.getByText("Could not finish transcribing.")).toBeVisible();
		view.rerender(feedbackFrame("b"));
		act(() => end("chat.voiceFailed"));
		expect(screen.queryByText("Could not finish transcribing.")).toBeNull();
		expect(screen.queryByRole("alert")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("a microphone grant dismisses its own warning without listening again", async () => {
	const previous = Object.getOwnPropertyDescriptor(navigator, "permissions");
	const status = Object.assign(new EventTarget(), { state: "denied" });
	Object.defineProperty(navigator, "permissions", { configurable: true, value: { query: async () => status } });
	try {
		voice.start.mockClear();
		render(feedbackFrame("a"));
		fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
		await act(async () => voice.start.mock.lastCall?.[1]("chat.microphoneDenied"));
		expect(screen.getByRole("alert")).toHaveTextContent(/microphone access/i);
		status.state = "granted";
		act(() => {
			status.dispatchEvent(new Event("change"));
		});
		expect(screen.queryByRole("alert")).toBeNull();
		expect(voice.start).toHaveBeenCalledTimes(1);
	} finally {
		if (previous) Object.defineProperty(navigator, "permissions", previous);
		else Reflect.deleteProperty(navigator, "permissions");
	}
});

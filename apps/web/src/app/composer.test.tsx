// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { Composer } from "./composer.tsx";

vi.mock("./voice-control.tsx", () => ({ VoiceControl: () => null }));
vi.mock("./use-voice-input.ts", () => ({ useVoiceInput: () => ({ isListening: false, error: "", cancel: vi.fn() }) }));

test.each([false, true])("own Bot attachment menu opens before a picker (mobile=%s)", (mobilePicker) => {
	const meeting = vi.fn();
	const attachmentPanel = vi.fn();
	const picker = vi.spyOn(HTMLInputElement.prototype, "click");
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer
				recipientName="Bot"
				draft=""
				onDraftChange={vi.fn()}
				onSend={vi.fn()}
				disabled={false}
				disconnected={false}
				sendOnEnter={!mobilePicker}
				mobilePicker={mobilePicker}
				onAttachmentPanelChange={attachmentPanel}
				onMeeting={meeting}
			/>
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Attach" }));
	expect(picker).not.toHaveBeenCalled();
	expect(Boolean(screen.queryByRole("button", { name: "Album" }))).toBe(mobilePicker);
	expect(Boolean(screen.queryByRole("button", { name: "Camera" }))).toBe(mobilePicker);
	expect(attachmentPanel.mock.calls).toEqual(mobilePicker ? [[true]] : []);
	const recording = screen.getByRole("button", { name: /record/i });
	expect(recording).toHaveAccessibleName("Recording notes");
	fireEvent.click(recording);
	expect(meeting).toHaveBeenCalledOnce();
	expect(attachmentPanel.mock.calls).toEqual(mobilePicker ? [[true], [false]] : []);
	expect(picker).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Attach" }));
	fireEvent.click(screen.getByRole("button", { name: "Upload files" }));
	expect(picker).toHaveBeenCalledOnce();
	picker.mockRestore();
});

test("mobile swaps the empty composer between typing and holding to talk", async () => {
	const send = vi.fn();
	const props = {
		recipientName: "Bot",
		onDraftChange: vi.fn(),
		onSend: send,
		onSendVoice: vi.fn().mockResolvedValue(undefined),
		disabled: false,
		disconnected: false,
		sendOnEnter: false,
		mobilePicker: true,
	};
	const i18n = createI18n("en");
	const composer = (draft: string) => (
		<I18nextProvider i18n={i18n}>
			<Composer {...props} draft={draft} />
		</I18nextProvider>
	);
	const view = render(composer(""));
	expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Message or hold to talk…");
	expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Voice input" }));
	expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
	await waitFor(() => expect(screen.getByRole("button", { name: "Hold to talk" })).toBeEnabled());
	fireEvent.click(screen.getByRole("button", { name: "Text input" }));
	expect(screen.getByRole("textbox")).toHaveFocus();
	view.rerender(composer("  "));
	expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Attach" })).toBeEnabled();
	view.rerender(composer("A message"));
	const toggle = screen.getByRole("button", { name: "Voice input" });
	expect(screen.queryByRole("button", { name: "Attach" })).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
	expect(toggle.compareDocumentPosition(screen.getByRole("textbox"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	fireEvent.click(toggle);
	await waitFor(() => expect(screen.getByRole("button", { name: "Hold to talk" })).toBeEnabled());
	expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
	fireEvent.click(screen.getByRole("button", { name: "Text input" }));
	expect(screen.getByRole("textbox")).toHaveValue("A message");
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
	expect(send).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledOnce();
});

test("mobile Send handles keyboard and input-only actions without sending IME confirmations", () => {
	const onSend = vi.fn();
	const props = {
		recipientName: null,
		onDraftChange: vi.fn(),
		onSend,
		disabled: false,
		disconnected: false,
		mobilePicker: true,
		sendOnEnter: true,
	};
	const i18n = createI18n("zh-CN");
	const composer = (draft: string) => (
		<I18nextProvider i18n={i18n}>
			<Composer {...props} draft={draft} />
		</I18nextProvider>
	);
	const view = render(composer(""));
	const input = screen.getByRole("textbox");
	const lineBreak = (isComposing = false) =>
		fireEvent(
			input,
			new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertLineBreak", isComposing }),
		);
	expect(input).toHaveAttribute("enterkeyhint", "send");
	fireEvent.keyDown(input, { key: "Enter" });
	expect(screen.queryByRole("button", { name: "发送" })).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "添加附件" })).toBeEnabled();
	view.rerender(composer("你好"));
	expect(screen.getByRole("button", { name: "发送" })).toBeEnabled();
	expect(lineBreak(true)).toBe(true);
	for (const extra of [{ shiftKey: true }, { keyCode: 229 }, { isComposing: true }]) {
		fireEvent.keyDown(input, { key: "Enter", ...extra });
		expect(lineBreak()).toBe(true);
		fireEvent.keyUp(input, { key: "Enter" });
	}
	expect(onSend).not.toHaveBeenCalled();
	expect(lineBreak()).toBe(false);
	expect(onSend).toHaveBeenCalledOnce();
	expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
	expect(onSend).toHaveBeenCalledTimes(2);
});

test("Enter respects the send setting, Shift and composition", () => {
	const send = vi.fn();
	const props = {
		recipientName: null,
		draft: "hello",
		onDraftChange: vi.fn(),
		onSend: send,
		disabled: false,
		disconnected: false,
	};
	const renderComposer = (sendOnEnter: boolean) => (
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} sendOnEnter={sendOnEnter} />
		</I18nextProvider>
	);
	const view = render(renderComposer(true));
	const input = screen.getByRole("textbox");
	input.focus();
	fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
	fireEvent.keyDown(input, { key: "Enter", isComposing: true });
	fireEvent.keyDown(input, { key: "Enter", repeat: true });
	expect(send).not.toHaveBeenCalled();
	fireEvent.keyDown(input, { key: "Enter" });
	expect(send).toHaveBeenCalledTimes(1);
	view.rerender(renderComposer(false));
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
	expect(send).toHaveBeenCalledTimes(1);
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledTimes(2);
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} sendOnEnter disconnected />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("status")).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} sendOnEnter disconnected disabled />
		</I18nextProvider>,
	);
	expect(screen.queryByRole("status")).not.toBeInTheDocument();
	expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
});

test.each([false, true])(
	"IME confirmation is followed by a single Enter to send (legacy WebKit=%s)",
	(legacyWebKit) => {
		const send = vi.fn();
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<Composer
					recipientName={null}
					draft="中文"
					onDraftChange={vi.fn()}
					onSend={send}
					disabled={false}
					disconnected={false}
					sendOnEnter
				/>
			</I18nextProvider>,
		);
		const input = screen.getByRole("textbox");
		const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
		input.focus();
		fireEvent.compositionStart(input);
		if (legacyWebKit) fireEvent.compositionEnd(input);
		// A legacy WebKit keydown after compositionend still carries keyCode 229; a modern one carries
		// isComposing. Neither may send.
		if (legacyWebKit) fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
		else fireEvent.keyDown(input, { key: "Enter", isComposing: true });
		if (!legacyWebKit) fireEvent.compositionEnd(input);
		expect(send).not.toHaveBeenCalled();
		// A fresh Enter can send immediately after the IME confirmation.
		clock.mockReturnValue(1001);
		fireEvent.keyDown(input, { key: "Enter", repeat: true });
		expect(send).not.toHaveBeenCalled();
		fireEvent.keyUp(input, { key: "Enter" });
		fireEvent.keyDown(input, { key: "Enter" });
		clock.mockRestore();
		expect(send).toHaveBeenCalledOnce();
	},
);

test.each([
	{ draft: " \n ", disabled: false, disconnected: false, blocked: true, label: "Send" },
	{ draft: "draft", disabled: true, disconnected: false, blocked: true, label: "Send" },
	{ draft: "draft", disabled: false, disconnected: true, blocked: false, label: "Send" },
	{ draft: "draft", disabled: false, disconnected: false, blocked: false, label: "Send" },
])("composer action gates: $label, draft=$draft, blocked=$blocked", (state) => {
	const send = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...state} recipientName={null} onDraftChange={vi.fn()} onSend={send} sendOnEnter />
		</I18nextProvider>,
	);
	const button = screen.queryByRole("button", { name: state.label });
	if (!state.draft.trim()) expect(button).toBeNull();
	else expect(button).toHaveProperty("disabled", state.blocked);
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
	expect(send).toHaveBeenCalledTimes(state.blocked ? 0 : 1);
	if (button) fireEvent.click(button);
	expect(send).toHaveBeenCalledTimes(state.blocked ? 0 : 2);
});

test("native candidate confirmation and newline keys keep their browser default; clicking send restores the editor", () => {
	const props = {
		recipientName: null,
		draft: "first\nsecond",
		onDraftChange: vi.fn(),
		onSend: vi.fn(),
		disabled: false,
		disconnected: false,
	};
	const renderComposer = (sendOnEnter: boolean) => (
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} sendOnEnter={sendOnEnter} />
		</I18nextProvider>
	);
	const view = render(renderComposer(true));
	const input = screen.getByRole("textbox");
	for (const extra of [{ keyCode: 229 }, { isComposing: true }, { shiftKey: true }]) {
		const key = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...extra });
		fireEvent(input, key);
		expect(key.defaultPrevented).toBe(false);
	}
	view.rerender(renderComposer(false));
	const mobileEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
	fireEvent(input, mobileEnter);
	expect(mobileEnter.defaultPrevented).toBe(false);
	expect(props.onSend).not.toHaveBeenCalled();
	expect(screen.getByRole("textbox")).toBe(input);
	expect(input).toHaveValue("first\nsecond");
	const button = screen.getByRole("button", { name: "Send" });
	button.focus();
	fireEvent.click(button);
	expect(props.onSend).toHaveBeenCalledOnce();
	expect(input).toHaveFocus();
	fireEvent.change(input, { target: { value: "pasted\nparagraph" } });
	expect(props.onDraftChange).toHaveBeenCalledWith("pasted\nparagraph");
});

test("an in-flight submission keeps the send arrow and offers cancellation separately", () => {
	const send = vi.fn();
	const cancel = vi.fn();
	const props = {
		recipientName: null,
		draft: "hello",
		onDraftChange: vi.fn(),
		onSend: send,
		onCancelSend: cancel,
		disabled: false,
		disconnected: false,
		sendOnEnter: true,
	};
	const view = render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} />
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledOnce();
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer {...props} sending />
		</I18nextProvider>,
	);
	const button = screen.getByRole("button", { name: "Cancel sending" });
	expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
	expect(button).not.toBeDisabled();
	fireEvent.click(button);
	expect(cancel).toHaveBeenCalledOnce();
	expect(send).toHaveBeenCalledOnce();
	fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
	expect(send).toHaveBeenCalledOnce();
});

test.each([false, true])(
	"the empty mobile editor advertises dictation and keeps its accessible name (mobile=%s)",
	(mobilePicker) => {
		const props = {
			recipientName: null,
			draft: "",
			onDraftChange: vi.fn(),
			onSend: vi.fn(),
			disabled: false,
			disconnected: false,
			sendOnEnter: false,
			mobilePicker,
		};
		const i18n = createI18n("en");
		const view = render(
			<I18nextProvider i18n={i18n}>
				<Composer {...props} inputLabel="Message Yonder…" onSendVoice={vi.fn()} />
			</I18nextProvider>,
		);
		const textbox = screen.getByRole("textbox", { name: "Message Yonder…" });
		expect(textbox.getAttribute("placeholder") ?? "").toBe(mobilePicker ? "Message or hold to talk…" : "");
		expect(textbox).toHaveValue("");
		expect(screen.queryByText("Hold to dictate")).not.toBeInTheDocument();
		if (mobilePicker)
			expect(textbox).toHaveAccessibleDescription(
				"Release to send text. If transcription fails, audio stays in the draft. Slide up to cancel.",
			);
		expect(textbox.closest(".composer-editor")?.querySelector("svg")).toBeNull();
		view.unmount();
	},
);

function mobileIme() {
	const changed = vi.fn();
	const send = vi.fn();
	const i18n = createI18n("en");
	const frame = (scope: string, draft: string, error = "") => (
		<I18nextProvider i18n={i18n}>
			<Composer
				recipientName="Bot"
				scope={scope}
				draft={draft}
				error={error}
				onDraftChange={changed}
				onSend={send}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter={false}
			/>
		</I18nextProvider>
	);
	const view = render(frame("one", "甲乙"));
	const input = screen.getByRole("textbox") as HTMLTextAreaElement;
	input.focus();
	return { changed, send, frame, view, input };
}

test.each(["compositionEnd", "blur"] as const)("late IME %s cannot restore a sent draft", (finish) => {
	const { changed, send, frame, view, input } = mobileIme();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledOnce();
	fireEvent.compositionStart(input);
	view.rerender(frame("one", ""));
	expect(input.value).toBe("");
	expect(input.dataset.composing).toBeUndefined();
	fireEvent[finish](input);
	expect(changed).not.toHaveBeenCalled();
});

test("clearing a sent draft preserves a new native edit awaiting its input event", () => {
	const { changed, frame, view, input } = mobileIme();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	fireEvent.compositionStart(input);
	input.value = "ni";
	view.rerender(frame("one", ""));
	expect(input.value).toBe("ni");
	expect(input.dataset.composing).toBe("true");
	input.value = "你";
	fireEvent.compositionEnd(input);
	expect(changed.mock.calls).toEqual([["你"]]);
});

test("mobile IME owns its marked text and caret until commit, even across unrelated renders", () => {
	const { changed, send, frame, view, input } = mobileIme();
	fireEvent.compositionStart(input);
	// Simulate the interval between the native edit and the keyboard's delayed input event.
	input.value = "甲ni乙";
	input.setSelectionRange(3, 3);
	view.rerender(frame("one", "甲乙", "offline"));
	expect(input.value).toBe("甲ni乙");
	expect(input.selectionStart).toBe(3);
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).not.toHaveBeenCalled();
	input.value = "甲你乙";
	input.setSelectionRange(2, 2);
	fireEvent.compositionEnd(input);
	expect(changed.mock.calls).toEqual([["甲你乙"]]);
	view.rerender(frame("one", "甲你乙"));
	expect(input.selectionStart).toBe(2);
	fireEvent.compositionStart(input);
	input.value = "甲你hao乙";
	view.rerender(frame("two", "新会话"));
	expect(input.value).toBe("新会话");
	expect(input.dataset.composing).toBeUndefined();
	fireEvent.compositionEnd(input);
	expect(changed).toHaveBeenCalledOnce();
});

test("IME cancel restores the original text and a missing compositionend recovers on blur", () => {
	const changed = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer
				recipientName="Bot"
				draft="你好"
				onDraftChange={changed}
				onSend={vi.fn()}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter={false}
			/>
		</I18nextProvider>,
	);
	const input = screen.getByRole("textbox") as HTMLTextAreaElement;
	fireEvent.compositionStart(input);
	input.value = "你好ni";
	input.value = "你好";
	fireEvent.compositionEnd(input, { data: "" });
	expect(changed).not.toHaveBeenCalled();
	fireEvent.compositionStart(input);
	input.value = "你好你好";
	fireEvent.blur(input);
	fireEvent.compositionEnd(input);
	expect(input.dataset.composing).toBeUndefined();
	expect(changed.mock.calls).toEqual([["你好你好"]]);
});

test("input-only mobile IME commits once and keeps the caret across deletion and newline edits", () => {
	const changed = vi.fn();
	const send = vi.fn();
	const i18n = createI18n("en");
	const frame = (draft: string) => (
		<I18nextProvider i18n={i18n}>
			<Composer
				recipientName="Bot"
				draft={draft}
				onDraftChange={changed}
				onSend={send}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter={false}
			/>
		</I18nextProvider>
	);
	const view = render(frame("甲乙"));
	const input = screen.getByRole("textbox") as HTMLTextAreaElement;
	input.focus();
	function edit(value: string, isComposing: boolean, inputType: string) {
		const caret = value.length - 1;
		fireEvent.input(input, { target: { value, selectionStart: caret, selectionEnd: caret }, isComposing, inputType });
		view.rerender(frame(value));
		expect(input.selectionStart).toBe(caret);
		expect(input.selectionEnd).toBe(caret);
	}
	edit("甲nii乙", true, "insertCompositionText");
	edit("甲ni乙", true, "deleteContentBackward");
	expect(input.dataset.composing).toBe("true");
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).not.toHaveBeenCalled();
	edit("甲你乙", false, "insertText");
	expect(input.dataset.composing).toBeUndefined();
	fireEvent.keyDown(input, { key: "Enter" });
	edit("甲你\n乙", false, "insertLineBreak");
	expect(send).not.toHaveBeenCalled();
	expect(changed.mock.calls).toEqual([["甲nii乙"], ["甲ni乙"], ["甲你乙"], ["甲你\n乙"]]);
});

test("pasting 600+ chars or 15+ lines converts plain text into a .txt attachment", () => {
	const onFiles = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<Composer
				recipientName={null}
				draft=""
				onDraftChange={vi.fn()}
				onSend={vi.fn()}
				onFiles={onFiles}
				disabled={false}
				disconnected={false}
				sendOnEnter
			/>
		</I18nextProvider>,
	);
	const input = screen.getByRole("textbox");
	const makeClipboard = (text: string) => ({
		files: [],
		getData: (type: string) => (type === "text/plain" ? text : ""),
	});

	const shortEvent = fireEvent.paste(input, { clipboardData: makeClipboard("普通短文本粘贴") });
	expect(shortEvent).toBe(true);
	expect(onFiles).not.toHaveBeenCalled();

	const longChars = "字".repeat(600);
	const charBlocked = !fireEvent.paste(input, { clipboardData: makeClipboard(longChars) });
	expect(charBlocked).toBe(true);
	expect(onFiles).toHaveBeenCalledTimes(1);
	expect(onFiles.mock.calls[0]?.[0]?.[0]?.name).toMatch(/^pasted-text-\d{8}-\d{6}\.txt$/);

	const manyLines = Array.from({ length: 15 }, (_, index) => `第 ${index + 1} 行`).join("\n");
	const lineBlocked = !fireEvent.paste(input, { clipboardData: makeClipboard(manyLines) });
	expect(lineBlocked).toBe(true);
	expect(onFiles).toHaveBeenCalledTimes(2);
	expect(onFiles.mock.calls[1]?.[0]?.[0]?.name).toMatch(/^pasted-text-\d{8}-\d{6}\.txt$/);
});

test("mobile beforeinput insertText newline sends and prevents default", () => {
	const onSend = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<Composer
				recipientName="Bot"
				draft="你好"
				onDraftChange={vi.fn()}
				onSend={onSend}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter
			/>
		</I18nextProvider>,
	);
	const input = screen.getByRole("textbox");
	const event = new InputEvent("beforeinput", {
		bubbles: true,
		cancelable: true,
		inputType: "insertText",
		data: "\n",
	});
	expect(fireEvent(input, event)).toBe(false);
	expect(onSend).toHaveBeenCalledOnce();
});

test("leaked trailing newline during send is stripped and clear wipes composing value with newline", () => {
	const { changed, send, frame, view, input } = mobileIme();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledOnce();
	view.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<Composer
				recipientName="Bot"
				scope="one"
				draft="甲乙"
				sending
				onDraftChange={changed}
				onSend={send}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter={false}
			/>
		</I18nextProvider>,
	);
	input.value = "甲乙\n";
	fireEvent.input(input, { inputType: "insertText", data: "\n" });
	expect(input.value).toBe("甲乙");
	expect(changed).not.toHaveBeenCalled();

	fireEvent.compositionStart(input);
	input.value = "甲乙\n";
	view.rerender(frame("one", ""));
	expect(input.value).toBe("");
	expect(input.dataset.composing).toBeUndefined();
});

test("ghost compositionEnd, input, and blur after clear are wiped while paste of the same text works", () => {
	const { changed, send, frame, view, input } = mobileIme();
	fireEvent.click(screen.getByRole("button", { name: "Send" }));
	expect(send).toHaveBeenCalledOnce();
	view.rerender(frame("one", ""));
	expect(input.value).toBe("");

	input.value = "甲乙";
	fireEvent.compositionEnd(input, { data: "甲乙" });
	expect(input.value).toBe("");
	expect(changed).not.toHaveBeenCalled();

	input.value = "甲乙";
	fireEvent.input(input, { inputType: "insertCompositionText", data: "甲乙", isComposing: true });
	expect(input.value).toBe("");
	expect(input.dataset.composing).toBeUndefined();
	expect(changed).not.toHaveBeenCalled();

	input.value = "甲乙";
	fireEvent.blur(input);
	expect(input.value).toBe("");
	expect(changed).not.toHaveBeenCalled();

	// Explicitly pasting the same text again is allowed.
	fireEvent.paste(input, {
		clipboardData: { files: [], getData: (type: string) => (type === "text/plain" ? "甲乙" : "") },
	});
	fireEvent.input(input, { target: { value: "甲乙" }, inputType: "insertFromPaste", data: "甲乙" });
	expect(input.value).toBe("甲乙");
	expect(changed).toHaveBeenCalledWith("甲乙");
});

test("stuck input-based composing flag clears on non-composing Enter keyDown so mobile Return sends", () => {
	const onSend = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<Composer
				recipientName="Bot"
				draft="你好"
				onDraftChange={vi.fn()}
				onSend={onSend}
				disabled={false}
				disconnected={false}
				mobilePicker
				sendOnEnter
			/>
		</I18nextProvider>,
	);
	const input = screen.getByRole("textbox");
	fireEvent.input(input, { inputType: "insertCompositionText", data: "ni", isComposing: true });
	expect(input.dataset.composing).toBe("true");
	expect(fireEvent.keyDown(input, { key: "Enter", isComposing: false, keyCode: 13 })).toBe(false);
	expect(input.dataset.composing).toBeUndefined();
	expect(onSend).toHaveBeenCalledOnce();
});

test("empty mobile composer never shows the fullscreen expand button even with scrollHeight overhang", () => {
	const original = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "scrollHeight");
	Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
		configurable: true,
		get() {
			return 100;
		},
	});
	try {
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<Composer
					recipientName="Bot"
					draft=""
					onDraftChange={vi.fn()}
					onSend={vi.fn()}
					disabled={false}
					disconnected={false}
					mobilePicker
					sendOnEnter
				/>
			</I18nextProvider>,
		);
		expect(screen.queryByRole("button", { name: "展开输入框" })).not.toBeInTheDocument();
	} finally {
		if (original) Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", original);
	}
});

test("backspacing a short draft to empty does not swallow retyping the same text or call resetIosIme", () => {
	const changed = vi.fn();
	const postMessage = vi.fn();
	const webkitKey = "webkit" as const;
	const prevWebkit = (window as unknown as Record<string, unknown>)[webkitKey];
	(window as unknown as Record<string, unknown>)[webkitKey] = {
		messageHandlers: { yonderImeReset: { postMessage } },
	};
	try {
		const i18n = createI18n("zh-CN");
		const frame = (draft: string) => (
			<I18nextProvider i18n={i18n}>
				<Composer
					recipientName="Bot"
					scope="edit"
					draft={draft}
					onDraftChange={changed}
					onSend={vi.fn()}
					disabled={false}
					disconnected={false}
					mobilePicker
					sendOnEnter={false}
				/>
			</I18nextProvider>
		);
		const view = render(frame("好"));
		const input = screen.getByRole("textbox") as HTMLTextAreaElement;
		input.focus();
		fireEvent.input(input, { target: { value: "" }, inputType: "deleteContentBackward" });
		view.rerender(frame(""));
		expect(postMessage).not.toHaveBeenCalled();

		changed.mockClear();
		fireEvent.input(input, { target: { value: "好" }, inputType: "insertText", data: "好" });
		expect(input.value).toBe("好");
		expect(changed).toHaveBeenCalledWith("好");
	} finally {
		if (prevWebkit === undefined) delete (window as unknown as Record<string, unknown>)[webkitKey];
		else (window as unknown as Record<string, unknown>)[webkitKey] = prevWebkit;
	}
});

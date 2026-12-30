import { expect, test } from "vitest";
import { type ComposerViewStateInput, deriveComposerViewState } from "./composer-mode.ts";
import {
	classifyDomEvent,
	createSurfaceState,
	decideBeforeInput,
	decideKeyDown,
	markSendPending,
	reconcileDraftProp,
	startSurfaceComposition,
} from "./composer-surface-machine.ts";

test("reconcileDraftProp arms clearedSend and resetIme only when cleared after a matching send", () => {
	const initial = startSurfaceComposition(createSurfaceState("s1", "hello"), "composition");
	const sent = markSendPending(initial, "s1", "hello", 100);
	const afterSend = reconcileDraftProp(sent, {
		scope: "s1",
		draft: "",
		domValue: "hello",
		mobile: true,
		now: 120,
	});
	expect(afterSend.action).toEqual({
		type: "clearDom",
		resetIme: true,
		scheduleGuard: true,
		priorDraft: "hello",
	});
	expect(afterSend.state.composing).toBe(false);
	expect(afterSend.state.pendingSend).toBeNull();
	expect(afterSend.state.clearedSend).toEqual({ scope: "s1", text: "hello", at: 120 });

	const manualBackspace = reconcileDraftProp(createSurfaceState("s1", "好"), {
		scope: "s1",
		draft: "",
		domValue: "",
		mobile: true,
		now: 200,
	});
	expect(manualBackspace.action).toEqual({
		type: "clearDom",
		resetIme: false,
		scheduleGuard: false,
		priorDraft: "好",
	});
	expect(manualBackspace.state.clearedSend).toBeNull();
});

test("reconcileDraftProp preserves a genuinely new native edit and resets all guards on scope switch", () => {
	const sent = markSendPending(createSurfaceState("s1", "hello"), "s1", "hello", 100);
	const composingNew = startSurfaceComposition(sent, "composition");
	const preserved = reconcileDraftProp(composingNew, {
		scope: "s1",
		draft: "",
		domValue: "ni",
		mobile: true,
		now: 120,
	});
	expect(preserved.action).toEqual({ type: "none" });
	expect(preserved.state.composing).toBe("composition");

	const switched = reconcileDraftProp(composingNew, {
		scope: "s2",
		draft: "other",
		domValue: "ni",
		mobile: true,
		now: 150,
	});
	expect(switched.action).toEqual({ type: "writeDom", value: "other" });
	expect(switched.state.composing).toBe(false);
	expect(switched.state.pendingSend).toBeNull();
	expect(switched.state.clearedSend).toBeNull();
});

test("classifyDomEvent wipes post-send ghosts, strips leaked newlines, allows paste and single-char retype", () => {
	const afterSend = reconcileDraftProp(markSendPending(createSurfaceState("s1", "甲乙"), "s1", "甲乙", 100), {
		scope: "s1",
		draft: "",
		domValue: "甲乙",
		mobile: true,
		now: 120,
	}).state;

	expect(
		classifyDomEvent(afterSend, {
			scope: "s1",
			value: "甲乙",
			latestDraft: "",
			source: "compositionend",
			sending: false,
			now: 300,
		}),
	).toBe("wipe-ghost");

	expect(
		classifyDomEvent(afterSend, {
			scope: "s1",
			value: "甲乙",
			latestDraft: "",
			inputType: "insertText",
			source: "input",
			sending: false,
			now: 300,
		}),
	).toBe("wipe-ghost");

	expect(
		classifyDomEvent(afterSend, {
			scope: "s1",
			value: "甲乙",
			latestDraft: "",
			inputType: "insertFromPaste",
			source: "input",
			sending: false,
			now: 300,
		}),
	).toBe("accept");

	const shortSend = reconcileDraftProp(markSendPending(createSurfaceState("s1", "好"), "s1", "好", 100), {
		scope: "s1",
		draft: "",
		domValue: "好",
		mobile: true,
		now: 120,
	}).state;
	expect(
		classifyDomEvent(shortSend, {
			scope: "s1",
			value: "好",
			latestDraft: "",
			inputType: "insertText",
			source: "input",
			sending: false,
			now: 300,
		}),
	).toBe("accept");

	const pending = markSendPending(createSurfaceState("s1", "你好"), "s1", "你好", 100);
	expect(
		classifyDomEvent(pending, {
			scope: "s1",
			value: "你好\n",
			latestDraft: "你好",
			inputType: "insertText",
			source: "input",
			sending: true,
			now: 900,
		}),
	).toBe("strip-newline");

	expect(
		classifyDomEvent(pending, {
			scope: "s1",
			value: "你",
			latestDraft: "你",
			inputType: "deleteContentBackward",
			source: "input",
			sending: false,
			now: 200,
		}),
	).toBe("clear-guards");
});

test("decideBeforeInput handles WeType insertText newline and unstuck input composition", () => {
	const stuck = startSurfaceComposition(createSurfaceState("s1", "你好"), "input");
	expect(
		decideBeforeInput(stuck, {
			cancelable: true,
			defaultPrevented: false,
			isComposing: false,
			inputType: "insertText",
			data: "\n",
		}),
	).toEqual({ finishStaleInputComposing: true, shouldSend: true });

	const activeComposition = startSurfaceComposition(createSurfaceState("s1", "你好"), "composition");
	expect(
		decideBeforeInput(activeComposition, {
			cancelable: true,
			defaultPrevented: false,
			isComposing: false,
			inputType: "insertText",
			data: "\n",
		}),
	).toEqual({ finishStaleInputComposing: false, shouldSend: false });
});

test("decideKeyDown handles legacy WebKit 229, Shift+Enter, repeat Enter, and stuck input composition", () => {
	const stuck = startSurfaceComposition(createSurfaceState("s1", "你好"), "input");
	expect(
		decideKeyDown(stuck, {
			key: "Enter",
			shiftKey: false,
			repeat: false,
			isComposing: false,
			keyCode: 13,
			enterSends: true,
			hasCompletions: false,
		}),
	).toEqual({ finishStaleInputComposing: true, allowNativeEnter: false, outcome: "try-completion" });

	expect(
		decideKeyDown(createSurfaceState("s1", "你好"), {
			key: "Enter",
			shiftKey: false,
			repeat: false,
			isComposing: false,
			keyCode: 229,
			enterSends: true,
			hasCompletions: false,
		}),
	).toEqual({ finishStaleInputComposing: false, allowNativeEnter: true, outcome: "composing" });

	expect(
		decideKeyDown(createSurfaceState("s1", "你好"), {
			key: "Enter",
			shiftKey: true,
			repeat: false,
			isComposing: false,
			keyCode: 13,
			enterSends: true,
			hasCompletions: false,
		}),
	).toEqual({ finishStaleInputComposing: false, allowNativeEnter: true, outcome: "try-completion" });

	expect(
		decideKeyDown(createSurfaceState("s1", "你好"), {
			key: "Enter",
			shiftKey: false,
			repeat: true,
			isComposing: false,
			keyCode: 13,
			enterSends: true,
			hasCompletions: false,
		}),
	).toEqual({ finishStaleInputComposing: false, allowNativeEnter: false, outcome: "prevent-repeat" });
});

test("deriveComposerViewState computes mutually exclusive interaction modes", () => {
	const base: ComposerViewStateInput = {
		mobilePicker: true,
		voiceScope: null,
		scope: "s1",
		hasModelPicker: false,
		filesCount: 0,
		multiline: false,
		fullscreen: false,
		sendOnEnter: true,
		voiceActive: false,
		hasContent: true,
		voiceUnavailable: false,
		menuOpen: false,
		iosAttachmentsBusy: false,
		iosAttachmentsOpen: false,
		attachmentPending: false,
		hasAttachmentMenu: false,
		sending: false,
		hasSendVoice: true,
	};

	const textMode = deriveComposerViewState(base);
	expect(textMode.mode).toBe("text");
	expect(textMode.mobileSend).toBe(true);
	expect(textMode.showSend).toBe(false);
	expect(textMode.textHoldAvailable).toBe(true);

	const holdMode = deriveComposerViewState({ ...base, voiceScope: "s1" });
	expect(holdMode.mode).toBe("hold-to-talk");
	expect(holdMode.holdMode).toBe(true);
	expect(holdMode.showSend).toBe(false);
	expect(holdMode.textHoldAvailable).toBe(false);

	const attachmentMode = deriveComposerViewState({ ...base, iosAttachmentsOpen: true });
	expect(attachmentMode.mode).toBe("attachments");
	expect(attachmentMode.attachmentPanelOpen).toBe(true);

	const fullscreenMode = deriveComposerViewState({ ...base, fullscreen: true, iosAttachmentsOpen: true });
	expect(fullscreenMode.mode).toBe("fullscreen");
	expect(fullscreenMode.enterSends).toBe(false);
	expect(fullscreenMode.showSend).toBe(true);
});

export type ComposingMode = false | "input" | "composition";

export type DomEventSource = "input" | "compositionend" | "blur";

export interface SendGuard {
	scope: string;
	text: string;
	at: number;
}

export interface SurfaceState {
	scope: string;
	draft: string;
	composing: ComposingMode;
	allowNativeEnter: boolean;
	pendingSend: SendGuard | null;
	clearedSend: SendGuard | null;
}

export type ReconcileAction =
	| { type: "none" }
	| { type: "writeDom"; value: string }
	| { type: "clearDom"; resetIme: boolean; scheduleGuard: boolean; priorDraft: string };

export type DomEventClassification = "wipe-ghost" | "strip-newline" | "clear-guards" | "accept";

export interface BeforeInputDecision {
	finishStaleInputComposing: boolean;
	shouldSend: boolean;
}

export interface KeyDownDecision {
	finishStaleInputComposing: boolean;
	allowNativeEnter: boolean;
	outcome: "composing" | "prevent-repeat" | "try-completion" | "send" | "interrupt";
}

const GHOST_WINDOW_MS = 800;
const NEWLINE_LEAK_WINDOW_MS = 500;

export function isSameDraftText(value: string, expected: string): boolean {
	return value === expected || (Boolean(expected.trim()) && value.trim() === expected.trim());
}

export function createSurfaceState(scope: string, draft: string): SurfaceState {
	return {
		scope,
		draft,
		composing: false,
		allowNativeEnter: false,
		pendingSend: null,
		clearedSend: null,
	};
}

export function markSendPending(state: SurfaceState, scope: string, text: string, now: number): SurfaceState {
	return { ...state, pendingSend: { scope, text, at: now } };
}

export function clearSendGuards(state: SurfaceState): SurfaceState {
	if (!state.pendingSend && !state.clearedSend) return state;
	return { ...state, pendingSend: null, clearedSend: null };
}

export function shouldClearGuardsOnDraftEdit(state: SurfaceState, value: string): boolean {
	return Boolean(value && !isSameDraftText(value, state.clearedSend?.text ?? ""));
}

export function startSurfaceComposition(state: SurfaceState, source: "input" | "composition"): SurfaceState {
	return { ...state, composing: source };
}

export function endSurfaceComposition(state: SurfaceState): SurfaceState {
	if (!state.composing) return state;
	return { ...state, composing: false };
}

export function reconcileDraftProp(
	state: SurfaceState,
	input: { scope: string; draft: string; domValue: string; mobile: boolean; now: number },
): { state: SurfaceState; action: ReconcileAction } {
	const { scope, draft, domValue, mobile, now } = input;
	const priorScope = state.scope;
	const priorDraft = state.draft;

	if (priorScope !== scope) {
		const next: SurfaceState = {
			scope,
			draft,
			composing: false,
			allowNativeEnter: false,
			pendingSend: null,
			clearedSend: null,
		};
		return {
			state: next,
			action: domValue !== draft ? { type: "writeDom", value: draft } : { type: "none" },
		};
	}

	// An IME can start after Send but before the draft clears. Keep any genuinely new native edit.
	if (draft === "" && priorDraft !== "") {
		const clearedAfterSend = Boolean(
			state.pendingSend && state.pendingSend.scope === scope && isSameDraftText(state.pendingSend.text, priorDraft),
		);
		if (domValue === "" || isSameDraftText(domValue, priorDraft)) {
			const wasComposing = Boolean(state.composing);
			const next: SurfaceState = {
				...state,
				scope,
				draft,
				composing: false,
				pendingSend: null,
				clearedSend: clearedAfterSend ? { scope, text: priorDraft.trim(), at: now } : null,
			};
			return {
				state: next,
				action: {
					type: "clearDom",
					resetIme: clearedAfterSend && (wasComposing || mobile),
					scheduleGuard: clearedAfterSend,
					priorDraft,
				},
			};
		}
		if (!clearedAfterSend) {
			return {
				state: { ...state, scope, draft, pendingSend: null, clearedSend: null },
				action: { type: "none" },
			};
		}
		return { state: { ...state, scope, draft }, action: { type: "none" } };
	}

	const next: SurfaceState = { ...state, scope, draft };
	if (!state.composing && domValue !== draft) {
		return { state: next, action: { type: "writeDom", value: draft } };
	}
	return { state: next, action: { type: "none" } };
}

export function classifyDomEvent(
	state: SurfaceState,
	input: {
		scope: string;
		value: string;
		latestDraft: string;
		inputType?: string | undefined;
		source?: DomEventSource | undefined;
		sending: boolean;
		now: number;
	},
): DomEventClassification {
	const { scope, value, latestDraft, inputType, source = "input", sending, now } = input;
	const ghostSource =
		source === "compositionend" ||
		source === "blur" ||
		inputType === "insertCompositionText" ||
		inputType === "insertFromComposition" ||
		Boolean(state.composing);

	if (
		inputType !== "insertFromPaste" &&
		latestDraft === "" &&
		state.clearedSend &&
		state.clearedSend.scope === scope &&
		now - state.clearedSend.at < GHOST_WINDOW_MS &&
		value &&
		isSameDraftText(value, state.clearedSend.text) &&
		(ghostSource || (inputType === "insertText" && state.clearedSend.text.length >= 2))
	) {
		return "wipe-ghost";
	}

	if (
		state.pendingSend &&
		state.pendingSend.scope === scope &&
		(sending || now - state.pendingSend.at < NEWLINE_LEAK_WINDOW_MS) &&
		value !== state.pendingSend.text &&
		value.replace(/[\r\n]+$/, "") === state.pendingSend.text
	) {
		return "strip-newline";
	}

	if (
		source === "input" &&
		(inputType === "deleteContentBackward" || inputType === "deleteContentForward" || inputType === "deleteByCut")
	) {
		return "clear-guards";
	}

	return "accept";
}

export function decideBeforeInput(
	state: SurfaceState,
	input: {
		cancelable: boolean;
		defaultPrevented: boolean;
		isComposing: boolean;
		inputType: string;
		data: string | null;
	},
): BeforeInputDecision {
	const finishStaleInputComposing = state.composing === "input" && input.isComposing === false;
	const effectiveComposing = finishStaleInputComposing ? false : state.composing;
	const isNewline =
		input.inputType === "insertLineBreak" ||
		input.inputType === "insertParagraph" ||
		(input.inputType === "insertText" && (input.data === "\n" || input.data === "\r\n"));
	const shouldSend =
		input.cancelable &&
		!input.defaultPrevented &&
		!input.isComposing &&
		!effectiveComposing &&
		!state.allowNativeEnter &&
		isNewline;
	return { finishStaleInputComposing, shouldSend };
}

export function decideKeyDown(
	state: SurfaceState,
	input: {
		key: string;
		shiftKey: boolean;
		repeat: boolean;
		isComposing: boolean;
		keyCode: number;
		enterSends: boolean;
		hasCompletions: boolean;
	},
): KeyDownDecision {
	const finishStaleInputComposing = state.composing === "input" && !input.isComposing && input.keyCode !== 229;
	const effectiveComposing = finishStaleInputComposing ? false : state.composing;
	const confirming = Boolean(effectiveComposing || input.isComposing || input.keyCode === 229);
	const allowNativeEnter = input.key === "Enter" && (input.shiftKey || confirming);
	if (confirming) {
		return { finishStaleInputComposing, allowNativeEnter, outcome: "composing" };
	}
	const enter = input.key === "Enter" && !input.shiftKey;
	if (input.repeat && enter && (input.enterSends || input.hasCompletions)) {
		return { finishStaleInputComposing, allowNativeEnter, outcome: "prevent-repeat" };
	}
	return { finishStaleInputComposing, allowNativeEnter, outcome: "try-completion" };
}

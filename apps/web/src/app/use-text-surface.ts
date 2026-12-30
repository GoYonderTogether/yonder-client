import {
	type ChangeEvent,
	type CompositionEvent,
	type FocusEvent,
	type FormEvent,
	type KeyboardEvent,
	type RefObject,
	useCallback,
	useEffectEvent,
	useLayoutEffect,
	useRef,
} from "react";
import { resetIosIme } from "../lib/ios-ime-bridge.ts";
import {
	classifyDomEvent,
	clearSendGuards,
	createSurfaceState,
	type DomEventSource,
	decideBeforeInput,
	decideKeyDown,
	endSurfaceComposition,
	isSameDraftText,
	markSendPending,
	reconcileDraftProp,
	shouldClearGuardsOnDraftEdit,
	startSurfaceComposition,
} from "./composer-surface-machine.ts";

function syncComposingAttr(field: HTMLTextAreaElement, composing: boolean) {
	if (composing) field.dataset.composing = "true";
	else delete field.dataset.composing;
}

export interface UseTextSurfaceOptions {
	input: RefObject<HTMLTextAreaElement | null>;
	scope: string;
	draft: string;
	latestDraft: RefObject<string>;
	mobile: boolean;
	sending: boolean;
	mobileSend: boolean;
	enterSends: boolean;
	hasCompletions: boolean;
	isInsertingCompletion: () => boolean;
	onAcceptActiveCompletion: () => boolean;
	onCompletionKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
	onCompletionSync: (field: HTMLTextAreaElement, composing?: boolean) => void;
	onCompletionSuspend: () => void;
	onCompletionClose: () => void;
	onBeforeDraftChange: (value: string) => boolean;
	onDraftCommit: (value: string) => void;
	onSend: () => void;
	onInterrupt: () => void;
	onDomSync: (field: HTMLTextAreaElement, composing: boolean) => void;
	onFinishComposition: (field: HTMLTextAreaElement) => void;
	onScopeOrDraftChange: () => void;
}

/**
 * Single owner of `<textarea>` DOM synchronization, IME composition state,
 * `dataset.composing`, software-keyboard `beforeinput`, and post-send ghost guards.
 */
export function useTextSurface({
	input,
	scope,
	draft,
	latestDraft,
	mobile,
	sending,
	mobileSend,
	enterSends,
	hasCompletions,
	isInsertingCompletion,
	onAcceptActiveCompletion,
	onCompletionKeyDown,
	onCompletionSync,
	onCompletionSuspend,
	onCompletionClose,
	onBeforeDraftChange,
	onDraftCommit,
	onSend,
	onInterrupt,
	onDomSync,
	onFinishComposition,
	onScopeOrDraftChange,
}: UseTextSurfaceOptions) {
	const state = useRef(createSurfaceState(scope, draft));

	const isComposing = useCallback(() => Boolean(state.current.composing), []);
	const markSend = useCallback(
		(text: string) => {
			state.current = markSendPending(state.current, scope, text, performance.now());
		},
		[scope],
	);
	const clearGuards = useCallback(() => {
		state.current = clearSendGuards(state.current);
	}, []);

	const writeDomAndSync = useCallback(
		(field: HTMLTextAreaElement, value: string, composing: boolean) => {
			syncComposingAttr(field, composing);
			if (field.value !== value) field.value = value;
			field.scrollTop = 0;
			onDomSync(field, composing);
		},
		[onDomSync],
	);

	function handleStaleDom(field: HTMLTextAreaElement, inputType?: string, source: DomEventSource = "input"): boolean {
		const classification = classifyDomEvent(state.current, {
			scope,
			value: field.value,
			latestDraft: latestDraft.current,
			inputType,
			source,
			sending,
			now: performance.now(),
		});
		if (classification === "wipe-ghost") {
			state.current = endSurfaceComposition(state.current);
			writeDomAndSync(field, "", false);
			return true;
		}
		if (classification === "strip-newline" && state.current.pendingSend) {
			field.value = state.current.pendingSend.text;
			return true;
		}
		if (classification === "clear-guards") {
			state.current = clearSendGuards(state.current);
		}
		return false;
	}

	function updateDraft(field: HTMLTextAreaElement) {
		if (!onBeforeDraftChange(field.value)) {
			field.value = latestDraft.current;
			return;
		}
		if (shouldClearGuardsOnDraftEdit(state.current, field.value)) {
			state.current = clearSendGuards(state.current);
		}
		onDraftCommit(field.value);
	}

	function startComposition(field: HTMLTextAreaElement, source: "input" | "composition") {
		onInterrupt();
		state.current = startSurfaceComposition(state.current, source);
		syncComposingAttr(field, true);
		onCompletionSuspend();
	}

	function finishComposition(field: HTMLTextAreaElement) {
		if (!state.current.composing) return;
		state.current = endSurfaceComposition(state.current);
		syncComposingAttr(field, false);
		// Some keyboards deliver the committed value at compositionend or blur without a final input.
		if (field.value !== latestDraft.current) updateDraft(field);
		onFinishComposition(field);
	}

	useLayoutEffect(() => {
		const priorScope = state.current.scope;
		const priorDraft = state.current.draft;
		if (priorScope !== scope || priorDraft !== draft) onScopeOrDraftChange();
		const field = input.current;
		const result = reconcileDraftProp(state.current, {
			scope,
			draft,
			domValue: field?.value ?? draft,
			mobile,
			now: performance.now(),
		});
		state.current = result.state;
		if (!field) return;

		let frame = 0;
		if (priorScope !== scope) {
			syncComposingAttr(field, false);
			if (result.action.type === "writeDom") {
				field.value = result.action.value;
				field.scrollTop = 0;
			}
			return;
		}

		if (result.action.type === "clearDom") {
			const { resetIme, scheduleGuard, priorDraft: clearedDraft } = result.action;
			writeDomAndSync(field, "", false);
			if (scheduleGuard) {
				if (field === document.activeElement) {
					if (resetIme) resetIosIme();
					try {
						field.setSelectionRange(0, 0);
					} catch {
						// Ignore non-selectable field states.
					}
				}
				frame = requestAnimationFrame(() => {
					if (
						input.current === field &&
						latestDraft.current === "" &&
						field.value &&
						isSameDraftText(field.value, clearedDraft)
					) {
						state.current = endSurfaceComposition(state.current);
						writeDomAndSync(field, "", false);
					}
				});
			}
		} else if (result.action.type === "writeDom") {
			field.value = result.action.value;
			field.scrollTop = 0;
			onDomSync(field, Boolean(state.current.composing));
		}
		return () => cancelAnimationFrame(frame);
	}, [input, scope, draft, mobile, latestDraft, onDomSync, onScopeOrDraftChange, writeDomAndSync]);

	// Some software keyboards request a line break without an Enter keydown.
	const beforeInput = useEffectEvent((event: InputEvent) => {
		const decision = decideBeforeInput(state.current, {
			cancelable: event.cancelable,
			defaultPrevented: event.defaultPrevented,
			isComposing: event.isComposing,
			inputType: event.inputType,
			data: event.data,
		});
		if (decision.finishStaleInputComposing && input.current) {
			finishComposition(input.current);
		}
		if (!decision.shouldSend) return;
		event.preventDefault();
		if (onAcceptActiveCompletion()) return;
		onSend();
	});

	useLayoutEffect(() => {
		const field = input.current;
		if (!mobileSend || !field) return;
		const handleInput = (event: InputEvent) => beforeInput(event);
		field.addEventListener("beforeinput", handleInput);
		return () => field.removeEventListener("beforeinput", handleInput);
	}, [input, mobileSend]);

	const textareaHandlers = {
		onInputCapture: (event: FormEvent<HTMLTextAreaElement>) => {
			// Some keyboards only mark InputEvents. A same-value commit skips React onChange.
			const { isComposing: eventComposing, inputType } = event.nativeEvent as InputEvent;
			if (handleStaleDom(event.currentTarget, inputType)) return;
			if (eventComposing && !state.current.composing) startComposition(event.currentTarget, "input");
			if (eventComposing === false && state.current.composing === "input") {
				finishComposition(event.currentTarget);
				onCompletionSync(event.currentTarget);
			}
		},
		onChange: (event: ChangeEvent<HTMLTextAreaElement>) => {
			if (handleStaleDom(event.currentTarget, (event.nativeEvent as InputEvent).inputType)) return;
			if (isInsertingCompletion() || event.currentTarget.value === latestDraft.current) return;
			onInterrupt();
			updateDraft(event.currentTarget);
			onCompletionSync(event.currentTarget, Boolean(state.current.composing));
		},
		onBlur: (event: FocusEvent<HTMLTextAreaElement>) => {
			state.current = { ...state.current, allowNativeEnter: false };
			finishComposition(event.currentTarget);
			handleStaleDom(event.currentTarget, undefined, "blur");
			onCompletionClose();
		},
		onCompositionStart: (event: CompositionEvent<HTMLTextAreaElement>) => {
			startComposition(event.currentTarget, "composition");
		},
		onCompositionEnd: (event: CompositionEvent<HTMLTextAreaElement>) => {
			if (handleStaleDom(event.currentTarget, undefined, "compositionend")) return;
			if (!state.current.composing) return;
			finishComposition(event.currentTarget);
			onCompletionSync(event.currentTarget);
		},
		onKeyUp: () => {
			state.current = { ...state.current, allowNativeEnter: false };
		},
		onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
			const decision = decideKeyDown(state.current, {
				key: event.key,
				shiftKey: event.shiftKey,
				repeat: event.repeat,
				isComposing: event.nativeEvent.isComposing,
				keyCode: event.nativeEvent.keyCode,
				enterSends,
				hasCompletions,
			});
			state.current = { ...state.current, allowNativeEnter: decision.allowNativeEnter };
			if (decision.finishStaleInputComposing) finishComposition(event.currentTarget);
			// Legacy WebKit can fire compositionend before the confirming keydown, which still has keyCode 229.
			if (decision.outcome === "composing") {
				onInterrupt();
				return;
			}
			if (decision.outcome === "prevent-repeat") {
				event.preventDefault();
				return;
			}
			if (onCompletionKeyDown(event)) return;
			if (event.key === "Enter" && !event.shiftKey && enterSends) {
				event.preventDefault();
				onSend();
				return;
			}
			onInterrupt();
		},
	};

	return { isComposing, markSend, clearGuards, textareaHandlers };
}

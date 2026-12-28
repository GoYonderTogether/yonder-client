import type { RefObject } from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { TextEditRange } from "./completion/bindings.ts";
import { useVoiceInput } from "./use-voice-input.ts";

/** The span the current dictation revises; `text` is what the engine has produced so far. */
interface VoiceSession {
	sending?: boolean;
	scope: string;
	start: number;
	end: number;
	text: string;
	expectedStart: number;
	expectedEnd: number;
}

export interface ComposerVoiceOptions {
	/** A draft belongs to one conversation; a new scope ends any session in progress. */
	scope: string;
	conversationId?: string | undefined;
	draft: string;
	onDraftChange: (value: string, edit?: TextEditRange) => void;
	onSend: () => void;
	onError: (message: string) => void;
	/** The editor whose selection dictation replaces. */
	editor: RefObject<HTMLTextAreaElement | null>;
	sending: boolean;
	disabled: boolean;
	canSend: boolean;
	hasFiles: boolean;
	microphoneOccupied: boolean;
	onActivityChange?: ((active: boolean) => void) | undefined;
}

/**
 * Dictation inside the composer: the live session, its insertion span, and the wait that lets a
 * spoken sentence finish before the message leaves. Editing, a caret move or a new scope interrupts
 * the session, and only a completed recognition may release a pending send.
 */
export function useComposerVoice({
	scope,
	conversationId,
	draft,
	onDraftChange,
	onSend,
	onError,
	editor,
	sending,
	disabled,
	canSend,
	hasFiles,
	microphoneOccupied,
	onActivityChange,
}: ComposerVoiceOptions) {
	const [active, setActive] = useState(false);
	const voice = useVoiceInput(scope, conversationId);
	useLayoutEffect(() => {
		onActivityChange?.(voice.isListening);
	}, [voice.isListening, onActivityChange]);
	useLayoutEffect(() => () => onActivityChange?.(false), [onActivityChange]);
	const session = useRef<VoiceSession | null>(null);
	const latestDraft = useRef(draft);
	const latestSend = useRef(onSend);
	latestDraft.current = draft;
	latestSend.current = onSend;
	const cancel = voice.cancel;
	const interrupt = useCallback(() => {
		const current = session.current;
		if (!current) return;
		session.current = null;
		setActive(false);
		cancel();
	}, [cancel]);
	useLayoutEffect(
		() => () => {
			if (session.current?.scope === scope) interrupt();
		},
		[scope, interrupt],
	);
	function startVoice() {
		if (microphoneOccupied || session.current?.sending) return;
		const target = editor.current;
		if (!target) return;
		interrupt();
		const start = target.selectionStart;
		const end = target.selectionEnd;
		const current: VoiceSession = { scope, start, end, text: "", expectedStart: start, expectedEnd: end };
		session.current = current;
		setActive(true);
		onError("");
		void voice.start(
			(text) => {
				if (session.current !== current || (!text && !current.text)) return;
				const value = latestDraft.current;
				const next = value.slice(0, current.start) + text + value.slice(current.end);
				const edit = { start: current.start, end: current.end };
				current.end = current.start + text.length;
				current.text = text;
				current.expectedStart = current.expectedEnd = current.end;
				latestDraft.current = next;
				// Restore the caret before the browser reports the controlled value's selection change.
				flushSync(() => onDraftChange(next, edit));
				if (session.current === current) editor.current?.setSelectionRange(current.end, current.end);
			},
			(error) => {
				if (session.current !== current) return;
				if (error) onError(error);
				// A failed or empty recognition must not send stale text or a previous draft.
				if (current.sending && !error && current.text.trim()) return;
				session.current = null;
				setActive(false);
			},
		);
	}
	function pauseVoice() {
		const current = session.current;
		if (!current || current.sending) return;
		void voice.finish();
	}
	function send() {
		if (sending || session.current?.sending || disabled || (!canSend && !session.current)) return;
		const current = session.current;
		if (!current) {
			onSend();
			editor.current?.focus({ preventScroll: true });
			return;
		}
		current.sending = true;
		void voice.finish().then(() => {
			if (session.current !== current) return;
			interrupt();
			if (current.text.trim() && (latestDraft.current.trim() || hasFiles)) latestSend.current();
			editor.current?.focus({ preventScroll: true });
		});
	}
	/** True when the caret left the span dictation owns, which means the user took over. */
	function selectionMoved(target: HTMLTextAreaElement): boolean {
		const current = session.current;
		return (
			current !== null &&
			(target.selectionStart !== current.expectedStart || target.selectionEnd !== current.expectedEnd)
		);
	}
	return { voice, active, interrupt, startVoice, pauseVoice, send, latestDraft, selectionMoved };
}

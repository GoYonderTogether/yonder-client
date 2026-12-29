import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { haptic } from "../lib/haptics.ts";
import { isIosChatCaptureSupported } from "../lib/ios-chat-capture.ts";

type Gesture = {
	id: number | string;
	y: number;
	cancel: boolean;
	events: AbortController;
	wait?: { context: AudioContext | undefined; timer: ReturnType<typeof setTimeout> };
};

/** One owner for the hold button, the empty editor and keyboard activation. */
export function useHoldGesture(
	editor: RefObject<HTMLTextAreaElement | null>,
	buttonMode: boolean,
	disabled: boolean,
	held: boolean,
	actions: { start: (context?: AudioContext) => Promise<boolean>; cancel: () => void; finish: () => void },
) {
	const button = useRef<HTMLButtonElement>(null);
	const [cancelling, setCancelling] = useState(false);
	const start = useEffectEvent(actions.start);
	const allowed = useEffectEvent(() => !disabled && !held && !document.hidden);
	const current = useRef<Gesture | null>(null);
	const stop = useEffectEvent((send = false) => {
		const gesture = current.current;
		if (!gesture) return;
		current.current = null;
		gesture.events.abort();
		if (gesture.wait) {
			clearTimeout(gesture.wait.timer);
			void gesture.wait.context?.close().catch(() => {});
		} else if (!send || gesture.cancel || disabled || document.hidden) actions.cancel();
		else actions.finish();
	});

	useLayoutEffect(() => {
		if (disabled || (!held && !current.current?.wait)) stop();
	}, [disabled, held]);

	useLayoutEffect(() => {
		const target: HTMLElement | null = buttonMode ? button.current : (editor.current?.parentElement ?? null);
		if (!target) return;
		const abort = () => stop();
		function record(gesture: Gesture, context?: AudioContext) {
			void start(context).then((started) => {
				if (!started && current.current === gesture) abort();
			});
		}
		function begin(id: Gesture["id"], y = 0) {
			const gesture: Gesture = { id, y, cancel: false, events: new AbortController() };
			current.current = gesture;
			setCancelling(false);
			const signal = gesture.events.signal;
			const options = { capture: true, signal };
			window.addEventListener("blur", abort, { signal });
			window.addEventListener("pagehide", abort, options);
			window.addEventListener("popstate", abort, options);
			function interrupt(event: Event) {
				event.preventDefault();
				event.stopImmediatePropagation();
				abort();
			}
			const hide = () => {
				if (document.hidden) abort();
			};
			const onEscape = (event: KeyboardEvent) => {
				if (event.key === "Escape") interrupt(event);
			};
			document.addEventListener("visibilitychange", hide, options);
			window.addEventListener("yonder-native-tab", interrupt, options);
			window.addEventListener("pointerdown", interrupt, options);
			window.addEventListener("keydown", onEscape, options);
			return gesture;
		}

		function down(event: PointerEvent) {
			if (current.current || event.button !== 0 || !event.isPrimary) return;
			const input = editor.current;
			if (!buttonMode) {
				// The surface also contains the fullscreen toggle and completion popup.
				if (event.target !== target && event.target !== input) return;
				if (!input || input.value || document.activeElement === input) return;
				if (event.pointerType === "mouse" || (!globalThis.AudioContext && !isIosChatCaptureSupported()) || !allowed()) {
					if (event.target === target && input.dataset.textHold) {
						event.preventDefault();
						input.focus({ preventScroll: true });
						input.click();
					}
					return;
				}
			} else if (!allowed()) return;
			event.preventDefault();
			const { pointerId: id, clientY: y, clientX: x } = event;
			const gesture = begin(id, y);
			const options = { capture: true, signal: gesture.events.signal };
			// WebKit can retarget a release when a keyboard or a system sheet appears.
			// Capture on window as well, independent of button visibility or React commit timing.
			const lost = (e: PointerEvent) => {
				if (e.pointerId === id) abort();
			};
			window.addEventListener("lostpointercapture", lost, options);
			window.addEventListener("pointercancel", lost, options);
			function move(e: PointerEvent) {
				if (e.pointerId !== id) return;
				if (gesture.wait) {
					if (Math.hypot(e.clientX - x, e.clientY - y) > 10) abort();
					return;
				}
				const next = y - e.clientY >= (gesture.cancel ? 38 : 54);
				if (next === gesture.cancel) return;
				gesture.cancel = next;
				haptic("selection");
				setCancelling(next);
			}
			function up(e: PointerEvent) {
				if (e.pointerId !== id) return;
				const tap = gesture.wait && allowed();
				// Only a deliberate move back can re-arm sending, never a stale up coordinate.
				stop(y - e.clientY < 54);
				if (tap && input) {
					// Suppressing the iOS callout also suppresses touch-generated clicks.
					// A short tap must still open the contextual Bot sheet.
					input.focus({ preventScroll: true });
					input.click();
				}
			}
			window.addEventListener("pointermove", move, options);
			window.addEventListener("pointerup", up, options);
			if (event.pointerType === "touch") {
				// A missing pointerup is an interruption, never consent to send.
				const ended = () =>
					setTimeout(() => {
						if (current.current === gesture) abort();
					}, 0);
				window.addEventListener("touchcancel", abort, options);
				window.addEventListener("touchend", ended, options);
			}
			// Touch and pen already capture implicitly. Mouse may leave the browser window.
			if (event.pointerType === "mouse" && event.isTrusted) target?.setPointerCapture(id);
			if (buttonMode) return record(gesture);
			const at = performance.now();
			let context: AudioContext | undefined;
			try {
				if (!isIosChatCaptureSupported()) {
					context = new AudioContext();
					void context.resume().catch(() => {});
				}
			} catch {
				abort();
				input?.focus({ preventScroll: true });
				return;
			}
			const timer = setTimeout(
				() => {
					if (!allowed() || input?.value || input === document.activeElement) return abort();
					delete gesture.wait;
					record(gesture, context);
				},
				Math.max(0, 220 - (performance.now() - at)),
			);
			gesture.wait = { context, timer };
		}

		function key(event: KeyboardEvent) {
			if (event.key !== " " && event.key !== "Enter") return;
			event.preventDefault();
			if (event.type === "keyup") {
				if (current.current?.id === event.key) stop(true);
			} else if (!event.repeat && !current.current && allowed()) {
				record(begin(event.key));
			}
		}
		function click(event: MouseEvent) {
			if (event.detail !== 0) return;
			if (current.current?.id === "assistive") stop(true);
			else if (!current.current && allowed()) {
				record(begin("assistive"));
			}
		}
		const listeners = new AbortController();
		const options = { signal: listeners.signal };
		target.addEventListener("pointerdown", down, options);
		// WKWebView may still invoke the loupe after a cancelled pointerdown. Only intercept
		// the active hold, leaving ordinary text editing and chat selections untouched.
		function suppress(event: Event) {
			if (current.current) event.preventDefault();
		}
		target.addEventListener("touchstart", suppress, { ...options, passive: false });
		target.addEventListener("selectstart", suppress, options);
		target.addEventListener("contextmenu", suppress, options);
		if (buttonMode) {
			target.addEventListener("keydown", key, options);
			target.addEventListener("keyup", key, options);
			target.addEventListener("click", click, options);
			target.addEventListener("blur", abort, options);
		}
		return () => {
			listeners.abort();
			abort();
		};
	}, [buttonMode, editor]);
	return { button, cancelling };
}

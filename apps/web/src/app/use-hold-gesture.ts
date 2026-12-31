import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { haptic } from "../lib/haptics.ts";
import { isIosChatCaptureSupported } from "../lib/ios-chat-capture.ts";
import { trackHeldTouches } from "./held-touches.ts";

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
	actions: {
		start: (context?: AudioContext) => Promise<boolean>;
		cancel: () => void;
		interrupt: () => void;
		finish: () => void;
	},
	surface?: RefObject<HTMLElement | null>,
) {
	const button = useRef<HTMLButtonElement>(null);
	const [cancelling, setCancelling] = useState(false);
	const start = useEffectEvent(actions.start);
	const allowed = useEffectEvent(() => !disabled && !held && !document.hidden);
	const current = useRef<Gesture | null>(null);
	const suppressClick = useRef(false);
	const stop = useEffectEvent((reason: "release" | "discard" | "interrupt" = "interrupt") => {
		const gesture = current.current;
		if (!gesture) return;
		current.current = null;
		gesture.events.abort();
		if (gesture.wait) {
			clearTimeout(gesture.wait.timer);
			void gesture.wait.context?.close().catch(() => {});
		} else {
			suppressClick.current = true;
			if (reason === "release" && !disabled && !document.hidden) actions.finish();
			else if (reason === "discard") actions.cancel();
			else actions.interrupt();
		}
	});

	useLayoutEffect(() => {
		if (disabled || (!held && !current.current?.wait)) stop();
	}, [disabled, held]);

	useLayoutEffect(() => {
		const target: HTMLElement | null = buttonMode
			? button.current
			: (surface?.current ?? editor.current?.parentElement ?? null);
		if (!target) return;
		const isFocused = (input: HTMLTextAreaElement) => document.activeElement === input && input.matches(":focus");
		const focusEditor = (input: HTMLTextAreaElement) => {
			input.focus({ preventScroll: true });
			input.click();
		};
		const suppressTrailingTap = () => {
			// Survives listeners.abort() if focusEditor() synchronously opens a sheet and unmounts this composer.
			const guard = new AbortController();
			const { signal } = guard;
			const timer = setTimeout(() => guard.abort(), 400);
			const done = () => {
				clearTimeout(timer);
				guard.abort();
			};
			const blockMouse = (event: Event) => {
				event.preventDefault();
				event.stopImmediatePropagation();
			};
			const blockClick = (event: MouseEvent) => {
				if (event.detail === 0) return;
				event.preventDefault();
				event.stopImmediatePropagation();
				done();
			};
			window.addEventListener("pointerdown", done, { capture: true, signal });
			window.addEventListener("mousedown", blockMouse, { capture: true, signal });
			window.addEventListener("click", blockClick, { capture: true, signal });
		};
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
			const hide = () => {
				if (document.hidden) abort();
			};
			const onEscape = (event: KeyboardEvent) => {
				if (event.key !== "Escape") return;
				event.preventDefault();
				event.stopImmediatePropagation();
				stop("discard");
			};
			document.addEventListener("visibilitychange", hide, options);
			window.addEventListener("yonder-native-tab", abort, options);
			window.addEventListener("keydown", onEscape, options);
			return gesture;
		}

		function down(event: PointerEvent) {
			if (current.current || event.button !== 0 || !event.isPrimary) return;
			const input = editor.current;
			if (!buttonMode) {
				// The surface also contains the fullscreen toggle and completion popup.
				if (event.target !== target && event.target !== input) return;
				suppressClick.current = false;
				if (!input || input.value || isFocused(input)) return;
				if (event.pointerType === "mouse" || (!globalThis.AudioContext && !isIosChatCaptureSupported()) || !allowed()) {
					if (event.target === target && input.dataset.textHold && event.pointerType === "mouse") {
						event.preventDefault();
						focusEditor(input);
					}
					return;
				}
			} else {
				suppressClick.current = false;
				if (!allowed()) return;
				event.preventDefault();
			}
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
				const tap = Boolean(gesture.wait && allowed());
				// Only a deliberate move back can re-arm sending, never a stale up coordinate.
				stop(gesture.cancel || y - e.clientY >= 54 ? "discard" : "release");
				if (tap && input) {
					// Suppressing the iOS callout also suppresses touch-generated clicks.
					// A short tap must still open the contextual Bot sheet.
					focusEditor(input);
					if (event.pointerType === "touch") suppressTrailingTap();
				}
			}
			window.addEventListener("pointermove", move, options);
			window.addEventListener("pointerup", up, options);
			if (event.pointerType === "touch") {
				trackHeldTouches(gesture.events.signal, () => {
					if (current.current === gesture) abort();
				});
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
				current.current = null;
				gesture.events.abort();
				input?.focus({ preventScroll: true });
				return;
			}
			const timer = setTimeout(
				() => {
					if (!allowed() || input?.value || (input && isFocused(input))) return abort();
					delete gesture.wait;
					suppressClick.current = true;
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
				if (current.current?.id === event.key) stop("release");
			} else if (!event.repeat && !current.current && allowed()) {
				record(begin(event.key));
			}
		}
		function click(event: MouseEvent) {
			if (event.detail !== 0) return;
			if (current.current?.id === "assistive") stop("release");
			else if (!current.current && allowed()) {
				record(begin("assistive"));
			}
		}
		const listeners = new AbortController();
		const options = { signal: listeners.signal };
		target.addEventListener("pointerdown", down, options);
		// Only cancel touchstart once a hold is active (buttonMode or past the 220ms wait).
		// Cancelling touchstart during the tap-vs-hold wait keeps a cold iOS WKWebView from
		// activating (document.hasFocus() stays false) and prevents the software keyboard from opening.
		function suppressTouchStart(event: Event) {
			if (current.current && !current.current.wait) event.preventDefault();
		}
		function suppress(event: Event) {
			if (current.current) event.preventDefault();
		}
		function surfaceClick(event: MouseEvent) {
			const input = editor.current;
			if (event.target !== target || current.current || !input || !input.dataset.textHold) return;
			if (suppressClick.current) {
				suppressClick.current = false;
				if (event.detail !== 0) return;
			}
			if (isFocused(input)) return;
			focusEditor(input);
		}
		target.addEventListener("touchstart", suppressTouchStart, { ...options, passive: false });
		target.addEventListener("selectstart", suppress, options);
		target.addEventListener("contextmenu", suppress, options);
		if (buttonMode) {
			target.addEventListener("keydown", key, options);
			target.addEventListener("keyup", key, options);
			target.addEventListener("click", click, options);
			target.addEventListener(
				"blur",
				() => {
					if (typeof current.current?.id === "string") abort();
				},
				options,
			);
		} else {
			target.addEventListener("click", surfaceClick, options);
		}
		return () => {
			listeners.abort();
			abort();
		};
	}, [buttonMode, editor, surface]);
	return { button, cancelling };
}

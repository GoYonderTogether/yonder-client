import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { useEffect, useRef, useState } from "react";

const PRESS_MS = 150;
const HOLD_MS = 450;
const MOVE_PX = 8;

export interface MenuPoint {
	x: number;
	y: number;
	from: HTMLElement;
	/** What was pressed, so a row can depend on it (an attachment's own download row). */
	target: EventTarget | null;
	/** A finger opened this (long press), not a mouse; the menu is lifted off the finger. */
	pointerType?: "touch" | "pen" | "mouse";
	selectText?: boolean;
}

type Press = {
	id: number;
	x: number;
	y: number;
	feedback: ReturnType<typeof setTimeout>;
	hold: ReturnType<typeof setTimeout>;
};

function clearPress(press: Press | null) {
	if (!press) return;
	clearTimeout(press.feedback);
	clearTimeout(press.hold);
}

/** One context-menu gesture for touch, pen, mouse and keyboard; optional WeChat-style double-tap expand. */
export function useLongPress(
	onOpen: ((point: MenuPoint) => void) | undefined,
	ignore?: (target: EventTarget, touch: boolean) => boolean,
	onDoubleTap?: (bubble: HTMLElement) => void,
) {
	const press = useRef<Press | null>(null);
	const tap = useRef<{ at: number; x: number; y: number } | null>(null);
	const clickGuard = useRef<AbortController | null>(null);
	const touchPointer = useRef(false);
	const [pressed, setPressed] = useState(false);
	useEffect(
		() => () => {
			clearPress(press.current);
			clickGuard.current?.abort();
		},
		[],
	);
	const swallowClick = () => {
		clickGuard.current?.abort();
		const guard = new AbortController();
		clickGuard.current = guard;
		const stop = () => guard.abort();
		const options = { signal: guard.signal, capture: true };
		// Touch can hit-test its compatibility click after the menu has covered the trigger.
		document.addEventListener("mousedown", (event) => event.preventDefault(), options);
		document.addEventListener(
			"click",
			(event) => {
				event.preventDefault();
				event.stopImmediatePropagation();
				stop();
			},
			options,
		);
		document.addEventListener("pointerdown", stop, options);
		document.addEventListener("keydown", stop, options);
	};
	const cancel = () => {
		clearPress(press.current);
		press.current = null;
		setPressed(false);
	};
	const finish = (event: PointerEvent<HTMLElement>) => {
		if (event.pointerId === press.current?.id) cancel();
	};
	const doubleTapBubble = (target: EventTarget | null) => {
		if (!(target instanceof Element)) return null;
		if (target.closest("a,button,pre,[data-long-message-control]")) return null;
		return target.closest<HTMLElement>(".message-bubble");
	};
	const handlers = onOpen
		? {
				onPointerDown: (event: PointerEvent<HTMLElement>) => {
					if (!event.isPrimary) {
						cancel();
						tap.current = null;
						return;
					}
					touchPointer.current = event.pointerType !== "mouse";
					if (!touchPointer.current || event.button !== 0 || ignore?.(event.target, true)) {
						tap.current = null;
						return;
					}
					cancel();
					const { clientX: x, clientY: y, currentTarget: from, pointerId: id, target } = event;
					press.current = {
						id,
						x,
						y,
						feedback: setTimeout(() => {
							if (target instanceof Element && target.closest("a, pre, [data-message-reference], [data-attachment-id]"))
								return;
							setPressed(true);
						}, PRESS_MS),
						hold: setTimeout(() => {
							cancel();
							swallowClick();
							onOpen({ x, y, from, target, pointerType: event.pointerType });
						}, HOLD_MS),
					};
				},
				onPointerMove: (event: PointerEvent<HTMLElement>) => {
					const start = press.current;
					if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_PX)
						cancel();
				},
				onPointerUp: (event: PointerEvent<HTMLElement>) => {
					const wasTap = press.current?.id === event.pointerId;
					finish(event);
					if (!onDoubleTap || !wasTap || event.pointerType === "mouse") {
						tap.current = null;
						return;
					}
					const bubble = doubleTapBubble(event.target);
					if (!bubble) {
						tap.current = null;
						return;
					}
					const { clientX: x, clientY: y, timeStamp: at } = event;
					const last = tap.current;
					if (last && at - last.at < 330 && Math.hypot(x - last.x, y - last.y) < 28) {
						tap.current = null;
						swallowClick();
						onDoubleTap(bubble);
					} else tap.current = { at, x, y };
				},
				onPointerCancel: finish,
				onLostPointerCapture: finish,
				onPointerLeave: finish,
				onContextMenu: (event: MouseEvent<HTMLElement>) => {
					if (event.defaultPrevented || ignore?.(event.target, touchPointer.current)) return;
					event.preventDefault();
					event.stopPropagation();
					if (touchPointer.current) return;
					onOpen({
						x: event.clientX,
						y: event.clientY,
						from:
							(event.target instanceof Element && event.target.closest<HTMLElement>("button, [tabindex]")) ||
							event.currentTarget,
						target: event.target,
						pointerType: "mouse",
					});
				},
				onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
					if (event.defaultPrevented) return;
					if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
					const from = event.target;
					if (!(from instanceof HTMLElement)) return;
					// Let child controls keep their native editing and link menus.
					if (
						from !== event.currentTarget &&
						(from.isContentEditable || from.matches("a[href], textarea, input, select"))
					)
						return;
					event.preventDefault();
					event.stopPropagation();
					const { right, top } = from.getBoundingClientRect();
					onOpen({ x: right, y: top, from, target: event.target });
				},
			}
		: {};
	return { handlers, pressed };
}

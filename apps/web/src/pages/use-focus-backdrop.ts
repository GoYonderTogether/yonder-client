import { type MouseEvent, type PointerEvent, useRef } from "react";

// Only the empty layout boxes are dismissible. A bubble, link, control, timestamp,
// or a portal such as the long-press menu must never count as the backdrop.
function blank(target: EventTarget, container: HTMLElement) {
	return (
		target instanceof HTMLElement &&
		container.contains(target) &&
		target.matches("[data-focus-space], .message-run, .message-run-messages, article[data-message-id]")
	);
}

export function useFocusBackdrop(exit: () => void) {
	const start = useRef<{ id: number; x: number; y: number; at: number; released: boolean } | null>(null);
	const cancel = () => {
		start.current = null;
	};
	const moved = (event: PointerEvent<HTMLElement>) => {
		const down = start.current;
		if (down && (event.pointerId !== down.id || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6))
			cancel();
	};
	return {
		onPointerDownCapture(event: PointerEvent<HTMLElement>) {
			cancel();
			if (event.button !== 0 || !event.isPrimary || !blank(event.target, event.currentTarget)) return;
			const selection = window.getSelection();
			if (selection && !selection.isCollapsed) {
				selection.removeAllRanges();
				return;
			}
			const bounds = event.currentTarget.getBoundingClientRect();
			if (event.clientX >= bounds.left + event.currentTarget.clientWidth) return;
			start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, released: false };
		},
		onPointerMoveCapture: moved,
		onPointerCancelCapture: cancel,
		onWheelCapture: cancel,
		onScrollCapture: cancel,
		onPointerUpCapture(event: PointerEvent<HTMLElement>) {
			moved(event);
			const down = start.current;
			if (down && event.timeStamp - down.at < 450 && blank(event.target, event.currentTarget)) down.released = true;
		},
		onClick(event: MouseEvent<HTMLElement>) {
			const down = start.current;
			cancel();
			if (
				down?.released &&
				!event.defaultPrevented &&
				!window.getSelection()?.toString() &&
				blank(event.target, event.currentTarget)
			)
				exit();
		},
	};
}

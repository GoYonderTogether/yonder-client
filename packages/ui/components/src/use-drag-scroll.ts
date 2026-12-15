import { type RefObject, useCallback } from "react";

/** Opt in on strips of controls. Leave touch and two-axis trackpad gestures to the browser. */
export function useDragScroll<T extends HTMLElement>(axis: "x" | "y", ref?: RefObject<T | null>) {
	return useCallback(
		(el: T | null) => {
			if (!el) return;
			if (ref) ref.current = el;
			const horizontal = axis === "x";
			const position = horizontal ? "scrollLeft" : "scrollTop";
			const controller = new AbortController();
			const { signal } = controller;
			let gesture: AbortController | undefined;
			let dragged = false;

			el.addEventListener(
				"pointerdown",
				(down) => {
					if (down.button !== 0) return;
					gesture?.abort();
					dragged = false;
					if (down.pointerType !== "mouse" || down.ctrlKey || down.metaKey) return;
					if (horizontal ? el.scrollWidth <= el.clientWidth : el.scrollHeight <= el.clientHeight) return;
					if (
						!(down.target instanceof Element) ||
						down.target.closest("input:not([type=radio]), textarea, [contenteditable]")
					)
						return;
					const initial = el[position];
					gesture = new AbortController();
					const options = { signal: gesture.signal, capture: true };
					// Listen only during a gesture. Capturing the pointer on press would activate
					// a button even when the mouse was released outside its bounds.
					const move = (event: PointerEvent) => {
						if (event.pointerId !== down.pointerId) return;
						const dx = down.clientX - event.clientX;
						const dy = down.clientY - event.clientY;
						if (!dragged && Math.max(Math.abs(dx), Math.abs(dy)) < 5) return;
						dragged = true;
						el[position] = initial + (horizontal ? dx : dy);
					};
					const end = (event: PointerEvent) => {
						if (event.pointerId === down.pointerId) gesture?.abort();
					};
					el.addEventListener("dragstart", (event) => event.preventDefault(), options);
					window.addEventListener("pointermove", move, options);
					window.addEventListener("pointerup", end, options);
					window.addEventListener("pointercancel", end, options);
					window.addEventListener("blur", () => gesture?.abort(), { signal: gesture.signal });
				},
				{ signal },
			);
			el.addEventListener(
				"click",
				(event) => {
					if (!dragged || !event.detail) return;
					dragged = false;
					event.preventDefault();
					event.stopPropagation();
				},
				{ signal, capture: true },
			);

			if (horizontal)
				el.addEventListener(
					"wheel",
					(event) => {
						if (
							!event.cancelable ||
							event.defaultPrevented ||
							event.ctrlKey ||
							event.metaKey ||
							event.shiftKey ||
							event.deltaX ||
							!event.deltaY
						)
							return;
						if (el.scrollWidth <= el.clientWidth || el.scrollHeight > el.clientHeight) return;
						const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
						const before = el.scrollLeft;
						el.scrollLeft += event.deltaY * unit;
						// At either end, hand the wheel back to the surrounding page.
						if (el.scrollLeft !== before) event.preventDefault();
					},
					{ signal, passive: false },
				);
			return () => {
				gesture?.abort();
				controller.abort();
				if (ref) ref.current = null;
			};
		},
		[axis, ref],
	);
}

import { useEffectEvent, useLayoutEffect } from "react";
import { isForeground } from "../lib/foreground.ts";

/** Listen on the actual chat viewport so React portals and the surrounding shell stay outside. */
export function useReadOnChatClick(
	viewport: () => HTMLElement | null | undefined,
	conversationId: string | null,
	markRead: () => void,
) {
	const read = useEffectEvent(markRead);
	useLayoutEffect(() => {
		if (!conversationId) return;
		const scroll = viewport();
		if (!scroll) return;
		let press: PointerEvent | undefined;
		const controller = new AbortController();
		const options = { capture: true, passive: true, signal: controller.signal };
		const cancel = () => {
			press = undefined;
		};
		scroll.addEventListener(
			"pointerdown",
			(event) => {
				press = event.isTrusted && event.isPrimary && event.button === 0 ? event : undefined;
			},
			options,
		);
		scroll.addEventListener(
			"pointermove",
			(event) => {
				if (
					press?.pointerId === event.pointerId &&
					Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 8
				)
					cancel();
			},
			options,
		);
		scroll.addEventListener("pointercancel", cancel, options);
		scroll.addEventListener("dragstart", cancel, options);
		scroll.addEventListener("contextmenu", cancel, options);
		scroll.addEventListener(
			"click",
			(event) => {
				const clicked = Boolean(press && event.isTrusted && event.detail > 0 && event.button === 0);
				cancel();
				if (
					clicked &&
					isForeground() &&
					!scroll.closest("[inert], [hidden], [aria-hidden=true]") &&
					scroll.ownerDocument.getSelection()?.isCollapsed !== false
				)
					read();
			},
			options,
		);
		return () => controller.abort();
	}, [conversationId, viewport]);
}

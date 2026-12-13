/**
 * Dispatch Escape, the system's Back and a swipe to the topmost active layer; buttons and history
 * use the same callback. Layout cleanup removes an exiting layer before another press can reach its
 * stale callback.
 */
import { useLayoutEffect, useRef } from "react";

interface ActiveLayer {
	priority: number;
	dismiss: () => void;
}

const activeLayers: ActiveLayer[] = [];

/** The topmost open layer, the one Escape, the system's Back and a gesture close first. */
export function topLayer<T extends { priority: number }>(layers: readonly T[]): T | null {
	return layers.reduce<T | null>((top, layer) => (!top || layer.priority >= top.priority ? layer : top), null);
}

/** Whether any layer is open, so the system's Back should close one before it moves history. */
export function hasOpenLayer(): boolean {
	return activeLayers.length > 0;
}

/** Closes the topmost open layer. False when nothing is open, so the caller can carry on outward. */
export function dismissTopLayer(): boolean {
	const top = topLayer(activeLayers);
	if (!top) return false;
	top.dismiss();
	return true;
}

function onEscape(event: KeyboardEvent) {
	if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented && dismissTopLayer()) {
		event.preventDefault();
	}
}

export function useDismiss(active: boolean, onDismiss: () => void, priority = 0): void {
	const dismiss = useRef(onDismiss);
	dismiss.current = onDismiss;
	useLayoutEffect(() => {
		if (!active) return;
		const layer: ActiveLayer = { priority, dismiss: () => dismiss.current() };
		activeLayers.push(layer);
		if (activeLayers.length === 1) window.addEventListener("keydown", onEscape);
		return () => {
			activeLayers.splice(activeLayers.indexOf(layer), 1);
			if (!activeLayers.length) window.removeEventListener("keydown", onEscape);
		};
	}, [active, priority]);
}

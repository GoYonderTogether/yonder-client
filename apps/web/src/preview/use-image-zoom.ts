import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

interface WebKitGestureEvent extends Event {
	scale: number;
}

const clamp = (value: number) => Math.max(0.25, Math.min(8, value));

/** Paint the original at the latest real size each frame; don't let WebKit zoom the whole viewport. */
export function useImageZoom(area: RefObject<HTMLElement | null>, captureDesktopPinch: boolean) {
	const [scale, setScale] = useState(1);
	const requested = useRef(1);
	const frame = useRef<number | null>(null);
	const zoom = useCallback((value: number) => {
		if (!Number.isFinite(value)) return;
		requested.current = clamp(value);
		if (frame.current !== null) return;
		frame.current = requestAnimationFrame(() => {
			frame.current = null;
			setScale(requested.current);
		});
	}, []);

	useEffect(() => {
		const element = area.current;
		if (!element) return;
		let pinchStart: number | null = null;
		const wheel = (event: WheelEvent) => {
			event.preventDefault();
			if (pinchStart === null) zoom(requested.current * Math.exp(-event.deltaY * 0.002));
		};
		const start = (event: Event) => {
			event.preventDefault();
			pinchStart = requested.current;
		};
		const change = (event: Event) => {
			event.preventDefault();
			if (pinchStart !== null) zoom(pinchStart * (event as WebKitGestureEvent).scale);
		};
		const end = (event: Event) => {
			event.preventDefault();
			pinchStart = null;
		};
		element.addEventListener("wheel", wheel, { passive: false });
		if (captureDesktopPinch) {
			element.addEventListener("gesturestart", start, { passive: false });
			element.addEventListener("gesturechange", change, { passive: false });
			element.addEventListener("gestureend", end, { passive: false });
		}
		return () => {
			element.removeEventListener("wheel", wheel);
			element.removeEventListener("gesturestart", start);
			element.removeEventListener("gesturechange", change);
			element.removeEventListener("gestureend", end);
			if (frame.current !== null) {
				cancelAnimationFrame(frame.current);
				frame.current = null;
			}
		};
	}, [area, captureDesktopPinch, zoom]);

	return { scale, requested, zoom };
}

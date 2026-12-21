import { useLayoutEffect, useState } from "react";

export interface OverlayBox {
	/** The scroller's visible top inside the frame, below any native header that floats over it. */
	top: number;
	bottom: number;
}

/** Keep the rail between the actual header and dock, including changing native insets. */
export function useOverlayBox(scroller: HTMLElement | null) {
	const [box, setBox] = useState<OverlayBox | null>(null);
	useLayoutEffect(() => {
		const frame = scroller?.parentElement;
		if (!scroller || !frame) return;
		const measure = () => {
			const outer = frame.getBoundingClientRect();
			const view = scroller.getBoundingClientRect();
			const style = getComputedStyle(scroller);
			const padTop = Number.parseFloat(style.paddingTop) || 0;
			const padBottom = Number.parseFloat(style.paddingBottom) || 0;
			const next = {
				top: view.top - outer.top + padTop,
				bottom: outer.bottom - view.bottom + padBottom,
			};
			setBox((current) => (current?.top === next.top && current.bottom === next.bottom ? current : next));
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(scroller);
		return () => observer.disconnect();
	}, [scroller]);
	return box;
}

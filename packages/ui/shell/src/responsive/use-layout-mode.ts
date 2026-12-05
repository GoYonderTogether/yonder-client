import { type RefObject, useLayoutEffect, useState } from "react";
import { type LayoutMode, layoutMode } from "./layout-mode.ts";

/** Use the application's content width, not the host's media query or screen width. */
export function useLayoutWidth(ref: RefObject<HTMLElement | null>, fallbackWidth: number): number {
	const [width, setWidth] = useState(() => (typeof window === "undefined" ? fallbackWidth : window.innerWidth));
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setWidth(entry.contentRect.width);
		});
		observer.observe(element);
		setWidth(element.getBoundingClientRect().width || fallbackWidth);
		return () => observer.disconnect();
	}, [ref, fallbackWidth]);
	return width;
}

export function useLayoutMode(ref: RefObject<HTMLElement | null>, fallbackWidth = 1024, desktop = false): LayoutMode {
	return layoutMode(useLayoutWidth(ref, fallbackWidth), desktop);
}

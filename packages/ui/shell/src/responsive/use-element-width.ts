import type { RefObject } from "react";
import { useLayoutEffect, useState } from "react";

/**
 * Watch one element's width. `useLayoutMode` answers which of four layouts fits; a page that names
 * its own breakpoint in CSS units (DESIGN 3.1's 60rem for the recording side page) needs the number,
 * not the bucket, so it can compare against the same threshold the style sheet uses.
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>, fallback: number): number {
	const [width, setWidth] = useState(fallback);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const observer = new ResizeObserver(([entry]) => {
			const next = entry?.contentRect.width;
			if (next !== undefined) setWidth(next);
		});
		observer.observe(element);
		setWidth(element.getBoundingClientRect().width || fallback);
		return () => observer.disconnect();
	}, [ref, fallback]);
	return width;
}

import { useCallback, useEffect, useRef, useState } from "react";
import { LIST_PANE_DEFAULT, LIST_PANE_MIN } from "../responsive/layout-mode.ts";

/** Measure the space shared by the two panes, excluding the navigation rail. */
export function usePaneLayout(desktop: boolean) {
	const panes = useRef<HTMLDivElement>(null);
	const [available, setAvailable] = useState(1024);
	const [width, setWidth] = useState(desktop ? LIST_PANE_MIN : LIST_PANE_DEFAULT);
	const [dragging, setDragging] = useState(false);
	useEffect(() => {
		const element = panes.current;
		if (!element) return;
		const update = (value: number) => {
			if (value > 0) setAvailable(value);
		};
		const observer = new ResizeObserver(([entry]) => update(entry?.contentRect.width ?? 0));
		observer.observe(element);
		update(element.getBoundingClientRect().width);
		return () => observer.disconnect();
	}, []);
	const resize = useCallback((value: number) => {
		setWidth(Math.max(LIST_PANE_MIN, value));
	}, []);
	const current = Math.min(available, width);
	return {
		panes,
		available,
		width: current,
		resize,
		dragging,
		setDragging,
		collapsed: current / available > 0.82,
	};
}

export const DETAIL_WIDTH = 320;
export const DETAIL_MIN = 300;
export const WORKSPACE_MIN = 440;

/** Around a 72/28 split, with a compact and readable limit on extra-wide and smaller windows. */
export function reservedDetailWidth(available: number) {
	return Math.max(DETAIL_WIDTH, Math.min(400, Math.round(available * 0.28)));
}

export function fitPanes({
	desktop,
	wide,
	hasList,
	sideOpen,
	splitSide,
	inlineSide,
	fillWorkspace,
	preferredSideWidth,
	pane,
}: {
	desktop: boolean;
	wide: boolean;
	hasList: boolean;
	sideOpen: boolean;
	splitSide: boolean;
	inlineSide: boolean;
	fillWorkspace: boolean;
	preferredSideWidth: number;
	pane: ReturnType<typeof usePaneLayout>;
}) {
	const reserveLeft = wide && hasList && pane.available >= WORKSPACE_MIN + DETAIL_MIN + LIST_PANE_MIN;
	const rightLimit = Math.max(DETAIL_MIN, pane.available - WORKSPACE_MIN - (reserveLeft ? LIST_PANE_MIN : 0));
	const sideWidth = Math.min(preferredSideWidth, rightLimit);
	const foldForSpace = wide && sideOpen && splitSide && pane.available - sideWidth - LIST_PANE_MIN < WORKSPACE_MIN;
	const foldedList = desktop && foldForSpace;
	const listCollapsed = !desktop && wide && pane.collapsed && !(inlineSide && sideOpen);
	const listLimit =
		desktop && wide
			? Math.max(LIST_PANE_MIN, pane.available - WORKSPACE_MIN - (splitSide && sideOpen && !foldedList ? sideWidth : 0))
			: fillWorkspace
				? pane.available - WORKSPACE_MIN
				: pane.available;
	return {
		rightLimit,
		sideWidth,
		foldedList,
		listCollapsed,
		listLimit,
		listWidth: Math.min(pane.width, listLimit),
	};
}

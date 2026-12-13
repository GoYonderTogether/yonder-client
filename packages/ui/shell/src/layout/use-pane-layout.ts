import { useCallback, useRef, useState } from "react";
import { LIST_PANE_DEFAULT, LIST_PANE_MAX, LIST_PANE_MIN } from "../responsive/layout-mode.ts";
import { useLayoutWidth } from "../responsive/use-layout-mode.ts";

/** Measure the space shared by the two panes, excluding the navigation rail. */
export function usePaneLayout(desktop: boolean) {
	const panes = useRef<HTMLDivElement>(null);
	const available = useLayoutWidth(panes, 1024);
	const [width, setWidth] = useState(desktop ? LIST_PANE_MIN : LIST_PANE_DEFAULT);
	const [dragging, setDragging] = useState(false);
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
		collapsed: current > available * 0.82,
	};
}

export const DETAIL_WIDTH = 320;
export const DETAIL_MIN = 300;
const WORKSPACE_MIN = 560;

export function fitPanes({
	desktop,
	wide,
	hasList,
	sideOpen,
	cover,
	fill,
	preferredSideWidth,
	workspaceMin = WORKSPACE_MIN,
	pane,
}: {
	desktop: boolean;
	wide: boolean;
	hasList: boolean;
	sideOpen: boolean;
	cover: boolean;
	fill: boolean;
	preferredSideWidth: number | undefined;
	workspaceMin?: number;
	pane: Pick<ReturnType<typeof usePaneLayout>, "available" | "width" | "collapsed">;
}) {
	// Reserve the visible list and reading column first. An overlay costs neither column any width.
	const remaining = pane.available - workspaceMin;
	const rightLimit = remaining - (wide && hasList ? LIST_PANE_MIN : 0);
	const fillWorkspace = desktop && wide && fill && sideOpen && !cover;
	const splitSide = desktop && !cover && !fillWorkspace && rightLimit >= DETAIL_MIN;
	const preferred = preferredSideWidth ?? Math.min(520, Math.max(DETAIL_WIDTH, Math.round(pane.available / 3)));
	const sideWidth = Math.min(preferred, Math.max(DETAIL_MIN, rightLimit));
	const listLimit =
		desktop && wide
			? Math.min(LIST_PANE_MAX, Math.max(LIST_PANE_MIN, remaining - (splitSide && sideOpen ? sideWidth : 0)))
			: pane.available;
	return {
		rightLimit,
		sideWidth,
		fillWorkspace,
		splitSide,
		listCollapsed: !desktop && wide && pane.collapsed,
		listLimit,
		listWidth: Math.min(pane.width, listLimit),
	};
}

import { useLayoutEffect, useRef } from "react";
import type { SidePage, SideStack } from "./side-layers.tsx";

export function useSideResizeVisibility(
	desktop: boolean,
	wide: boolean,
	meOpen: boolean,
	side: SideStack | undefined,
	root: SidePage | undefined,
): boolean {
	const openKey = side?.expanded ? side.active : null;
	const previous = useRef({ wide, openKey });
	const restore = useRef<string | null>(null);

	// Ignore new explicit opens, browser previews and live surfaces when changing presentation.
	const shouldCollapse =
		desktop &&
		!wide &&
		!meOpen &&
		previous.current.wide &&
		!root?.preserveOnResize &&
		root?.desktopHeader !== "browser" &&
		openKey !== null &&
		previous.current.openKey === openKey;

	useLayoutEffect(() => {
		const wasWide = previous.current.wide;
		previous.current = { wide, openKey };
		if (!desktop || meOpen || !side) return;
		if (wasWide === wide) {
			if (!wide && side.expanded) restore.current = null;
		} else if (shouldCollapse) {
			restore.current = openKey;
			side.onCollapse();
		} else if (wide && restore.current) {
			const key = restore.current;
			restore.current = null;
			if (!side.expanded && side.active === key) side.onActivate(key);
		}
	}, [desktop, meOpen, openKey, shouldCollapse, side, wide]);

	return Boolean(side?.expanded) && !shouldCollapse;
}

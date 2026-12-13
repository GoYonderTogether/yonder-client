import { type RefObject, useLayoutEffect, useState } from "react";
import type { TabId } from "../navigation/routes.ts";
import { layoutMode } from "../responsive/layout-mode.ts";
import { useLayoutWidth } from "../responsive/use-layout-mode.ts";

/** Manual folding is scoped to a workspace; window mode still controls routing. */
export function useDesktopListLayout(
	container: RefObject<HTMLDivElement | null>,
	desktop: boolean,
	tab: TabId,
	hasList: boolean,
	workspaceContentAvailable: boolean,
) {
	const width = useLayoutWidth(container, 1024);
	const mode = layoutMode(width, desktop);
	const [folds, setFolds] = useState<Partial<Record<TabId, boolean>>>({});
	const requestedFold = Boolean(folds[tab]);
	const canFold = desktop && hasList && workspaceContentAvailable && mode === "wide";
	const manualFolded = canFold && requestedFold;

	useLayoutEffect(() => {
		if (requestedFold && !workspaceContentAvailable) {
			setFolds((previous) => ({ ...previous, [tab]: false }));
		}
	}, [requestedFold, tab, workspaceContentAvailable]);
	return {
		mode,
		canFold,
		manualFolded,
		foldList: () => {
			if (canFold) setFolds((previous) => ({ ...previous, [tab]: true }));
		},
		unfoldList: () => setFolds((previous) => ({ ...previous, [tab]: false })),
	};
}

import { type RefObject, useLayoutEffect, useState } from "react";
import type { TabId } from "../navigation/routes.ts";
import { DESKTOP_MESSAGES_SPLIT_WIDTH, layoutMode } from "../responsive/layout-mode.ts";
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
	const peopleChat = desktop && tab === "people" && hasList;
	const windowMode = layoutMode(width, desktop, peopleChat ? DESKTOP_MESSAGES_SPLIT_WIDTH : undefined);
	const [folds, setFolds] = useState<Partial<Record<TabId, boolean>>>({});
	const requestedFold = Boolean(folds[tab]);
	const canFold = desktop && hasList && workspaceContentAvailable && windowMode === "wide";
	const manualFolded = canFold && requestedFold;
	const singleChat = peopleChat && manualFolded;
	useLayoutEffect(() => {
		if (requestedFold && (!workspaceContentAvailable || windowMode !== "wide")) {
			setFolds((previous) => ({ ...previous, [tab]: false }));
		}
	}, [requestedFold, tab, windowMode, workspaceContentAvailable]);
	return {
		mode: singleChat ? ("compact" as const) : windowMode,
		windowMode,
		singleChat,
		canFold,
		manualFolded,
		foldList: () => {
			if (canFold) setFolds((previous) => ({ ...previous, [tab]: true }));
		},
		unfoldList: () => setFolds((previous) => ({ ...previous, [tab]: false })),
	};
}

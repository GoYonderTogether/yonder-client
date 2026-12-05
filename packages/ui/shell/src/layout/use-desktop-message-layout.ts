import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { DESKTOP_MESSAGES_SPLIT_WIDTH, layoutMode } from "../responsive/layout-mode.ts";
import { useLayoutWidth } from "../responsive/use-layout-mode.ts";

/** Window layout controls routing; a manual fold changes only the active chat presentation. */
export function useDesktopMessageLayout(
	container: RefObject<HTMLDivElement | null>,
	desktop: boolean,
	messages: boolean,
) {
	const width = useLayoutWidth(container, 1024);
	const windowMode = layoutMode(width, desktop, desktop && messages ? DESKTOP_MESSAGES_SPLIT_WIDTH : undefined);
	const fitsSplit = desktop && width >= DESKTOP_MESSAGES_SPLIT_WIDTH;
	const [folded, setFolded] = useState(false);
	const fitted = useRef(fitsSplit);
	const expanding = fitsSplit && !fitted.current;
	useLayoutEffect(() => {
		fitted.current = fitsSplit;
		if (expanding) setFolded(false);
	}, [fitsSplit, expanding]);
	const singleChat = desktop && messages && windowMode === "wide" && folded && !expanding;
	return {
		mode: singleChat ? ("compact" as const) : windowMode,
		windowMode,
		singleChat,
		foldList: () => setFolded(true),
		unfoldList: () => setFolded(false),
	};
}

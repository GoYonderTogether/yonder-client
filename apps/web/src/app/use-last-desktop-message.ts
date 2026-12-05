import type { Conversation } from "@yonder/protocol";
import { MAIN_CONVERSATION } from "@yonder/ui-shell";
import { useLayoutEffect, useRef } from "react";

/** Narrow Back shows the list without forgetting which conversation belongs in a later split. */
export function useLastDesktopMessage(ownerId: string | undefined, opened: string | null, items?: Conversation[]) {
	const last = useRef<{ ownerId: string; selection: string } | null>(null);
	useLayoutEffect(() => {
		if (ownerId && opened && (opened === MAIN_CONVERSATION || items?.some((item) => item.id === opened))) {
			last.current = { ownerId, selection: opened };
		}
	}, [items, opened, ownerId]);
	const selection = ownerId && last.current?.ownerId === ownerId ? last.current.selection : MAIN_CONVERSATION;
	return selection === MAIN_CONVERSATION || items?.some((item) => item.id === selection)
		? selection
		: MAIN_CONVERSATION;
}

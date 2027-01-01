import { createContext, useLayoutEffect, useRef, useState } from "react";
import { type Location, useNavigationType } from "react-router";

type FocusOrigin = { key: string; conversationId: string; itemId: string; avatar: boolean };
export const ReturnToActivity = createContext(false);

export function focusOrigin(location: Location): FocusOrigin | undefined {
	const origin = location.state?.focusOrigin as FocusOrigin | undefined;
	if (!origin?.key) return;
	return origin.itemId === new URLSearchParams(location.search).get("focus") ||
		(location.state?.fromBotActivity && location.pathname === `/tasks/${encodeURIComponent(origin.itemId)}`)
		? origin
		: undefined;
}

// The original avatar may have unmounted while viewing another Bot's item.
// Match the precise entry, not the pathname shared by every visit to the chat.
export function useActivityReturn(location: Location, conversationId: string | undefined) {
	const action = useNavigationType();
	const previous = useRef(location);
	const [target, setTarget] = useState<Omit<FocusOrigin, "itemId">>();
	useLayoutEffect(() => {
		if (previous.current === location) return;
		const origin =
			previous.current.pathname === "/me/bots"
				? (previous.current.state?.avatarOrigin as Omit<FocusOrigin, "itemId"> | undefined)
				: focusOrigin(previous.current);
		previous.current = location;
		setTarget(action === "POP" && origin?.avatar && origin.key === location.key ? origin : undefined);
	}, [location, action]);
	return Boolean(target && target.key === location.key && target.conversationId === conversationId);
}

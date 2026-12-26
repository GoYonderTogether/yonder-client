import { createContext, useLayoutEffect, useRef, useState } from "react";
import { type Location, useNavigationType } from "react-router";

type FocusOrigin = { key: string; conversationId: string; itemId: string; avatar: boolean };
export const ReturnToActivity = createContext(false);

export function focusOrigin(location: Location): FocusOrigin | undefined {
	const origin = location.state?.focusOrigin as FocusOrigin | undefined;
	return origin?.key && origin.itemId === new URLSearchParams(location.search).get("focus") ? origin : undefined;
}

// The original avatar may have unmounted while viewing another Bot's item.
// Match the precise entry, not the pathname shared by every visit to the chat.
export function useActivityReturn(location: Location, conversationId: string | undefined) {
	const action = useNavigationType();
	const previous = useRef(location);
	const [target, setTarget] = useState<FocusOrigin>();
	useLayoutEffect(() => {
		if (previous.current === location) return;
		const origin = focusOrigin(previous.current);
		previous.current = location;
		setTarget(action === "POP" && origin?.avatar && origin.key === location.key ? origin : undefined);
	}, [location, action]);
	return Boolean(target && target.key === location.key && target.conversationId === conversationId);
}

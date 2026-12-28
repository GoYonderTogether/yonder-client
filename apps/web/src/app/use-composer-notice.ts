import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useScopedNotice } from "../features/shared/notice.tsx";
import { haptic } from "../lib/haptics.ts";

/** Only for actions the user can repeat from an existing control. */
export function useComposerNotice(scope: string, key: string) {
	const { t } = useTranslation();
	const { show, dismiss } = useScopedNotice(scope);
	return useCallback(
		(message?: string) => {
			if (!message) return dismiss(key);
			haptic("error");
			show({ key, text: t(message), tone: "error" });
		},
		[key, t, show, dismiss],
	);
}

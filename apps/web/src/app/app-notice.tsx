import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice, useDismissAppNotice } from "../features/shared/notice.tsx";
import { useForeground } from "../lib/foreground.ts";

const RECONNECT_NOTICE = "realtime-reconnecting";
const RECONNECT_GRACE_MS = 3_000;

/**
 * One notice per sustained interruption of a foreground conversation. The socket owns retries.
 *
 * `relevant` admits a conversation pane; `page` admits the whole signed-in frame, so an outage is
 * reported on the other pages too. Outside a conversation the notice may take its turn with other
 * notices instead of holding the queue. Either way an outage is reported once, not once per page.
 */
export function useReconnectNotice(
	disconnected: boolean,
	relevant: boolean,
	personId: string | undefined,
	options: { page?: boolean } = {},
) {
	const { t } = useTranslation();
	const foreground = useForeground();
	const show = useAppNotice();
	const dismiss = useDismissAppNotice();
	const shownFor = useRef<string | null>(null);
	const label = t("chat.reconnecting");
	const page = options.page === true;
	useEffect(() => {
		if (!disconnected) {
			shownFor.current = null;
			dismiss(RECONNECT_NOTICE);
			return;
		}
		if (!personId || (!relevant && !page) || !foreground) {
			dismiss(RECONNECT_NOTICE);
			return;
		}
		if (shownFor.current === personId) return;
		const wait = setTimeout(() => {
			shownFor.current = personId;
			show({ key: RECONNECT_NOTICE, text: label, tone: "warning" });
		}, RECONNECT_GRACE_MS);
		return () => clearTimeout(wait);
	}, [disconnected, relevant, page, foreground, personId, label, show, dismiss]);
}

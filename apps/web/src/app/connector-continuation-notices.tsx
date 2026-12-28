import { useData } from "@yonder/ui-data";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice, useDismissAppNotice } from "../features/shared/notice.tsx";
import { isForeground } from "../lib/foreground.ts";

/** Cached cards and reconnect refetches show their state without announcing an old failure. */
export function ConnectorContinuationNotices() {
	const { realtime } = useData();
	const { t } = useTranslation();
	const notify = useAppNotice();
	const dismiss = useDismissAppNotice();
	const latest = useRef(new Map<string, string>());
	useEffect(
		() =>
			realtime.subscribeEvents((event) => {
				if (event.type !== "connector_request.updated") return;
				const { id, state, continuation, continuationFailure } = event.request;
				const key = `connector-continuation:${id}`;
				if (state !== "granted" || !continuation) {
					if (latest.current.delete(id)) dismiss(key);
					return;
				}
				const previous = latest.current.get(id);
				const status = continuation === "failed" ? (continuationFailure ?? continuation) : continuation;
				if (previous === status || previous === "started") return;
				latest.current.set(id, status);
				if (continuation !== "failed") dismiss(key);
				else if (isForeground())
					notify({
						key,
						text: t(`connectors.requestContinuation.${continuationFailure ?? "failed"}`),
						tone: "warning",
					});
			}),
		[realtime, notify, dismiss, t],
	);
	return null;
}

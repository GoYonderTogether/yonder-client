import { skipToken, useQuery } from "@tanstack/react-query";
import type { ConnectorInstance, CustomConnectorManifest } from "@yonder/protocol";
import { useApi } from "@yonder/ui-data";
import { useTranslation } from "react-i18next";

/** One receipt belongs to a single approved revision. Never reuse a previous grant's status. */
export function useCustomConnectorReceipt(item: ConnectorInstance | undefined, live = false) {
	const api = useApi();
	return useQuery({
		queryKey: ["custom-connector-details", item?.id, item?.revision],
		queryFn: item ? () => api.customConnectorDetails(item.id) : skipToken,
		retry: false,
		gcTime: 0,
		refetchIntervalInBackground: false,
		refetchInterval: live
			? ({ state }) => (state.data?.historyPending ? 15_000 : state.data?.manifest?.poll ? 60_000 : false)
			: false,
	});
}

export function sourceSyncFailed(failed?: string | null, synced?: string | null) {
	return failed && (!synced || Date.parse(failed) >= Date.parse(synced)) ? failed : undefined;
}

export function manualConnectorMode({ tools }: CustomConnectorManifest) {
	if (!tools.length) return "connectors.customDetails.noPoll";
	return tools.every((tool) => tool.mode === "query")
		? "connectors.customDetails.queryOnly"
		: "connectors.customDetails.manual";
}

/** Device checks and actual imports have separate timestamps. An empty check cannot establish that the source is current. */
export function useCustomDirectoryStatus(item: ConnectorInstance, offline: boolean) {
	const { t, i18n } = useTranslation();
	const query = useCustomConnectorReceipt(item, !offline);
	const data =
		query.isSuccess && !query.isPlaceholderData && !query.isPaused && query.data?.manifest ? query.data : undefined;
	const absent = t("connectors.customDetails.importUnknown");
	const offlineLabel = t("connectors.directory.authorizedOffline");
	if (!data) {
		if (offline) return { text: [offlineLabel, absent].join(" · ") };
		return query.isLoading
			? { text: t("app.loading"), loading: true }
			: { text: t("connectors.customDetails.loading"), failed: true };
	}
	const { manifest, pollAt, pollCount, pollFailed, historyPending, lastEventAt } = data;
	if (!manifest.poll) {
		const mode = t(manualConnectorMode(manifest));
		return { text: offline ? [offlineLabel, mode].join(" · ") : mode };
	}
	const date = (at: string) => new Date(at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" });
	const events = Object.values(manifest.events ?? {});
	const textOnly = events.length > 0 && events.every((entry) => entry.recordFormat === "text");
	const latest =
		lastEventAt && Number.isFinite(Date.parse(lastEventAt))
			? textOnly
				? t("connectors.customDetails.lastImport", { at: date(lastEventAt) })
				: [t("connectors.customDetails.lastEvent"), date(lastEventAt)].join(" ")
			: offline
				? absent
				: undefined;
	const upstream = sourceSyncFailed(data.sourceFailedAt, data.sourceSyncedAt);
	const result = offline
		? offlineLabel
		: pollFailed
			? t("tasks.watchFailed")
			: upstream
				? t("connectors.customDetails.sourceFailed", { at: date(upstream) })
				: historyPending
					? t("connectors.customDetails.historyPending")
					: !pollAt || pollFailed == null || pollCount == null
						? t("connectors.customDetails.pending")
						: pollCount === 0
							? t("connectors.customDetails.quiet")
							: t("connectors.customDetails.updates", { count: pollCount });
	return { text: [result, latest].filter(Boolean).join(" · "), failed: !offline && !!(pollFailed || upstream) };
}

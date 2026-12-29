import type { StorageQuota } from "@yonder/api-client";
import { useData, useDataQueryClient } from "@yonder/ui-data";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useChatQuotaNavigation } from "../features/me/index.ts";
import { useScopedNotice } from "../features/shared/notice.tsx";

export type WaitForRecordingSpace = (signal: AbortSignal, resume: () => void, panelVisible?: boolean) => void;

/** Share one observer across all blocked recordings. Never retry audio just because connectivity returned. */
export function useRecordingSpace(ownerId: string | null): WaitForRecordingSpace {
	const { api } = useData();
	const query = useDataQueryClient();
	const notice = useScopedNotice("meeting-storage");
	const open = useChatQuotaNavigation();
	const { t } = useTranslation();
	const queue = useRef(new Set<() => void>());
	const [blocked, setBlocked] = useState<string | null>(null);
	useEffect(() => {
		if (!ownerId) return;
		return () => {
			queue.current.clear();
			setBlocked(null);
		};
	}, [ownerId]);
	useEffect(() => {
		if (!ownerId || blocked !== ownerId) return;
		let free: number | undefined;
		let active = true;
		// Capacity can recover before the first successful read. Probe at most once per 15 minutes if headroom stays positive.
		const probeAt = Date.now() + 15 * 60_000;
		const check = (data: StorageQuota) => {
			if (!active || !data.total) return;
			const next = data.total.limitBytes - data.total.usedBytes;
			if (next <= 0 || ((free === undefined || next <= free) && Date.now() < probeAt)) {
				free = next;
				return;
			}
			active = false;
			const pending = [...queue.current];
			queue.current.clear();
			setBlocked(null);
			notice.dismiss("full");
			for (const resume of pending) resume();
		};
		const unsubscribe = query.getQueryCache().subscribe((event) => {
			if (event.type === "updated" && event.query.queryKey[0] === "storage-quota" && event.action.type === "success")
				check(event.action.data as StorageQuota);
		});
		const refresh = () =>
			void query
				.fetchQuery({
					queryKey: ["storage-quota"],
					queryFn: ({ signal }) => api.getStorageQuota(signal),
					staleTime: 0,
					retry: false,
				})
				.catch(() => {
					free ??= 0;
				});
		refresh();
		const timer = setInterval(refresh, 60_000);
		return () => {
			active = false;
			unsubscribe();
			clearInterval(timer);
		};
	}, [blocked, ownerId, api, query, notice]);
	return (signal, resume, panelVisible) => {
		if (!ownerId || signal.aborted) return;
		if (!queue.current.size) {
			setBlocked(ownerId);
			if (!panelVisible)
				notice.show({
					key: "full",
					tone: "warning",
					text: t("meetingRecorder.upload.storageFull"),
					action: { label: t("chat.manageStorage"), run: () => open("/me/quota/storage") },
				});
		}
		const cancel = () => {
			queue.current.delete(retry);
			if (!queue.current.size) {
				setBlocked(null);
				notice.dismiss("full");
			}
		};
		function retry() {
			signal.removeEventListener("abort", cancel);
			if (!signal.aborted) resume();
		}
		signal.addEventListener("abort", cancel, { once: true });
		queue.current.add(retry);
	};
}

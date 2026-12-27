import { emptyRowReason } from "@yonder/chat-model";
import type { QuotaResponse } from "@yonder/protocol";
import { type CachedMessage, type Storage, useData } from "@yonder/ui-data";
import { useLayoutEffect, useState } from "react";

type Marker = {
	cycle: string;
	conversationId: string;
	messageId: string;
	percent: number;
	threshold: 5 | 20;
	usedToday: number;
};

// One record per person and device. No message text or synthetic chat rows.
export function quotaMarker(
	storage: Storage,
	personId: string,
	quota: QuotaResponse,
	items: readonly CachedMessage[],
	active: boolean,
) {
	const { main } = quota.pools;
	const { daily } = main;
	const cycle = quota.cycle.start;
	const start = Date.parse(cycle),
		end = Date.parse(quota.cycle.resetsAt);
	const now = Date.now();
	if (!daily || !(daily.granted > 0 && main.remaining > 0 && daily.remaining > 0 && start <= now && now < end)) return;
	if (daily.extraRemaining > 0) return;
	const percent = (100 * daily.remaining) / daily.granted;
	const usedToday = quota.resetCards?.usedToday ?? 0;
	if (!(percent <= 20)) return;
	const threshold = percent <= 5 ? 5 : 20;
	const key = `quota-reminder:${personId}`;
	const saved = storage.get(key);
	if (saved) {
		try {
			const previous: Marker = JSON.parse(saved);
			// A reset retires the old line without re-arming a threshold already crossed today.
			if (previous?.cycle === cycle && previous.threshold <= threshold) {
				if (previous.threshold === threshold && previous.usedToday === usedToday && Number.isFinite(previous.percent))
					return previous;
				return;
			}
		} catch {
			/* Replace an unreadable local marker with the next eligible one. */
		}
	}
	if (!active) return;
	const anchor = items.findLast(
		(m) =>
			!m.recalled &&
			m.type === "text" &&
			!m.streaming &&
			!m.pending &&
			!m.sendFailed &&
			!m.id.startsWith("temp_") &&
			m.run?.status !== "failed" &&
			Date.parse(m.createdAt) >= start &&
			Date.parse(m.createdAt) < end &&
			!emptyRowReason(m, { agentCards: true, recordingNotes: true, taskSessions: true }),
	);
	if (!anchor) return;
	const marker: Marker = {
		cycle,
		conversationId: anchor.conversationId,
		messageId: anchor.id,
		percent,
		threshold,
		usedToday,
	};
	storage.set(key, JSON.stringify(marker));
	return marker;
}

export function useLowQuota(
	personId: string | undefined,
	quota: QuotaResponse | undefined,
	items: readonly CachedMessage[] | undefined,
	active: boolean,
) {
	const { storage } = useData();
	const [marker, setMarker] = useState<Marker>();
	useLayoutEffect(() => {
		const next = personId && quota && items ? quotaMarker(storage, personId, quota, items, active) : undefined;
		setMarker((old) =>
			old?.messageId === next?.messageId &&
			old?.percent === next?.percent &&
			old?.cycle === next?.cycle &&
			old?.conversationId === next?.conversationId
				? old
				: next,
		);
	}, [storage, personId, quota, items, active]);
	return marker;
}

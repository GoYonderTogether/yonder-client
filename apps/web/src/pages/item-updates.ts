import type { ItemSummary } from "@yonder/protocol";
import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAppNotice, useDismissAppNotice } from "../features/shared/notice.tsx";
import { itemFailure } from "./items-format.ts";
import { taskBrief, taskStatement } from "./task-brief.ts";

export type ItemUpdate = {
	id: string;
	title: string;
	description?: string;
	state: "upcoming" | "running" | "waiting_user" | "failed" | "completed";
	at: string;
};

// Older responses only carry execution history. Never turn a tool or model call into a milestone.
type WithUpdates = ItemSummary & { updatedAt?: string; updates?: ItemUpdate[] };
export function itemUpdates(item: WithUpdates): ItemUpdate[] {
	return [...new Map((item.updates ?? []).map((row) => [row.id, row])).values()].sort(
		(a, b) => Date.parse(a.at) - Date.parse(b.at),
	);
}

export function itemUpdatedAt(item: WithUpdates) {
	return item.updatedAt ?? item.endedAt ?? item.startedAt;
}

export function itemLatestSummary(item: WithUpdates, locale: string): string | null {
	if (item.state === "waiting_user")
		return item.waitingReason?.trim() || taskStatement(item.result, item.title) || item.latestSummary?.trim() || null;
	if (item.state === "running" && item.waitingReason?.trim()) return item.waitingReason.trim();
	if (item.failureReason) return itemFailure(item.failureReason, locale).text;
	if (item.state === "failed" || item.state === "cancelled") return null;
	if (item.latestSummary?.trim()) return item.latestSummary.trim();
	return taskBrief(item) ?? taskStatement(item.result, item.title);
}

// A local filing decision is scoped by the owning Bot's member ID and the item ID.
// This never writes the execution state, confirms a grant, or stops the original task.
const change = "yonder:item-marks";
function keyFor(item: ItemSummary, nodeId?: string) {
	return `yonder.item-marks:${JSON.stringify([item.botMemberId, item.executionId ?? item.id, nodeId ?? null])}`;
}
function subscribe(notify: () => void) {
	window.addEventListener(change, notify);
	window.addEventListener("storage", notify);
	return () => {
		window.removeEventListener(change, notify);
		window.removeEventListener("storage", notify);
	};
}
function read(item: WithUpdates, nodeId?: string) {
	try {
		const at = localStorage.getItem(keyFor(item, nodeId));
		if (!at) return null;
		const node = nodeId ? item.updates?.find((n) => n.id === nodeId) : undefined;
		const state = node?.state ?? item.state;
		if (
			(state === "waiting_user" || state === "failed") &&
			Date.parse(node?.at ?? itemUpdatedAt(item)) > Date.parse(at)
		)
			return null;
		return at;
	} catch {
		return null;
	}
}
export function useItemMarks(item: ItemSummary) {
	const notify = useAppNotice();
	const dismiss = useDismissAppNotice();
	const { t } = useTranslation();
	const snapshot = () => JSON.stringify([read(item), ...itemUpdates(item).map((n) => read(item, n.id))]);
	useSyncExternalStore(subscribe, snapshot, snapshot);
	function toggle(nodeId?: string) {
		const key = keyFor(item, nodeId);
		const stored = read(item, nodeId);
		try {
			if (stored) localStorage.removeItem(key);
			else localStorage.setItem(key, new Date().toISOString());
		} catch {
			notify({ key, text: t("tasks.localStorageFailed"), tone: "error" });
			return;
		}
		window.dispatchEvent(new Event(change));
		if (stored) {
			dismiss(key);
			return;
		}
		notify({
			key,
			tone: "success",
			text: t(!nodeId && item.state === "running" ? "tasks.activityMarkedRunning" : "tasks.activityMarked"),
			action: {
				label: t("tasks.activityUndo"),
				run: () => {
					if (read(item, nodeId)) toggle(nodeId);
				},
			},
		});
	}
	return { marked: (nodeId?: string) => Boolean(read(item, nodeId)), toggle };
}

export function useListMarks(items: ItemSummary[]) {
	const snapshot = () => JSON.stringify(items.map((item) => read(item)));
	const raw = useSyncExternalStore(subscribe, snapshot, snapshot);
	return JSON.parse(raw) as Array<string | null>;
}

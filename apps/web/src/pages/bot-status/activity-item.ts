import type { BotStatusEntry, ItemSummary } from "@yonder/protocol";
import { resolveTaskIcon } from "@yonder/ui-components";
import { itemFailure, itemTrailingKey } from "../items-format.ts";

export function activityState(item: ItemSummary) {
	if (item.state === "completed") return item.source === "subtask" ? "tasks.runEnded" : "questionCards.done";
	if (item.state === "waiting_user" && item.source !== "subtask" && item.source !== "schedule_run")
		return "tasks.needsYou";
	return itemTrailingKey(item);
}

export function activitySummary(item: ItemSummary, locale: string) {
	if (item.state === "failed" && item.failureReason) return itemFailure(item.failureReason, locale).text;
	if (item.state === "waiting_user") return item.waitingReason || item.result;
	return (item.state === "completed" && !item.failureReason && item.latestSummary?.trim()) || item.result;
}

// Older status responses carry only a title. Prefer a valid hint when available.
export function activityIcon(entry: ItemSummary | BotStatusEntry) {
	return resolveTaskIcon(entry.title ?? "", "iconId" in entry ? entry.iconId : undefined);
}

// Both the list and the focused task use the same live window and cached history.
export function activitySince() {
	const cutoff = new Date();
	cutoff.setDate(cutoff.getDate() - 6);
	cutoff.setHours(0, 0, 0, 0);
	return cutoff;
}

// Plain previews only. Keep the original question, approvals and full report intact.
export function activityPreview(text: string) {
	return text
		.replace(
			/\x60?(?:\/(?:Users|home|private|tmp|var|Volumes)\/|~\/|[A-Za-z]:\\Users\\)[^\s\x60，。；！？、：）」』"')]+\x60?/gu,
			"…",
		)
		.replace(/\x60?\b(?:device[_-]?id|run[_-]?id|thread[_-]?id)\s*[:=：]?\s*\x60?[\w-]{6,}\x60?/gi, "…")
		.replace(
			/\x60?\b(?:[\w-]{1,30}_)?(?:dev_?[0-9a-hjkmnp-tv-z]{26}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|[a-f\d]{20,})\b\x60?/gi,
			"…",
		)
		.replace(/[（(]\s*…\s*[）)]/g, "")
		.trim();
}

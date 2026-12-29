import type { BotStatusEntry, ItemSummary } from "@yonder/protocol";
import { resolveTaskIcon } from "@yonder/ui-components";
import { itemFailure, itemTrailingKey } from "../items-format.ts";

export function activityState(item: ItemSummary) {
	if (item.state === "completed") return "questionCards.done";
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

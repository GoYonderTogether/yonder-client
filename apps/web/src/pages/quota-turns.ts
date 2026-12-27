import type { CachedMessage } from "@yonder/ui-data";

export function quotaFailure(message: CachedMessage) {
	return (
		message.run?.status === "failed" &&
		(message.run.failureReason === "main_quota_exhausted" || message.run.failureReason === "main_quota_floor")
	);
}

// A failure can be attached to the prompt itself or to a Bot reply. Keep the latest
// attempt per prompt, never merging two different tasks that hit the same limit.
export function quotaTurns(items: readonly CachedMessage[], personId?: string) {
	const latest = new Map<string, CachedMessage>();
	const own = new Set<string>();
	for (const item of items) {
		if (item.recalled) continue;
		if (item.senderId === personId) own.add(item.id);
		if (item.run?.userMessageId) latest.set(item.run.userMessageId, item);
	}
	const cards = new Set<string>();
	let expanded: string | undefined;
	for (const message of items) {
		const id = message.run?.userMessageId;
		if (
			id &&
			latest.get(id) === message &&
			own.has(id) &&
			quotaFailure(message) &&
			!message.outwardDraft &&
			message.run?.canRetry !== false
		) {
			cards.add(message.id);
			expanded = message.id;
		}
	}
	return { latest, cards, expanded };
}

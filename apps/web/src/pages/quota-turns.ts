import type { CachedMessage } from "@yonder/ui-data";

export function quotaFailure(message: CachedMessage) {
	return (
		message.run?.status === "failed" &&
		(message.run.failureReason === "main_quota_exhausted" ||
			message.run.failureReason === "main_quota_floor" ||
			message.run.failureReason === "background_quota_exhausted")
	);
}

// A failure can be attached to the prompt itself or to a Bot reply. Keep the latest
// attempt per prompt, never merging two different tasks that hit the same limit.
export function quotaTurns(items: readonly CachedMessage[], personId?: string, replenishedAt?: string) {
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
			// Older failures can still use a restored balance, but must not prompt a second charge.
			if (!replenishedAt || Date.parse(message.createdAt) >= Date.parse(replenishedAt)) expanded = message.id;
		}
	}
	return { latest, cards, expanded, notices: quotaNotices(items, replenishedAt) };
}

type Task = { id: string | undefined; title: string } & Pick<
	NonNullable<CachedMessage["taskNotice"]>,
	"stage" | "canResume"
>;
type Notice = { reserved: boolean; tasks: Task[]; createdAt: string };

// Only combine adjacent machine-generated receipts. Ordinary replies and delivered results
// keep their exact position. Never infer a quota failure from user or Bot prose.
function quotaNotices(items: readonly CachedMessage[], replenishedAt?: string) {
	const notices = new Map<string, Notice | null>();
	let last: { id: string; notice: Notice } | undefined;
	for (const item of items) {
		const reason = item.taskNotice?.quotaReason ?? item.scheduleNotice?.reason;
		const title = item.taskNotice?.title || item.scheduleNotice?.title;
		if (
			!title ||
			item.senderKind !== "bot" ||
			item.recalled ||
			item.attachments.length ||
			item.run ||
			item.replyUI ||
			item.questionCard ||
			(item.taskNotice && item.taskNotice.status !== "failed") ||
			(reason !== "main_quota_exhausted" &&
				reason !== "background_quota_exhausted" &&
				reason !== "background_quota_floor")
		) {
			last = undefined;
			continue;
		}
		const reserved = reason === "background_quota_floor";
		const task: Task = {
			id: item.taskNotice?.id === item.conversationId ? undefined : item.taskNotice?.id,
			title,
			...(item.taskNotice?.stage && { stage: item.taskNotice.stage }),
			...(item.taskNotice?.canResume && { canResume: true }),
		};
		const notice = { reserved, tasks: [task], createdAt: item.createdAt };
		if (
			last &&
			last.notice.reserved === reserved &&
			(!replenishedAt || Date.parse(last.notice.createdAt) >= Date.parse(replenishedAt)) &&
			Date.parse(item.createdAt) - Date.parse(last.notice.createdAt) < 300_000
		) {
			notices.set(last.id, null);
			notice.tasks = last.notice.tasks;
			const existing = notice.tasks.findIndex((t) => t.id === task.id && t.title === task.title);
			if (existing < 0) notice.tasks.push(task);
			else notice.tasks[existing] = task;
		}
		notices.set(item.id, notice);
		last = { id: item.id, notice };
	}
	return notices;
}

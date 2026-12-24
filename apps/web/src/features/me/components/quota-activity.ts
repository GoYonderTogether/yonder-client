import type { Conversation, QuotaResponse, UsagePurpose, UsageRun } from "@yonder/protocol";
import type { TFunction } from "i18next";
import { chargeShare } from "./quota-share.ts";

export const PURPOSES: readonly UsagePurpose[] = [
	"chat",
	"subtask",
	"scheduled",
	"meeting",
	"memory",
	"compact",
	"outward",
	"visiting",
	"other",
];

const calendar = new Intl.DateTimeFormat("en-CA", {
	timeZone: "Asia/Shanghai",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});
const placeholder =
	/^(?:[-—…]+|未命名(?:任务|对话)?|无标题|untitled(?: task| conversation)?|undefined|null|(?:run|aud|task|cnv|qle|msg|conv|subtask)_[a-z0-9_-]+|me\.quota\..+)$/i;
function label(value?: string | null) {
	const text = value?.replace(/[\u200B-\u200D\uFEFF]/gu, "").trim();
	return text && !placeholder.test(text) ? text : null;
}

export function conversationName(conversation: Conversation | undefined, personId: string | undefined) {
	if (!conversation) return null;
	const title = label(conversation.title);
	if (title) return title;
	const names = conversation.members
		.filter((m) => m.memberId !== personId)
		.map((m) => label(m.displayName))
		.filter((name) => name && !/^bot$/i.test(name));
	return [...new Set(names)].join("、") || null;
}

export function activityName(
	run: UsageRun,
	conversation: Conversation | undefined,
	personId: string | undefined,
	t: TFunction,
) {
	const title = label(run.title);
	if (title) return title;
	if (run.pool === "tools") return t("me.quota.toolUse");
	const purpose = PURPOSES.includes(run.purpose)
		? run.purpose
		: run.scene === "task"
			? "subtask"
			: run.scene === "chat"
				? "chat"
				: "other";
	if (purpose === "chat" || purpose === "other") {
		const name = conversationName(conversation, personId);
		if (name) return name;
	}
	if (purpose === "other" && run.pool === "background") return t("me.quota.backgroundWork");
	return t(`me.quota.purposes.${purpose}`);
}

export type Activity = { id: string; run: UsageRun; batch?: UsageRun[]; day?: number };

/** Only the final outcome matters; retries are internal. */
export function chargedIncomplete(run: UsageRun) {
	return !run.ok && run.cost > 0;
}

export function activities(runs: UsageRun[], daily = false) {
	const seen = new Set<string>();
	const rows = new Map<string, Activity>();
	for (const run of runs) {
		if (seen.has(run.id)) continue;
		seen.add(run.id);
		if (run.id.startsWith("aud_") && run.pool === "background") {
			if (!run.cost && run.usageKnown) continue;
			const day = Date.parse(run.at) - (daily ? 4 * 3600000 : 0);
			const id = `background-${calendar.format(day)}`;
			const existing = rows.get(id);
			if (existing) existing.batch?.push(run);
			else rows.set(id, { id, run, day, batch: [run] });
		} else rows.set(run.id, { id: run.id, run });
	}
	return [...rows.values()];
}

/** Never combine percentages or divide old charges by the current allowance. */
export function subtotal(
	quota: QuotaResponse | undefined,
	entries: Pick<UsageRun, "at" | "pool" | "cost" | "usageKnown" | "overflowRate">[],
	locale: string,
) {
	const first = entries[0];
	if (!first || !entries.every((e) => e.pool === first.pool && chargeShare(quota, e, locale) !== "—")) return "—";
	return chargeShare(quota, { ...first, cost: entries.reduce((n, e) => n + e.cost, 0) }, locale);
}

/**
 * How an item reads on the page (16-3 事项与 Bot 分工 第二节、第八节): which day group it falls in,
 * which state word it shows, and — for a failure — the one reason the user is given. Pure rules,
 * so the page has no judgement of its own and the grouping can be tested on its own.
 */
import { type FailureTone, runFailureText } from "@yonder/chat-model";
import type { ItemSummary, Schedule } from "@yonder/protocol";

export type ItemGroup = "today" | "yesterday" | "earlier";

/** The translator shape a pure helper needs: one key, one sentence. */
export type Translate = (key: string) => string;

export interface ItemGroupSection<T = ItemSummary> {
	group: ItemGroup;
	items: T[];
}

/**
 * The one word a row adds to an item (2026-11-24, Meta Muse as the reference): 等你 tells the owner
 * to answer in chat, 失败 carries the real reason on the row's line, 已暂停 is the Bot's own stop and
 * has no control. A running item says so as before; a finished one adds nothing.
 */
export function itemTrailingKey(item: ItemSummary): string | null {
	if (item.state === "waiting_user") return "tasks.itemStateWaitingUser";
	if (item.state === "cancelled") return "tasks.itemStateCancelled";
	if (item.state === "failed") return "tasks.itemStateFailed";
	if (item.state === "paused") return "tasks.itemStatePaused";
	if (item.state === "running") return "tasks.itemStateRunning";
	return null;
}

/**
 * The one line under an item's title. A finished item shows its result; a failed or cancelled one
 * shows the real reason, never a stand-in sentence; a running one shows nothing to say yet.
 */
export function itemSummaryLine(item: ItemSummary): { kind: "result" | "failure" | "none"; text: string | null } {
	if (item.failureReason) return { kind: "failure", text: item.failureReason };
	if (item.result) return { kind: "result", text: item.result };
	return { kind: "none", text: null };
}

/**
 * Why a source's reason code reads to a user. One table for the chat, the items and the mini program
 * (`runFailureText`); a code it does not know is the quiet failure line, never the code itself.
 */
export function itemFailure(reason: string | null, locale: string): { text: string; tone: FailureTone } {
	// States only an item reaches: cancelled, a visit that ended. The rest reads from one table.
	if (reason === "cancelled" || reason === "cancelled_by_bot")
		return { text: locale === "zh-CN" ? "已取消" : "Cancelled", tone: "quiet" };
	if (reason === "outward_expired")
		return { text: locale === "zh-CN" ? "请求已过期" : "Request expired", tone: "quiet" };
	if (reason === "outward_declined")
		return { text: locale === "zh-CN" ? "主人已拒绝请求" : "The owner declined", tone: "quiet" };
	if (reason === "outward_cancelled")
		return { text: locale === "zh-CN" ? "请求已取消" : "Request cancelled", tone: "quiet" };
	return runFailureText(reason, locale);
}

/** The local calendar day of an instant, as `YYYY-MM-DD` in the device's zone. */
export function localDay(instant: Date, timeZone?: string): string {
	return new Intl.DateTimeFormat("en-CA", {
		...(timeZone ? { timeZone } : {}),
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(instant);
}

/** Which of the page's three groups an instant falls in; `now` is the device's clock. */
export function itemGroup(startsAt: string, now: Date, timeZone?: string): ItemGroup {
	const day = localDay(new Date(startsAt), timeZone);
	const today = localDay(now, timeZone);
	if (day === today) return "today";
	const yesterday = new Date(now.getTime());
	yesterday.setDate(yesterday.getDate() - 1);
	return day === localDay(yesterday, timeZone) ? "yesterday" : "earlier";
}

/**
 * The list as 今天 / 昨天 / 更早, each newest first, with empty groups left out. The server already
 * sends newest first; grouping preserves that order inside each section.
 */
export function groupItems<T extends { startedAt: string }>(
	items: readonly T[],
	now: Date,
	timeZone?: string,
): ItemGroupSection<T>[] {
	const order: ItemGroup[] = ["today", "yesterday", "earlier"];
	const buckets = new Map<ItemGroup, T[]>();
	for (const item of items) {
		const group = itemGroup(item.startedAt, now, timeZone);
		const bucket = buckets.get(group) ?? [];
		bucket.push(item);
		buckets.set(group, bucket);
	}
	return order.filter((group) => buckets.has(group)).map((group) => ({ group, items: buckets.get(group) ?? [] }));
}

/** How a grouped section's heading reads. */
export function itemGroupKey(group: ItemGroup): string {
	return group === "today" ? "tasks.itemsToday" : group === "yesterday" ? "tasks.itemsYesterday" : "tasks.itemsEarlier";
}

/**
 * The one action a live item offers (16 第五节: a single reason and a single action). A running or
 * waiting subtask can be stopped from here (2026-11-24). A paused one has no control — the Bot paused
 * it, and recovering it or handing it on is told to the Bot in chat. Finished items, and the other
 * two sources, offer nothing.
 */
export function itemActions(item: ItemSummary): { cancel: boolean } {
	const live = item.state === "running" || item.state === "waiting_user";
	return { cancel: item.source === "subtask" && live };
}

/** When an item started, in the reader's own hour format; the day heading says which day. */
export function itemTimeLabel(startsAt: string, locale: string): string {
	const at = new Date(startsAt);
	if (Number.isNaN(at.getTime())) return startsAt;
	return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/**
 * The one-off plans that have not run yet. A firing becomes an item only when it happens; until then
 * the plan itself is what the user is waiting for, so it is shown as an upcoming item.
 */
export function upcomingOneOffs(schedules: readonly Schedule[]): Schedule[] {
	return schedules
		.filter((plan) => plan.kind === "once" && plan.status === "active" && plan.nextRunAt !== null)
		.sort((left, right) => (left.nextRunAt ?? "").localeCompare(right.nextRunAt ?? ""));
}

/** Markdown marks stripped and one line: what a person would read as the item's outcome. */
export function cleanSummary(text: string, limit = 80): string {
	const flat = text
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s{0,3}#{1,6}\s+/gm, "")
		.replace(/^\s{0,3}[-*+]\s+/gm, "")
		.replace(/[*_~>]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	const characters = Array.from(flat);
	return characters.length > limit ? `${characters.slice(0, limit).join("")}…` : flat;
}

/**
 * The one line under an item's title (tasks-redesign SPEC §3.3): a real outcome, never a status word.
 * Running shows what it is doing, waiting shows the owner's own question, a finished item shows the
 * cleaned conclusion, and a failure shows its plain reason. Nothing else gets a line at all.
 */
export function itemSubtitle(
	item: ItemSummary,
	locale: string,
	t: (key: string) => string,
	activityLabel: string | null,
): string | null {
	if (item.state === "waiting_user") return item.waitingReason ?? t("tasks.needsYou");
	if (item.state === "running") return activityLabel;
	if (item.state === "failed" && item.failureReason) return itemFailure(item.failureReason, locale).text;
	if (item.result) return cleanSummary(item.result) || null;
	return null;
}

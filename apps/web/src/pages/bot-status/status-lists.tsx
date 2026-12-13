import type { BotStatusEntry, ItemSummary, Schedule } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";
import { itemFailure, localDay } from "../items-format.ts";
import { formatInstant } from "../schedule-format.ts";

type Pending = { id: string; title: string; at: string; label?: string; expiresAt?: string | undefined } & (
	| { kind: "item" }
	| { kind: "message"; conversationId: string; messageId: string }
	| { kind: "visit"; conversationId: string }
);

export function pendingEntries(items: ItemSummary[], entries: BotStatusEntry[]): Pending[] {
	const pending: Pending[] = [
		...items
			.filter((item) => item.state === "waiting_user" && item.source !== "visit")
			.map((item) => ({
				kind: "item" as const,
				id: item.id,
				title: item.title,
				at: item.startedAt,
			})),
	];
	for (const entry of entries) {
		const base = { id: entry.id, title: entry.title ?? "", at: entry.at, expiresAt: entry.expiresAt };
		if (entry.kind === "visit")
			pending.push({ ...base, kind: "visit", label: "botStatus.visitPending", conversationId: entry.conversationId });
		else if (entry.messageId)
			pending.push({
				...base,
				kind: "message",
				conversationId: entry.conversationId,
				messageId: entry.messageId,
				...(entry.kind === "grant" ? { label: "botStatus.grantPending" } : {}),
			});
	}
	const soon = Date.now() + 3_600_000;
	const expiry = (entry: Pending) =>
		entry.expiresAt && Date.parse(entry.expiresAt) <= soon ? Date.parse(entry.expiresAt) : Infinity;
	return pending.sort((left, right) =>
		expiry(left) === expiry(right) ? right.at.localeCompare(left.at) : expiry(left) - expiry(right),
	);
}

export function Reminders({
	appearance = "card",
	plans,
	openSchedule,
}: {
	appearance?: "card" | "plain";
	plans: Schedule[];
	openSchedule: (id: string, title: string) => void;
}) {
	const { t, i18n } = useTranslation();
	// Recurring plans live in Tasks. The watch list excludes one-off reminders.
	const today = new Date();
	const tomorrow = new Date(today);
	tomorrow.setDate(today.getDate() + 1);
	const groups = ["today", "tomorrow", "later", "paused"] as const;
	const listed = plans
		.filter(
			(plan) =>
				plan.kind === "once" &&
				!plan.archived &&
				(plan.status === "paused" || (plan.status === "active" && plan.nextRunAt)),
		)
		.sort((left, right) => (left.nextRunAt ?? "").localeCompare(right.nextRunAt ?? ""));
	const group = (plan: Schedule) => {
		if (plan.status === "paused") return "paused";
		const day = localDay(new Date(plan.nextRunAt ?? ""));
		return day === localDay(today) ? "today" : day === localDay(tomorrow) ? "tomorrow" : "later";
	};
	if (!listed.length) return null;
	return (
		<details>
			<summary className="cursor-pointer px-[var(--spacing-2)] text-body text-[var(--color-text-secondary)]">
				{t("botStatus.reminders")} · {listed.length}
			</summary>
			{groups.map((key) => {
				const rows = listed.filter((plan) => group(plan) === key);
				return rows.length ? (
					<ListGroup appearance={appearance} key={key} title={t(`botStatus.${key}`)}>
						{rows.map((plan) => (
							<ListRow
								key={plan.id}
								title={plan.title}
								chevron
								subtitle={
									<span className="flex flex-col">
										{plan.nextRunAt ? formatInstant(plan.timezone, plan.nextRunAt, i18n.language) : null}
										{plan.blockedReason || plan.lastReason ? (
											<span className="text-[var(--color-danger)]">
												{t("botStatus.scheduleBlocked", {
													reason: itemFailure(plan.blockedReason ?? plan.lastReason ?? null, i18n.language).text,
												})}
											</span>
										) : null}
									</span>
								}
								trailing={t(plan.action === "reminder" ? "botStatus.reminder" : "nav.tasks")}
								onClick={() => openSchedule(plan.id, plan.title)}
							/>
						))}
					</ListGroup>
				) : null;
			})}
		</details>
	);
}

import type { BotStatusEntry, Goal, ItemSummary, Schedule } from "@yonder/protocol";
import { ListGroup, ListRow } from "@yonder/ui-components";
import { useScheduleActions } from "@yonder/ui-data";
import { ConfirmDialog } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { itemFailure, localDay } from "../items-format.ts";
import { formatInstant } from "../schedule-format.ts";

type Pending = { id: string; title: string; at: string; label?: string; expiresAt?: string | undefined } & (
	| { kind: "item" | "goal" }
	| { kind: "message"; conversationId: string; messageId: string }
	| { kind: "visit"; conversationId: string }
);

export function pendingEntries(items: ItemSummary[], goals: Goal[], entries: BotStatusEntry[]): Pending[] {
	const pending: Pending[] = [
		...items
			.filter((item) => item.state === "waiting_user" && item.source !== "visit")
			.map((item) => ({
				kind: "item" as const,
				id: item.id,
				title: item.title,
				at: item.startedAt,
			})),
		...goals
			.filter((goal) => goal.state === "proposed" && !goal.system)
			.map((goal) => ({
				kind: "goal" as const,
				id: goal.id,
				title: goal.title,
				at: goal.changedAt,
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
	loading,
	error,
	openSchedule,
}: {
	appearance?: "card" | "plain";
	plans: Schedule[];
	loading: boolean;
	error: boolean;
	openSchedule: (id: string, title: string) => void;
}) {
	const { t, i18n } = useTranslation();
	const actions = useScheduleActions();
	const ask = useAskMainBot();
	const [deleting, setDeleting] = useState<Schedule>();
	const today = new Date();
	const tomorrow = new Date(today);
	tomorrow.setDate(today.getDate() + 1);
	const groups = ["today", "tomorrow", "later", "paused"] as const;
	const listed = plans
		.filter((plan) => !plan.archived && (plan.status === "paused" || (plan.status === "active" && plan.nextRunAt)))
		.sort((left, right) => (left.nextRunAt ?? "").localeCompare(right.nextRunAt ?? ""));
	const group = (plan: Schedule) => {
		if (plan.status === "paused") return "paused";
		const day = localDay(new Date(plan.nextRunAt ?? ""));
		return day === localDay(today) ? "today" : day === localDay(tomorrow) ? "tomorrow" : "later";
	};
	if (!listed.length)
		return (
			<p role={error ? "alert" : undefined} className="text-caption text-[var(--color-text-secondary)]">
				{t(error ? "app.loadFailed" : loading ? "app.loading" : "botStatus.noReminders")}
			</p>
		);
	return (
		<>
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
								actions={[
									{
										label: t("app.edit"),
										icon: <Pencil size={ICON_SIZE.sm} />,
										onSelect: () => ask(t("tasks.presetScheduleEdit", { title: plan.title })),
									},
									{
										label: t("tasks.delete"),
										icon: <Trash2 size={ICON_SIZE.sm} />,
										tone: "danger",
										onSelect: () => setDeleting(plan),
									},
								]}
							/>
						))}
					</ListGroup>
				) : null;
			})}
			{actions.remove.isError ? (
				<p role="alert" className="text-caption text-[var(--color-danger)]">
					{t("tasks.actionFailed")}
				</p>
			) : null}
			<ConfirmDialog
				open={Boolean(deleting)}
				title={t("tasks.delete")}
				body={deleting?.title ?? ""}
				confirmLabel={t("tasks.delete")}
				cancelLabel={t("app.cancel")}
				closeLabel={t("app.close")}
				backLabel={t("app.back")}
				busy={actions.remove.isPending}
				onCancel={() => setDeleting(undefined)}
				onConfirm={() => {
					if (deleting) actions.remove.mutate(deleting.id, { onSuccess: () => setDeleting(undefined) });
				}}
			/>
		</>
	);
}

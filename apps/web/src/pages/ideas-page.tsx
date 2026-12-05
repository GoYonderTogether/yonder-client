import type { Goal } from "@yonder/protocol";
import { Button, EmptyState, ListGroup } from "@yonder/ui-components";
import { ApiError, useChangeGoal, useGoals } from "@yonder/ui-data";
import { ListFrame } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../app/ask-main-bot.tsx";

/**
 * 「灵感」 (12 第四节): what the Bot suggests the owner take on, taken from the goals it proposed.
 * Each card can be adopted (it becomes a goal on the tasks page), ignored, or talked over with the
 * main Bot. The list ends: after the last card the page says there is nothing more for today.
 */
export function IdeasPage() {
	const { t } = useTranslation();
	const goals = useGoals();
	const change = useChangeGoal();
	const ask = useAskMainBot();
	const ideas = (goals.data?.items ?? []).filter((goal) => goal.state === "proposed" && !goal.system);
	const failure = change.error;
	const act = (goal: Goal, action: "confirm" | "stop") => change.mutate({ id: goal.id, action });
	return (
		<ListFrame title={t("nav.ideas")}>
			{goals.isError && !goals.data ? (
				<Button variant="link" onClick={() => void goals.refetch()}>
					{t("app.retry")}
				</Button>
			) : null}
			{goals.isLoading && !goals.data ? (
				<p role="status" className="px-[var(--spacing-4)] text-caption text-[var(--color-text-secondary)]">
					{t("app.loading")}
				</p>
			) : null}
			{failure ? (
				<p role="alert" className="px-[var(--spacing-4)] text-caption text-[var(--color-danger)]">
					{failure instanceof ApiError ? t(failure.messageKey) : t("tasks.actionFailed")}
				</p>
			) : null}
			{goals.data && ideas.length === 0 ? <EmptyState variant="inline" title={t("ideas.empty")} /> : null}
			{ideas.length > 0 ? (
				<ListGroup separate>
					{ideas.map((goal) => (
						<li key={goal.id} className="flex flex-col gap-[var(--spacing-3)] p-[var(--spacing-4)]">
							<div className="flex flex-col gap-[var(--spacing-1)]">
								<h2 className="text-body font-semibold text-[var(--color-text-primary)]">{goal.title}</h2>
								<p className="line-clamp-2 text-body text-[var(--color-text-secondary)]">{goal.outcome}</p>
							</div>
							<div className="flex flex-wrap gap-[var(--spacing-2)]">
								<Button size="sm" variant="primary" disabled={change.isPending} onClick={() => act(goal, "confirm")}>
									{t("ideas.adopt")}
								</Button>
								<Button size="sm" variant="secondary" disabled={change.isPending} onClick={() => act(goal, "stop")}>
									{t("ideas.ignore")}
								</Button>
								<Button
									size="sm"
									variant="secondary"
									onClick={() => ask(t("ideas.discuss", { title: goal.title }), true)}
								>
									{t("ideas.talk")}
								</Button>
							</div>
						</li>
					))}
					<li className="py-[var(--spacing-4)] text-center text-caption text-[var(--color-text-tertiary)]">
						{t("ideas.end")}
					</li>
				</ListGroup>
			) : null}
		</ListFrame>
	);
}

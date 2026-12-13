import type { Goal } from "@yonder/protocol";
import {
	Button,
	Card,
	CardBody,
	CardFooter,
	CardHeader,
	EmptyState,
	InlineError,
	LoadingRow,
} from "@yonder/ui-components";
import { ApiError, useChangeGoal, useGoals } from "@yonder/ui-data";
import { ListFrame } from "@yonder/ui-shell";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { useReadingSource } from "../../app/reading-source.tsx";

/**
 * 「灵感」 (12 第四节): what the Bot suggests the owner take on, taken from the goals it proposed.
 * Each card can be adopted (it becomes a goal on the tasks page), ignored, or talked over with the
 * main Bot. The list ends: after the last card the page says there is nothing more for today.
 */
export function IdeasPage() {
	const { t } = useTranslation();
	const reading = useReadingSource();
	const goals = useGoals();
	const change = useChangeGoal();
	const ask = useAskMainBot();
	const ideas = (goals.data?.items ?? []).filter((goal) => goal.state === "proposed" && !goal.system);
	const failure = change.error;
	const act = (goal: Goal, action: "confirm" | "stop") => change.mutate({ id: goal.id, action });
	return (
		<ListFrame title={t("nav.ideas")}>
			<div className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-3)]">
				{goals.isError && !goals.data ? (
					<InlineError onRetry={() => void goals.refetch()} retryLabel={t("app.retry")}>
						{t("ideas.loadFailed")}
					</InlineError>
				) : null}
				{goals.isLoading && !goals.data ? <LoadingRow label={t("app.loading")} /> : null}
				{failure ? (
					<InlineError>{failure instanceof ApiError ? t(failure.messageKey) : t("tasks.actionFailed")}</InlineError>
				) : null}
				{goals.data && ideas.length === 0 ? <EmptyState variant="inline" title={t("ideas.empty")} /> : null}
				{ideas.length > 0 ? (
					<>
						<ul className="flex flex-col gap-[var(--spacing-3)]">
							{ideas.map((goal) => (
								<li key={goal.id} ref={reading(goal.title, goal.outcome || t("nav.ideas"))}>
									<Card className="[overflow-wrap:anywhere]">
										<CardHeader title={goal.title} />
										<CardBody className="line-clamp-2">{goal.outcome}</CardBody>
										<CardFooter>
											<Button
												size="sm"
												variant="secondary"
												disabled={change.isPending}
												onClick={() => act(goal, "confirm")}
											>
												{t("ideas.adopt")}
											</Button>
											<Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => act(goal, "stop")}>
												{t("ideas.ignore")}
											</Button>
											<Button
												size="sm"
												variant="ghost"
												onClick={() => ask(t("ideas.discuss", { title: goal.title }), true)}
											>
												{t("ideas.talk")}
											</Button>
										</CardFooter>
									</Card>
								</li>
							))}
						</ul>
						<p className="py-[var(--spacing-2)] text-center text-caption text-[var(--color-text-tertiary)]">
							{t("ideas.end")}
						</p>
					</>
				) : null}
			</div>
		</ListFrame>
	);
}

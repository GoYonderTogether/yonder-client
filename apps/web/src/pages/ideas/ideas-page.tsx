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
import { ApiError, useChangeGoal, useGoals, useInspiration } from "@yonder/ui-data";
import { ListFrame } from "@yonder/ui-shell";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { useReadingSource } from "../../app/reading-source.tsx";
import { isLocalPreview } from "./is-local-preview.ts";
import { Stories } from "./stories.tsx";

const LocalFeed = lazy(() => import("./local-feed.tsx"));

export function IdeasPage() {
	const { t } = useTranslation();
	const preview = isLocalPreview();
	const feed = useInspiration(!preview);
	const items = feed.data?.items;
	const body = <ProposedGoals showEmpty={!preview && !feed.isError && items?.length === 0} />;
	return (
		<ListFrame title={t("nav.ideas")}>
			<div className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-3)]">
				{preview ? (
					<Suspense fallback={<LoadingRow label={t("app.loading")} />}>
						<LocalFeed>{body}</LocalFeed>
					</Suspense>
				) : (
					<>
						{body}
						{items?.length ? (
							<Stories items={items} />
						) : feed.isError ? (
							<InlineError onRetry={() => void feed.refetch()} retryLabel={t("app.retry")}>
								{t("ideas.loadFailed")}
							</InlineError>
						) : feed.isLoading ? (
							<LoadingRow label={t("app.loading")} />
						) : null}
					</>
				)}
			</div>
		</ListFrame>
	);
}

function ProposedGoals({ showEmpty }: { showEmpty: boolean }) {
	const { t } = useTranslation();
	const reading = useReadingSource();
	const goals = useGoals();
	const change = useChangeGoal();
	const ask = useAskMainBot();
	const ideas = (goals.data?.items ?? []).filter((goal) => goal.state === "proposed" && !goal.system);
	const failure = change.error;
	const act = (goal: Goal, action: "confirm" | "stop") => change.mutate({ id: goal.id, action });
	return (
		<>
			{goals.isError && !goals.data ? (
				<InlineError onRetry={() => void goals.refetch()} retryLabel={t("app.retry")}>
					{t("ideas.loadFailed")}
				</InlineError>
			) : null}
			{showEmpty && goals.isLoading && !goals.data ? <LoadingRow label={t("app.loading")} /> : null}
			{failure ? (
				<InlineError>{failure instanceof ApiError ? t(failure.messageKey) : t("tasks.actionFailed")}</InlineError>
			) : null}
			{showEmpty && goals.data && ideas.length === 0 ? <EmptyState variant="inline" title={t("ideas.empty")} /> : null}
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
					{showEmpty && (
						<p className="py-[var(--spacing-2)] text-center text-caption text-[var(--color-text-tertiary)]">
							{t("ideas.end")}
						</p>
					)}
				</>
			) : null}
		</>
	);
}

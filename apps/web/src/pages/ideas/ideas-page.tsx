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
	Segmented,
} from "@yonder/ui-components";
import { ApiError, useChangeGoal, useGoals, useInspiration } from "@yonder/ui-data";
import { ListFrame } from "@yonder/ui-shell";
import { lazy, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IdeaQuote } from "./idea-quote.tsx";
import { isLocalPreview } from "./is-local-preview.ts";
import { type Section, Stream, sectionOf } from "./stream.tsx";

const LocalFeed = lazy(() => import("./local-feed.tsx"));

export function IdeasPage() {
	const { t } = useTranslation();
	const [section, setSection] = useState<Section>("recommended");
	const body = useRef<HTMLDivElement>(null);
	const preview = isLocalPreview();
	const feed = useInspiration(!preview);
	const items = feed.data?.items.filter((item) => sectionOf(item) === section);
	const proposals = (empty: boolean) => (section === "suggestion" ? <ProposedGoals showEmpty={empty} /> : null);
	return (
		<ListFrame
			title={t("nav.ideas")}
			afterTopBar={
				<div className="mx-auto w-full max-w-[var(--width-reading)]">
					<Segmented
						size="page"
						aria-label={t("nav.ideas")}
						options={[
							{ value: "recommended", label: t("ideas.recommended") },
							{ value: "following", label: t("ideas.following") },
							{ value: "suggestion", label: t("ideas.suggestion") },
						]}
						value={section}
						onChange={(value) => {
							const scroll = body.current?.closest("[data-frame-scroll]");
							if (scroll) scroll.scrollTop = 0;
							setSection(value as Section);
						}}
					/>
				</div>
			}
		>
			<div ref={body} className="mx-auto flex w-full max-w-[var(--width-reading)] flex-col gap-[var(--spacing-3)]">
				{preview ? (
					<Suspense fallback={<LoadingRow label={t("app.loading")} />}>
						<LocalFeed section={section}>{proposals}</LocalFeed>
					</Suspense>
				) : (
					<>
						{proposals(items?.length === 0)}
						{items ? (
							<Stream items={items} section={section} />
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
	const goals = useGoals();
	const change = useChangeGoal();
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
			{showEmpty && goals.data && ideas.length === 0 ? (
				<EmptyState variant="inline" title={t("ideas.noSuggestions")} />
			) : null}
			{ideas.length > 0 ? (
				<ul className="flex flex-col gap-[var(--spacing-3)]">
					{ideas.map((goal) => (
						<li key={goal.id}>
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
									<IdeaQuote id={goal.id} title={goal.title} body={goal.outcome || t("nav.ideas")} compact />
								</CardFooter>
							</Card>
						</li>
					))}
				</ul>
			) : null}
		</>
	);
}

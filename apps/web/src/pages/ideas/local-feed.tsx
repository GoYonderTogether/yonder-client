import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { cn, InlineError, LoadingRow } from "@yonder/ui-components";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ChevronDown, Radar } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Idea } from "./stories.tsx";
import { StoryCover } from "./story-cover.tsx";
import { type Section, Stream, sectionOf } from "./stream.tsx";

type Feed = {
	batchId?: string;
	snapshotAt: string;
	updatedAt: string;
	steps: { at: string; title: string; detail: string }[];
	items: Idea[];
};

// Keep the private preview outside the app's persisted query cache.
const preview = new QueryClient();
const endpoint = "/v1/local-inspiration";
const muted = "text-caption text-[var(--color-text-tertiary)]";
const accent = "text-[var(--color-accent-text)]";
const disclosure =
	"flex min-h-[var(--hit-target)] items-center gap-[var(--spacing-1)] hover:text-[var(--color-text-primary)]";
async function previewCover(path: string, signal: AbortSignal) {
	const response = await fetch(path, { signal, redirect: "error", cache: "no-store" });
	if (!response.ok) throw Error();
	return response.blob();
}

function cover(item: Idea) {
	return item.image && /^\/v1\/local-inspiration\/media\/[a-z0-9_-]+(?:\.[a-z0-9]+)?$/i.test(item.image) ? (
		<StoryCover key={item.image} resource={item.image} load={previewCover} video={item.kind === "video"} />
	) : null;
}

function useFeed() {
	return useQuery(
		{
			queryKey: [endpoint],
			retry: false,
			queryFn: async ({ signal }) => {
				const response = await fetch(endpoint, { signal, redirect: "error", cache: "no-store" });
				if (!response.ok) throw Error();
				const feed: Feed = await response.json();
				if (!Array.isArray(feed.items) || !Array.isArray(feed.steps)) throw Error();
				return feed;
			},
		},
		preview,
	);
}
export function LocalLog() {
	const { data } = useFeed();
	return data ? <Log feed={data} /> : null;
}
function Log({ feed }: { feed: Feed }) {
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const stamp = (iso: string, detail = false) =>
		new Date(iso).toLocaleString(i18n.language, {
			...(detail ? { year: "numeric", month: "short", day: "numeric" } : {}),
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
	return (
		<div className={cn(muted, "min-w-0 w-full")}>
			<button
				type="button"
				className={cn(disclosure, "gap-[var(--spacing-2)]")}
				aria-expanded={open}
				aria-label={t("ideas.explore")}
				onClick={() => setOpen(!open)}
			>
				<Radar size={ICON_SIZE.md} className={accent} aria-hidden />
				<span className="font-medium text-[var(--color-text-secondary)]">{t("ideas.explore")}</span>
				<span className="tabular-nums">{stamp(feed.updatedAt)}</span>
				<ChevronDown
					className={cn("motion-safe:transition-transform", open && "rotate-180")}
					size={ICON_SIZE.sm}
					aria-hidden
				/>
			</button>
			{open && (
				<div className="py-[var(--spacing-3)]">
					<p>{t("ideas.snapshot", { date: stamp(feed.snapshotAt, true) })}</p>
					<ol className="mt-[var(--spacing-3)] flex flex-col gap-[var(--spacing-3)]">
						{feed.steps.map((step) => (
							<li key={step.at + step.title} className="flex items-baseline gap-[var(--spacing-3)]">
								<time dateTime={step.at} className="shrink-0 tabular-nums">
									{stamp(step.at)}
								</time>
								<div>
									<div className="font-medium text-[var(--color-text-primary)]">{step.title}</div>
									<p>{step.detail}</p>
								</div>
							</li>
						))}
					</ol>
				</div>
			)}
		</div>
	);
}

type Votes = Record<string, number>;

function rank(items: Idea[], votes: Votes, fixed: Idea[]) {
	const scores = new Map<string, number>();
	for (const { id, topic } of items) if (topic) scores.set(topic, (scores.get(topic) ?? 0) + (votes[id] ?? 0));
	const weight = (item: Idea) => scores.get(item.topic ?? "") ?? 0;
	const seen = new Set(fixed.map(({ id }) => id));
	return [...fixed, ...items.filter((item) => !seen.has(item.id)).sort((a, b) => weight(b) - weight(a))];
}

function votesFor(items: Idea[]) {
	const votes: Votes = {};
	for (const item of items) if (item.vote) votes[item.id] = item.vote === "like" ? 1 : -1;
	return votes;
}

function PreviewStories({ feed, section }: { feed: Feed; section: Section }) {
	const { t } = useTranslation();
	const stories = feed.items.filter((item) => sectionOf(item) === section);
	const [votes, setVotes] = useState(() => votesFor(stories));
	const [items, setItems] = useState(() => rank(stories, votes, []));
	const seen = useRef(0);
	const feedback = useMutation(
		{
			scope: { id: endpoint },
			retry: false,
			mutationFn: async ({ id, vote }: { id: string; vote: "like" | "dislike" | null }) => {
				const response = await fetch(`${endpoint}/${encodeURIComponent(id)}`, {
					method: "PATCH",
					redirect: "error",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ batchId: feed.batchId, vote }),
				});
				if (!response.ok) throw Error();
			},
			onSuccess: (_, { id, vote }) => {
				preview.setQueryData<Feed>([endpoint], (data) =>
					data?.batchId !== feed.batchId || !data
						? data
						: { ...data, items: data.items.map((row) => (row.id === id ? { ...row, vote } : row)) },
				);
			},
			onError: () => {
				const saved = votesFor(stories);
				setVotes(saved);
				setItems(rank(stories, saved, items.slice(0, seen.current)));
			},
		},
		preview,
	);
	function vote(item: Idea, index: number, value: number) {
		const id = item.id;
		const next = { ...votes, [id]: votes[id] === value ? 0 : value };
		const vote = next[id] === 1 ? "like" : next[id] === -1 ? "dislike" : null;
		setVotes(next);
		// Keep the visible portion and all rows reached earlier in their original positions.
		setItems(rank(stories, next, items.slice(0, Math.max(index + 1, seen.current))));
		if (feed.batchId) feedback.mutate({ id, vote });
	}
	return (
		<>
			{feedback.isError && <InlineError>{t("ideas.voteFailed")}</InlineError>}
			<Stream section={section} seen={seen} items={items} local={{ votes, vote, cover }} />
		</>
	);
}

export default function LocalFeed({
	children,
	section,
}: {
	children: (empty: boolean) => ReactNode;
	section: Section;
}) {
	const { t } = useTranslation();
	const { data, error, refetch } = useFeed();
	if (!data)
		return (
			<>
				{error ? (
					<InlineError retryLabel={t("app.retry")} onRetry={() => void refetch()}>
						{t("ideas.loadFailed")}
					</InlineError>
				) : (
					<LoadingRow label={t("app.loading")} />
				)}
				{children(false)}
			</>
		);
	const items = data.items.filter((item) => sectionOf(item) === section);
	return (
		<div className="w-full [overflow-wrap:anywhere]">
			{children(!items.length)}
			<PreviewStories key={section + data.updatedAt} feed={data} section={section} />
		</div>
	);
}

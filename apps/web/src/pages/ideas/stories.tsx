import { messageMarkdownOptions } from "@yonder/chat-presentation";
import { Button, cn, IconButton, InlineError } from "@yonder/ui-components";
import { type Inspiration, useRateInspiration } from "@yonder/ui-data";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ICON_SIZE } from "@yonder/ui-tokens";
import {
	ArrowUpRight,
	BookOpen,
	Cable,
	ChevronRight,
	Clapperboard,
	Ellipsis,
	FolderOpen,
	Lightbulb,
	Newspaper,
	Telescope,
	ThumbsDown,
	ThumbsUp,
	Workflow,
} from "lucide-react";
import Markdown, { type MarkdownToJSX } from "markdown-to-jsx/react";
import { createElement, Fragment, type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { webPreviewUrl } from "../../lib/document-navigation.ts";
import { itemGroup, itemGroupKey, localDay } from "../items-format.ts";
import { memoryFormat, useMinute } from "../memory/memory-format.ts";
import { IdeaQuote } from "./idea-quote.tsx";
import { AccountCover } from "./story-cover.tsx";
import { StorySource } from "./story-source.tsx";

const symbols = {
	article: Newspaper,
	video: Clapperboard,
	memory: BookOpen,
	idea: Lightbulb,
	watch: Telescope,
	workflow: Workflow,
	connector: Cable,
	organize: FolderOpen,
	insight: Lightbulb,
};
const readingOptions: MarkdownToJSX.Options = {
	...messageMarkdownOptions,
	disableAutoLink: true,
	forceBlock: true,
	forceWrapper: true,
	// Only the checked source outside this body can open a URL. Keep link labels, discard attributes.
	createElement(tag, props, ...children) {
		if (tag === "img" || tag === "input") return null;
		const element =
			typeof tag === "string" && ["p", "ul", "ol", "li", "strong", "br", "div"].includes(tag) ? tag : "span";
		return createElement(element, { key: props?.key }, ...children);
	},
};

export type Idea = Omit<Inspiration, "kind" | "date" | "vote" | "topic"> & {
	kind: Inspiration["kind"] | "memory";
	date?: string;
	recommendedAt?: string;
	topic?: string;
	vote?: Inspiration["vote"];
};
type LocalFeedback = {
	cover: (item: Idea) => ReactNode;
	votes: Record<string, number>;
	vote: (item: Idea, index: number, value: number) => void;
};

const muted = "text-caption text-[var(--color-text-tertiary)]";
const accent = "text-[var(--color-accent-text)]";
const disclosure =
	"flex min-h-[var(--hit-target)] items-center gap-[var(--spacing-1)] hover:text-[var(--color-text-primary)]";
function sourceUrl(value: string | undefined) {
	return value?.startsWith("https://") && webPreviewUrl(value) ? value : undefined;
}

// A calendar date isn't midnight UTC. Never infer a time or roll a publisher's day across zones.
function sourceDate(value: string | undefined, locale: string) {
	if (!value || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return;
	const day = value.slice(0, 10);
	const date = new Date(value);
	if (!Number.isFinite(date.getTime()) || new Date(day).toISOString().slice(0, 10) !== day) return;
	return value === day ? day : `${localDay(date)} ${memoryFormat.time(date, locale)}`;
}

function SourceTimes({ item, local }: { item: Idea; local: boolean }) {
	const { t, i18n } = useTranslation();
	const publishedAt = item.publishedAt ?? (local ? item.date : undefined);
	const published = sourceDate(publishedAt, i18n.language);
	const event = sourceDate(item.eventAt, i18n.language);
	return (
		<>
			{published ? (
				<time dateTime={publishedAt} className="tabular-nums">
					{t("ideas.sourceDate", { date: published })}
				</time>
			) : (
				<span>{t("ideas.unverifiedDate")}</span>
			)}
			{event && (
				<time dateTime={item.eventAt} className="tabular-nums">
					{t("ideas.eventDate", { date: event })}
				</time>
			)}
		</>
	);
}

function RecommendationTime({ iso, now, labeled = false }: { iso: string; now: Date; labeled?: boolean }) {
	const { t, i18n } = useTranslation();
	const date = new Date(iso);
	if (!Number.isFinite(date.getTime())) return null;
	const group = itemGroup(iso, now);
	const text =
		group === "earlier"
			? memoryFormat.date(localDay(date), i18n.language, date.getFullYear() !== now.getFullYear())
			: [t(itemGroupKey(group)), memoryFormat.time(iso, i18n.language)].join(" ");
	return (
		<time dateTime={iso} className="shrink-0 tabular-nums">
			{labeled ? t("ideas.recommendedDate", { date: text }) : text}
		</time>
	);
}

function Detail({ item, close, local }: { item: Idea | undefined; close: () => void; local: boolean }) {
	const { mode } = useShellChrome();
	const { t } = useTranslation();
	const ask = useAskMainBot();
	const preview = item?.preview;
	return (
		<Overlay
			open={!!preview}
			mode={mode}
			mobilePresentation="sheet"
			title={preview?.title ?? ""}
			closeLabel={t("app.close")}
			onClose={close}
		>
			{item && preview && (
				<div className="px-[var(--spacing-5)] pb-[var(--spacing-5)] [overflow-wrap:anywhere]">
					<ol className="divide-y divide-[var(--color-border-subtle)]">
						{preview.rows.map((row) => (
							<li className="py-[var(--spacing-3)]" key={row.label + row.text}>
								<div className="font-medium text-body">
									{sourceUrl(row.url) ? (
										<a
											href={row.url}
											onClick={close}
											target="_blank"
											rel="noreferrer noopener"
											data-inspiration-source=""
											className={accent}
										>
											{row.label} <ArrowUpRight size={ICON_SIZE.sm} aria-hidden className="inline" />
										</a>
									) : (
										row.label
									)}
								</div>
								<p className="mt-[var(--spacing-1)] whitespace-pre-line text-body text-[var(--color-text-secondary)]">
									{row.text}
								</p>
							</li>
						))}
					</ol>
					<p className="text-caption text-[var(--color-text-secondary)]">{preview.note}</p>
					{item.prompt && (
						<Button
							className="mt-[var(--spacing-4)] w-full"
							onClick={() => {
								const phrase = [
									item.prompt,
									item.prompt?.includes(item.title) ? undefined : item.title,
									sourceUrl(item.url),
								]
									.filter(Boolean)
									.join("\n");
								if (local) ask(phrase);
								else ask(phrase, true);
								close();
							}}
						>
							{t("ideas.draft")}
						</Button>
					)}
				</div>
			)}
		</Overlay>
	);
}

function VoteButtons({
	current,
	disabled,
	onVote,
}: {
	current: number;
	disabled?: boolean;
	onVote: (value: number) => void;
}) {
	const { t } = useTranslation();
	return (
		<>
			{(
				[
					[1, ThumbsUp, t("ideas.like")],
					[-1, ThumbsDown, t("ideas.hide")],
				] as const
			).map(([value, Icon, label]) => (
				<IconButton
					key={value}
					className="shrink-0 aria-pressed:bg-transparent!"
					aria-label={label}
					title={label}
					aria-pressed={current === value}
					disabled={disabled}
					onClick={() => onVote(value)}
				>
					<Icon
						size={ICON_SIZE.md}
						className={current === value ? accent : muted}
						fill={current === value ? "currentColor" : "none"}
						aria-hidden
					/>
				</IconButton>
			))}
		</>
	);
}

function Feedback({ item }: { item: Idea }) {
	const { t } = useTranslation();
	const feedback = useRateInspiration();
	const current = item.vote === "like" ? 1 : item.vote === "dislike" ? -1 : 0;
	return (
		<>
			{feedback.isError && <InlineError>{t("ideas.voteFailed")}</InlineError>}
			<VoteButtons
				current={current}
				disabled={feedback.isPending}
				onVote={(value) =>
					feedback.mutate({ id: item.id, vote: value === current ? null : value === 1 ? "like" : "dislike" })
				}
			/>
		</>
	);
}

export function Stories({
	items,
	local,
	list,
	afterItem,
}: {
	items: Idea[];
	local?: LocalFeedback;
	list?: Ref<HTMLDivElement>;
	afterItem?: (item: Idea) => ReactNode;
}) {
	const { t } = useTranslation();

	const { mode } = useShellChrome();

	const [detail, setDetail] = useState<Idea>();
	const [more, setMore] = useState<Idea>();
	const now = useMinute();
	const recommendedAt = local ? more?.recommendedAt : more?.date;
	return (
		<>
			<Detail item={detail} local={!!local} close={() => setDetail(undefined)} />
			<div ref={list} className="[overflow-wrap:anywhere] divide-y divide-[var(--color-border-subtle)]">
				{items.map((item, index) => {
					const url = sourceUrl(item.url);
					const at = local ? item.recommendedAt : item.date;
					const cover = local ? (
						local.cover(item)
					) : url && item.image === `/v1/inspiration/${encodeURIComponent(item.id)}/cover` ? (
						<AccountCover id={item.id} video={item.kind === "video"} />
					) : null;
					const Icon =
						cover || (url && item.kind === "article" && !item.type) ? undefined : symbols[item.type ?? item.kind];
					const content = (
						<>
							<div className="flex flex-col gap-[var(--spacing-1)] sm:flex-row sm:items-center sm:justify-between sm:gap-[var(--spacing-3)]">
								<h2 className="flex min-w-0 items-start gap-[var(--spacing-2)] text-h3 font-semibold text-[var(--color-text-primary)]">
									{Icon && (
										<Icon aria-hidden size={ICON_SIZE.lg} className={cn(accent, "mt-[var(--spacing-1)] shrink-0")} />
									)}
									{item.title}
								</h2>
								{url ? (
									<div
										className={cn(
											muted,
											"flex min-w-0 flex-wrap items-center gap-x-[var(--spacing-2)] gap-y-[var(--spacing-1)]",
										)}
									>
										<span className="inline-flex min-w-0 max-w-full items-center gap-[var(--spacing-1)]">
											<StorySource url={url} source={item.source} />
											<ArrowUpRight size={ICON_SIZE.sm} className="shrink-0" aria-hidden />
										</span>
										<SourceTimes item={item} local={!!local} />
									</div>
								) : (
									at && (
										<div className={muted}>
											<RecommendationTime iso={at} now={now} />
										</div>
									)
								)}
							</div>
							<div className="mt-[var(--spacing-2)] flex flex-col items-start gap-[var(--spacing-3)] has-[[data-portrait]]:flex-row">
								<div className="min-w-0 flex-1">
									<div className="text-body leading-relaxed text-pretty text-[var(--color-text-secondary)] [&_strong]:font-semibold [&_strong]:text-[var(--color-text-primary)] [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-[var(--spacing-5)] [&_ol]:ps-[var(--spacing-5)] [&_p]:whitespace-pre-line [&_p+p]:mt-[var(--spacing-1)]">
										<Markdown options={readingOptions}>{item.body}</Markdown>
									</div>
								</div>
								{cover}
							</div>
						</>
					);
					return (
						<Fragment key={item.id}>
							<article data-index={index} className="pt-[var(--spacing-4)] pb-[var(--spacing-3)]">
								{url ? (
									<a
										href={url}
										target="_blank"
										rel="noreferrer noopener"
										data-inspiration-source=""
										className="block hover:opacity-90"
									>
										{content}
									</a>
								) : (
									content
								)}

								<div className="mt-[var(--spacing-1)] flex flex-wrap items-center justify-end gap-[var(--spacing-1)]">
									{item.preview && item.action ? (
										<Button
											size="sm"
											variant="link"
											className="me-auto min-w-0"
											aria-haspopup="dialog"
											onClick={() => setDetail(item)}
										>
											<span className="truncate">{item.action}</span>
											<ChevronRight size={ICON_SIZE.sm} aria-hidden />
										</Button>
									) : null}
									<div className={item.preview && item.action ? undefined : "me-auto"}>
										<IdeaQuote id={item.id} title={item.title} body={item.body} url={url} />
									</div>
									{local ? (
										<VoteButtons
											current={local.votes[item.id] ?? 0}
											onVote={(value) => local.vote(item, index, value)}
										/>
									) : (
										<Feedback item={item} />
									)}
									<IconButton
										className="shrink-0"
										aria-label={t("ideas.more")}
										aria-haspopup="dialog"
										onClick={() => setMore(item)}
									>
										<Ellipsis size={ICON_SIZE.md} className={muted} aria-hidden />
									</IconButton>
								</div>
							</article>
							{afterItem?.(item)}
						</Fragment>
					);
				})}
			</div>
			<Overlay
				open={!!more}
				mode={mode}
				mobilePresentation="sheet"
				title={t("ideas.reason")}
				closeLabel={t("app.close")}
				onClose={() => setMore(undefined)}
			>
				{more && (
					<div className="space-y-[var(--spacing-3)] px-[var(--spacing-5)] pb-[var(--spacing-5)] text-body text-[var(--color-text-secondary)]">
						<p className="font-semibold text-[var(--color-text-primary)]">{more.title}</p>
						<p>{more.why}</p>
						{recommendedAt && (
							<p className={muted}>
								<RecommendationTime iso={recommendedAt} now={now} labeled />
							</p>
						)}
						{more.evidence.map((point) => (
							<p key={point} className={muted}>
								{point}
							</p>
						))}
						{sourceUrl(more.url) && (
							<a
								href={more.url}
								onClick={() => setMore(undefined)}
								data-inspiration-source=""
								target="_blank"
								rel="noreferrer noopener"
								className={cn(accent, disclosure)}
							>
								{t("ideas.original")}
								<ArrowUpRight aria-hidden size={ICON_SIZE.sm} />
							</a>
						)}
						{local && (
							<div className="border-t border-[var(--color-border-subtle)] pt-[var(--spacing-2)]">
								<p className={muted}>{t("ideas.feedback")}</p>
							</div>
						)}
					</div>
				)}
			</Overlay>
		</>
	);
}

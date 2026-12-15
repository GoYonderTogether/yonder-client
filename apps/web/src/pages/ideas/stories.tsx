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
import { localDay } from "../items-format.ts";
import { daysAgo, memoryFormat, useMinute } from "../memory/memory-format.ts";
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

// A cited article carries one tool-observed title. Proposals and uncited notes keep the Bot's wording.
function originalTitle(item: Idea, url: string | undefined) {
	if (
		!url ||
		item.type ||
		item.section === "suggestion" ||
		item.evidence?.length !== 1 ||
		(item.kind !== "article" && item.kind !== "video")
	)
		return;
	const title = item.evidence[0]?.trim().replace(/\s+/g, " ");
	if (!title || title.length > 160 || !/\p{L}/u.test(title) || title.toLowerCase() === item.source?.toLowerCase())
		return;
	if (
		/https?:|www\.|[<>\u202a-\u202e]|\b[\w-]+\.(?:com|org|net|cn|io)\b|^(?:广告|推广|赞助|sponsored\b|登录|请登录|sign in|log in)/i.test(
			title,
		)
	)
		return;
	if (
		/^(?:首页|发现|推荐|导航|热门|关注|个人主页|主页|视频|播放|小红书|知乎|抖音|哔哩哔哩|B站|bilibili|youtube|home|login|[a-f0-9]{16,}|BV[\da-z]{10}|av\d+)$/i.test(
			title,
		)
	)
		return;
	const link = new URL(url);
	if (title === link.searchParams.get("v") || title === link.pathname.split("/").at(-1)) return;
	return title;
}

// A calendar day stays in the publisher's calendar. An instant belongs to the reader's local day.
function timestamp(value: string | undefined) {
	if (
		!value ||
		!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)
	)
		return;
	const day = value.slice(0, 10);
	const date = new Date(value);
	if (!Number.isFinite(date.getTime()) || new Date(day).toISOString().slice(0, 10) !== day) return;
	return { iso: value, day: value === day ? day : localDay(date) };
}

function StoryTimes({ item, local, now }: { item: Idea; local: boolean; now?: Date }) {
	const { t, i18n } = useTranslation();
	const published = sourceUrl(item.url) && timestamp(item.publishedAt ?? (local ? item.date : undefined));
	const event = timestamp(item.eventAt);
	const recommended = timestamp(local ? item.recommendedAt : item.date);
	const full = ({ iso, day }: NonNullable<ReturnType<typeof timestamp>>) =>
		iso === day ? day : `${day} ${memoryFormat.time(iso, i18n.language)}`;
	if (!published && !event && !recommended) return null;
	if (!now) {
		return (
			<div className={cn(muted, "flex flex-col gap-[var(--spacing-1)] tabular-nums")}>
				{published && <time dateTime={published.iso}>{t("ideas.sourceDate", { date: full(published) })}</time>}
				{event && <time dateTime={event.iso}>{t("ideas.eventDate", { date: full(event) })}</time>}
				{recommended && (
					<time dateTime={recommended.iso}>{t("ideas.recommendedDate", { date: full(recommended) })}</time>
				)}
			</div>
		);
	}
	const stamp = published || recommended;
	function label(day: string, today: Date) {
		const ago = daysAgo(day, today);
		if (ago === 0 || ago === 1)
			return t(ago === 0 ? "memory.today" : "memory.yesterday").toLocaleLowerCase(i18n.language);
		return memoryFormat.date(day, i18n.language, Number(day.slice(0, 4)) !== today.getFullYear());
	}
	return (
		<>
			{stamp && (
				<time dateTime={stamp.iso} className={cn(muted, "tabular-nums")}>
					{t(published ? "ideas.publishedDay" : "ideas.curatedDay", { date: label(stamp.day, now) })}
				</time>
			)}
			{event && (
				<time dateTime={event.iso} className={cn(muted, "basis-full tabular-nums")}>
					{t("ideas.eventDate", { date: full(event) })}
				</time>
			)}
		</>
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
	const original = more && originalTitle(more, sourceUrl(more.url));
	return (
		<>
			<Detail item={detail} local={!!local} close={() => setDetail(undefined)} />
			<div ref={list} className="[overflow-wrap:anywhere] divide-y divide-[var(--color-border-subtle)]">
				{items.map((item, index) => {
					const url = sourceUrl(item.url);
					const title = originalTitle(item, url) ?? item.title;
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
									<span className="line-clamp-2">{title}</span>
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
										<StoryTimes item={item} local={!!local} now={now} />
									</div>
								) : (
									<StoryTimes item={item} local={!!local} now={now} />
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
										<IdeaQuote id={item.id} title={title} body={item.body} url={url} />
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
						<p className="font-semibold text-[var(--color-text-primary)]">{original ?? more.title}</p>
						<p>{more.why}</p>
						<StoryTimes item={more} local={!!local} />
						{!original &&
							more.evidence.map((point) => (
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

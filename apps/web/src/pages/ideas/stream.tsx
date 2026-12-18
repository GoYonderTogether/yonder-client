import { Button } from "@yonder/ui-components";
import { useMe } from "@yonder/ui-data";
import { ICON_SIZE } from "@yonder/ui-tokens";
import { ArrowUp, Sparkles } from "lucide-react";
import { type ComponentProps, type RefObject, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { useAskMainBot } from "../../app/ask-main-bot.tsx";
import { ComposerQuoteContext } from "../../app/composer-quote.tsx";
import { type Idea, Stories } from "./stories.tsx";

export type Section = NonNullable<Idea["section"]>;

export function sectionOf(item: Idea): Section {
	// A proposal to watch something is still a suggestion. Only explicit updates are followed.
	return item.section ?? (item.type || item.kind === "idea" ? "suggestion" : "recommended");
}

function Prompt({ section }: { section: Section }) {
	const { t } = useTranslation();
	const ask = useAskMainBot();
	const composer = useContext(ComposerQuoteContext);
	const [label, phrase] =
		section === "recommended"
			? [t("ideas.again"), t("ideas.againPrompt")]
			: section === "following"
				? [t("ideas.follow"), t("ideas.followPrompt")]
				: [t("ideas.exploreYonder"), t("ideas.explorePrompt")];
	return (
		<Button
			variant="secondary"
			size="sm"
			onClick={() => {
				ask(phrase);
				composer?.focusEditor?.();
			}}
		>
			<Sparkles size={ICON_SIZE.sm} aria-hidden />
			{label}
		</Button>
	);
}

function lastRead(key: string | undefined) {
	try {
		return key ? localStorage.getItem(key) : null;
	} catch {
		return null;
	}
}

// Keep the visible boundary stable throughout this visit. Store only the ID of a row that
// stayed in the reading area, not the last lazy-loaded row or a scroll offset.
type StreamProps = {
	section: Section;
	items: Idea[];
	local?: ComponentProps<typeof Stories>["local"];
	seen?: RefObject<number>;
};

export function Stream(props: StreamProps) {
	const conversation = useContext(ComposerQuoteContext)?.conversationId;
	const owner = useMe().data?.member.id ?? (props.local ? conversation : undefined);
	const key = owner ? `yonder.ideas:${owner}:${props.local ? "preview" : "account"}:${props.section}` : undefined;
	return <Reading key={key ?? props.section} {...props} storage={key} />;
}

function Reading({ storage, section, items, local, seen }: StreamProps & { storage: string | undefined }) {
	const { t } = useTranslation();
	const [marker] = useState(() => lastRead(storage));
	const furthest = useRef({ id: items[0]?.id, index: -1 });
	const list = useRef<HTMLDivElement>(null);
	const [head, setHead] = useState(items[0]?.id);
	const pendingCount = local
		? 0
		: Math.max(
				0,
				items.findIndex((i) => i.id === head),
			);
	const first = items[0]?.id;
	// Keep the visible list fixed while incoming posts wait above it.
	useLayoutEffect(() => {
		if (!pendingCount || !list.current?.closest("[data-frame-scroll]")?.scrollTop) setHead(first);
	}, [pendingCount, first]);
	const rows = pendingCount ? items.slice(pendingCount) : items;
	const start = rows[0]?.id;

	useEffect(() => {
		if (!list.current || typeof IntersectionObserver === "undefined") return;

		if (furthest.current.id !== start) furthest.current = { id: start, index: -1 };
		const pending = new Map<Element, ReturnType<typeof setTimeout>>();
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const index = Number(entry.target.getAttribute("data-index"));
					if (entry.isIntersecting && seen) seen.current = Math.max(seen.current, index + 1);
					clearTimeout(pending.get(entry.target));
					if (!storage || index <= furthest.current.index || entry.intersectionRatio < 0.55) continue;
					pending.set(
						entry.target,
						setTimeout(() => {
							const item = rows[index];
							if (!item || index <= furthest.current.index || document.hidden) return;
							furthest.current.index = index;
							try {
								localStorage.setItem(storage, item.id);
							} catch {
								// Reading still works without local persistence.
							}
						}, 900),
					);
				}
			},
			{ threshold: [0, 0.55], rootMargin: "0px 0px -12% 0px" },
		);
		for (const el of list.current.querySelectorAll("article[data-index]")) observer.observe(el);
		return () => {
			observer.disconnect();
			for (const timer of pending.values()) clearTimeout(timer);
		};
	}, [rows, storage, seen, start]);

	return (
		<>
			{pendingCount > 0 && (
				<div className="sticky top-[var(--spacing-2)] z-10 flex h-0 items-start justify-center">
					<Button
						variant="secondary"
						size="sm"
						onClick={() => {
							setHead(first);
							list.current?.closest("[data-frame-scroll]")?.scrollTo({ top: 0 });
						}}
					>
						<ArrowUp size={ICON_SIZE.sm} aria-hidden />
						{t("ideas.newItems", { count: pendingCount })}
					</Button>
				</div>
			)}
			{rows.length ? (
				<Stories
					items={rows}
					list={list}
					{...(local ? { local } : {})}
					afterItem={(item) =>
						item.id === marker ? (
							<div className="flex flex-col items-center gap-[var(--spacing-2)] py-[var(--spacing-3)]">
								<span className="text-caption text-[var(--color-text-secondary)]">{t("ideas.lastRead")}</span>
								{section === "recommended" && rows.at(-1)?.id !== marker && <Prompt section={section} />}
							</div>
						) : null
					}
				/>
			) : section !== "suggestion" ? (
				<BuiltInLibrary section={section} />
			) : null}
			<div className="flex flex-wrap items-center justify-center gap-[var(--spacing-4)] py-[var(--spacing-4)]">
				<Prompt section={section} />
				{section === "following" && (
					<Link className="text-caption text-[var(--color-accent-text)]" to="/tasks/scheduled">
						{t("ideas.manage")}
					</Link>
				)}
			</div>
		</>
	);
}

const BUILTIN_STARTERS: Record<
	Exclude<Section, "suggestion">,
	ReadonlyArray<{ id: string; tag: string; title: string; summary: string; prompt: string }>
> = {
	recommended: [
		{
			id: "builtin-meeting",
			tag: "内置灵感库",
			title: "会议录音自动沉淀行动项",
			summary: "录完自动保留原文与整理稿，提炼待办并交办给主助手持续跟进。",
			prompt: "帮我整理最近一次会议的待办事项并按优先级排期",
		},
		{
			id: "builtin-devices",
			tag: "功能推荐",
			title: "常用设备跨端协同",
			summary: "将主力 Mac 标为常用，让助手优先在常用设备上读取本地文档或整理桌面。",
			prompt: "帮我检查当前已连接的常用设备状态",
		},
		{
			id: "builtin-daily",
			tag: "主动交办",
			title: "每日重点与进行中的事",
			summary: "让 Bot 安静整理你正在经历的事情，不依赖外部公网抓取。",
			prompt: "整理我今天正在推进的 3 件核心事项和下一步建议",
		},
	],
	following: [
		{
			id: "builtin-follow-watch",
			tag: "主动交办",
			title: "只追踪你明确交办的主题",
			summary: "设置软性频率上限（如 10 分钟 20 条 / 每小时 50 条），避免无意义后台噪音。",
			prompt: "帮我新建一个关注主题，只在有关键进展时提醒我",
		},
	],
};

function BuiltInLibrary({ section }: { section: Exclude<Section, "suggestion"> }) {
	const { t } = useTranslation();
	const ask = useAskMainBot();
	const composer = useContext(ComposerQuoteContext);
	const starters = BUILTIN_STARTERS[section];
	return (
		<section className="flex flex-col gap-[var(--spacing-3)]" data-builtin-ideas data-empty-state="inline">
			<div className="flex items-center justify-between gap-[var(--spacing-2)] px-[var(--spacing-1)]">
				<span className="text-caption font-medium text-[var(--color-text-secondary)]">
					{t(section === "following" ? "ideas.noUpdates" : "ideas.empty")}
				</span>
				<span className="text-micro text-[var(--color-text-tertiary)]">软性限流保护 · 仅响应主动交办</span>
			</div>
			<ul className="grid gap-[var(--spacing-3)]">
				{starters.map((starter) => (
					<li
						key={starter.id}
						className="flex flex-col gap-[var(--spacing-2)] rounded-[var(--radius-card)] border border-[var(--color-border-subtle)] bg-[var(--color-bg-raised)] p-[var(--spacing-4)]"
					>
						<div className="flex items-center justify-between gap-[var(--spacing-2)]">
							<span className="rounded-[var(--radius-full)] bg-[var(--color-surface-subtle)] px-[var(--spacing-2)] py-[var(--spacing-hair)] text-micro font-medium text-[var(--color-accent-text)]">
								{starter.tag}
							</span>
						</div>
						<h3 className="text-body font-semibold text-[var(--color-text-primary)]">{starter.title}</h3>
						<p className="text-caption text-[var(--color-text-secondary)]">{starter.summary}</p>
						<div className="pt-[var(--spacing-1)]">
							<Button
								size="sm"
								variant="secondary"
								onClick={() => {
									ask(starter.prompt);
									composer?.focusEditor?.();
								}}
							>
								<Sparkles size={ICON_SIZE.sm} aria-hidden />
								交办给助手
							</Button>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}

import { Button, EmptyState } from "@yonder/ui-components";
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
				<EmptyState variant="inline" title={t(section === "following" ? "ideas.noUpdates" : "ideas.empty")} />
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

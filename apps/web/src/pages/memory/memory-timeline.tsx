import type { MemoryDay, MemoryLink, Schedule } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { ApiError, useMemoryActions, useMemoryDays } from "@yonder/ui-data";
import { LiquidLensBar, useOptionalSidePanel } from "@yonder/ui-shell";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { revealPageOnce } from "../../app/page-reveal.ts";
import { useMediaQuery } from "../../app/use-media-query.ts";
import { WatchDetail } from "../../app/watch-detail.tsx";
import { useOpenAttachmentDetail } from "../../preview/attachment-detail.tsx";
import { AttachmentPreview } from "../../preview/attachment-preview.tsx";
import type { PreviewFile } from "../../preview/file-kind.ts";
import { localDay } from "../items-format.ts";
import { MemoirContext, useMemoirContext } from "./memoir/memoir-context.tsx";
import type { EntryActions } from "./memory-actions.ts";
import { EntryDrawer } from "./memory-drawer.tsx";
import { dayName, isDateOnly, useMinute } from "./memory-format.ts";
import { MemoryThumb } from "./memory-media.tsx";
import { useSourceNavigation } from "./memory-navigation.ts";
import { useOverlayBox } from "./memory-overlay.ts";
import { MemoryNavigation } from "./memory-pin.tsx";
import type { RailDay } from "./memory-rail.tsx";
import { MemoryError, MemoryLoading, useErrorText } from "./memory-status.tsx";
import { isoWeek, summaryRange } from "./timeline/timeline-bands.tsx";
import { TimelineDaySection, type TimelineHost, TimelineHostProvider } from "./timeline/timeline-cards.tsx";
import { TimelineInline } from "./timeline/timeline-inline.tsx";
import { toTimelineDays } from "./timeline/timeline-model.ts";
import {
	HorizontalStories,
	highlightDays,
	StoryLinks,
	timelineStories,
	useStoryRotation,
} from "./timeline/timeline-stories.tsx";
import { VerticalStories } from "./timeline/vertical-stories.tsx";
import { upcomingPlans } from "./upcoming-plans.tsx";

function foldedEntry(scope: ParentNode, id: string) {
	return [...scope.querySelectorAll<HTMLButtonElement>("button[data-folded-entries]")].find((button) =>
		button.dataset.foldedEntries?.split(" ").includes(id),
	);
}

function dayEntries(day: MemoryDay) {
	return day.blocks.flatMap((block) =>
		block.type === "entry" ? [block.entry] : [...(block.stay.entry ? [block.stay.entry] : []), ...block.stay.entries],
	);
}

function timelineDenial({ error, isFetchNextPageError }: ReturnType<typeof useMemoryDays>) {
	return !isFetchNextPageError && error instanceof ApiError && [401, 403, 404].includes(error.status) ? error : null;
}

/** Days run oldest first. Each heading sticks within its day, the rail spans the frame. */
export function BasicMemoryTimeline({
	schedules,
	initialEntry,
	onEntryLanded,
}: {
	schedules?: Schedule[] | undefined;
	initialEntry?: string | undefined;
	onEntryLanded?: (() => void) | undefined;
}) {
	const { t, i18n } = useTranslation();
	const now = useMinute();
	const side = useOptionalSidePanel();
	const memoir = useMemoirContext();
	const query = useMemoryDays({ spans: true });
	const denied = timelineDenial(query);
	const { remove } = useMemoryActions();
	const onSource = useSourceNavigation().target;
	const openAttachment = useOpenAttachmentDetail();
	const errorText = useErrorText();
	const [open, setOpen] = useState<string | null>(null);
	const [preview, setPreview] = useState<PreviewFile>();
	const [pending, setPending] = useState<string | null>(initialEntry ?? null);

	const [flash, setFlash] = useState<string | null>(null);
	const [timeline, setTimeline] = useState<HTMLElement | null>(null);
	const location = useLocation();
	const ready = location.pathname === "/memory" && !!query.data;
	const attachTimeline = useCallback(
		(node: HTMLElement | null) => {
			setTimeline(node);
			if (ready) revealPageOnce("memory", node);
		},
		[ready],
	);
	const scroller = timeline?.closest<HTMLElement>("[data-frame-scroll]") ?? null;
	const frame = scroller?.parentElement ?? null;
	const box = useOverlayBox(scroller);
	const today = localDay(now);
	const plans = upcomingPlans(schedules ?? [], now).filter((plan) => plan.at.getTime() - now.getTime() <= 86_400_000);
	const hasSchedules = schedules !== undefined;
	const days = useMemo(
		() => timelineDays(query.data?.pages.flatMap((page) => page.items) ?? [], today, hasSchedules),
		[query.data, today, hasSchedules],
	);
	const chronological = useMemo(() => {
		const rows = toTimelineDays(days, now);
		// After midnight the previous response may not include the new local date yet.
		if (query.data && !rows.some((day) => day.date === today)) rows.push({ date: today, events: [] });
		return rows;
	}, [days, now, today, query.data]);
	const stories = useMemo(() => timelineStories(chronological), [chronological]);
	const [story, setStory] = useState<string | null>(null);
	const portrait = useMediaQuery("(max-width: 40rem) and (orientation: portrait)");
	const active = stories.find((s) => s.name === story);
	const vertical = story !== null && !active && portrait;
	const Stories = vertical ? VerticalStories : HorizontalStories;
	const byTime = story === null;
	const [all, setAll] = useState(false);
	const mixed = active && active.highlights.size > 0 && active.highlights.size < active.points.length;
	const view = byTime ? chronological : active ? (mixed && !all ? highlightDays(active) : active.days) : [];
	const position = useRef<{ date: string; offset: number } | null>(null);
	const storyTarget = useRef<string | undefined>(undefined);
	function select(name: string | null, showAll = false, id?: string) {
		if (byTime && scroller) {
			const top = scroller.getBoundingClientRect().top;
			const edge = top + (Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
			const day = Array.from(scroller.querySelectorAll<HTMLElement>(".tl-day")).find(
				(node) => node.getBoundingClientRect().bottom > edge,
			);
			const atEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
			position.current =
				!atEnd && day?.dataset.day ? { date: day.dataset.day, offset: day.getBoundingClientRect().top - top } : null;
		}
		storyTarget.current = id;
		if (id) setFlash(id);
		setOpen(null);
		setAll(showAll);
		setStory(name);
	}
	useLayoutEffect(() => {
		if (!scroller) return;
		if (vertical) {
			scroller.scrollTop = scroller.scrollHeight;
		} else if (story !== null) {
			const target = storyTarget.current && document.getElementById(`memory-entry-${storyTarget.current}`);
			if (target) target.scrollIntoView({ block: "start" });
			else {
				scroller.scrollTop = 0;
				const id = storyTarget.current;
				if (!id) return;
				const folded = foldedEntry(scroller, id);
				if (!folded) return;
				folded.click();
				const tick = requestAnimationFrame(() =>
					document.getElementById(`memory-entry-${id}`)?.scrollIntoView({ block: "start" }),
				);
				return () => cancelAnimationFrame(tick);
			}
		} else if (position.current) {
			const { date, offset } = position.current;
			const section = document.getElementById(`memory-day-${date}`);
			if (section)
				scroller.scrollTop += section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
		}
	}, [story, scroller, vertical]);
	const rotatingFocus = useStoryRotation(timeline);
	const previousDay = useRef(today);
	const more = useRef<HTMLDivElement>(null);
	const { hasNextPage, fetchNextPage, isFetchNextPageError, refetch } = query;
	const cursor = query.data?.pages.at(-1)?.nextCursor;
	const next = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
	// The calendar, scroll sentinel and deep links share one request. A failed or repeated cursor must stop automatic reads.
	const loadOlder =
		hasNextPage &&
		!denied &&
		!query.isFetching &&
		!isFetchNextPageError &&
		!(cursor && query.data?.pageParams?.includes(cursor))
			? next
			: undefined;
	const pageError = isFetchNextPageError ? (query.error as Error | null) : null;

	useEffect(() => {
		if (previousDay.current === today) return;
		previousDay.current = today;
		void refetch();
	}, [today, refetch]);

	useEffect(() => {
		const element = more.current;
		if (!byTime || !scroller || !element || !loadOlder || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) loadOlder();
			},
			{ root: scroller, rootMargin: "800px 0px 0px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [scroller, loadOlder, byTime]);

	// A date link may point into an older page. Stop loading at the first day of its range.
	const hash = location.hash || window.location.hash;
	const linkedWeek = /^#memory-week-(\d{4}-\d{2}-\d{2}--\d{4}-\d{2}-\d{2})$/u.exec(hash)?.[1];
	const linkedDay = /^#memory-day-(\d{4}-\d{2}-\d{2})$/u.exec(hash)?.[1];
	const start = linkedDay ?? linkedWeek?.slice(0, 10);
	const found = linkedWeek
		? days.some((d) => d.weekDigestPath === `/digests/week/${linkedWeek}.md`)
		: linkedDay && days.some((d) => d.date === linkedDay);
	const oldestLoaded = query.data?.pages.at(-1)?.items.at(-1)?.date;
	useEffect(() => {
		if (!found && start && oldestLoaded && oldestLoaded > start) loadOlder?.();
	}, [found, start, oldestLoaded, loadOlder]);

	// Following a link scrolls to that entry once it is on the page, opens it and flashes it.
	useEffect(() => {
		if (!pending) return;

		const target = document.getElementById(`memory-entry-${pending}`);
		if (!target && !byTime) {
			select(null);
			return;
		}
		if (!target) {
			const moreSteps = foldedEntry(scroller ?? document, pending);
			if (moreSteps) {
				moreSteps.click();
				const tick = requestAnimationFrame(() => {
					const step = document.getElementById(`memory-entry-${pending}`);
					if (step) {
						step.scrollIntoView({ block: "center" });
						showEntry(pending);
						setFlash(pending);
						setPending(null);
					}
				});
				return () => cancelAnimationFrame(tick);
			}
			loadOlder?.();
			return;
		}
		target.closest(".memory-fold")?.querySelector<HTMLButtonElement>(":scope > button[aria-expanded=false]")?.click();
		if (open !== pending && !side) {
			showEntry(pending);
			return;
		}
		target.scrollIntoView({ block: "center" });
		if (side) showEntry(pending);
		setFlash(pending);
		setPending(null);
		onEntryLanded?.();
	});
	useEffect(() => {
		if (!flash) return;
		const timer = window.setTimeout(() => setFlash(null), 1400);
		return () => window.clearTimeout(timer);
	}, [flash]);

	const actions: EntryActions = {
		open,
		flash,
		onToggle: showEntry,
		onLink: (link: MemoryLink) => setPending(link.entryId),
		onPreview: (file) => {
			if (!openAttachment(file)) setPreview(file);
		},
		onSource,
		onDelete: (id) => remove.mutate(id),
		deleting: remove.isPending ? (remove.variables ?? null) : null,
		deleteError: remove.error ? { id: remove.variables ?? "", error: remove.error } : null,
	};

	const byId = new Map(days.flatMap(dayEntries).map((entry) => [entry.id, entry] as const));
	function showEntry(id: string) {
		const entry = byId.get(id);
		if (!side || !entry) {
			setOpen((current) => (current === id ? null : id));
			return;
		}
		side.open({
			key: `timeline:${id}`,
			title: t("memory.timeline"),
			content: (
				<MemoirContext value={memoir}>
					<EntryPanel id={id} actions={actions} />
				</MemoirContext>
			),
		});
	}
	const host: TimelineHost = {
		stories: (event) => <StoryLinks event={event} current={story} select={select} />,
		inline: (event) =>
			event.entry && (side || event.entry.id !== open) ? (
				<TimelineInline entry={event.entry} actions={actions} />
			) : null,
		photos: (step) => ({
			nodes: (step.media ?? []).slice(0, 3).map((media, index, shown) => (
				<MemoryThumb
					key={media.attachment.id}
					more={index === shown.length - 1 ? Math.max(0, (step.photoCount ?? shown.length) - shown.length) : 0}
					media={media}
					persistent={!step.secretMedia}
					onOpen={(file) => {
						if (!openAttachment(file)) setPreview(file);
					}}
				/>
			)),
			total: step.photoCount ?? step.media?.length ?? 0,
		}),
		onJump: setPending,
		next: (event) => {
			const from = event.entry;
			const link = from?.links.find((candidate) => candidate.label === "next");
			const target = link ? byId.get(link.entryId) : undefined;
			if (!from || !link || !target) return null;
			const fromDate = isDateOnly(from.at) ? from.at : localDay(new Date(from.at));
			// An arrow only where the next node lies on another day.
			if (link.date <= fromDate) return null;
			return { id: target.id, title: target.title };
		},
		state: (event) => ({
			open: event.entry?.id === open,
			flash: event.span?.id === flash || event.entry?.id === flash,
		}),
		openable: (event) => {
			const e = event.entry;
			return Boolean(
				e &&
					(e.media.length ||
						e.materials.length ||
						e.quote ||
						e.links.length ||
						e.body ||
						e.sources.length ||
						e.deletable ||
						(e.text && e.size !== "note")),
			);
		},
		onEvent: (event) => {
			const id = event.entry?.id;
			if (id) actions.onToggle(id);
		},
		detail: (event) =>
			event.entry && open === event.entry.id ? (
				<div className="tl-detail" id={`memory-drawer-${event.entry.id}`}>
					<EntryDrawer entry={event.entry} actions={actions} />
				</div>
			) : null,
	};
	const weeks = view.map((day) => isoWeek(day.date).key);
	const summarized = new Set(weeks.filter((_, i) => view[i]?.weekDigestPath));
	const railDays: RailDay[] = view.map((day, i) => {
		const { name, sub } = dayName(day.date, now, t, i18n.language);
		return {
			date: day.date,
			name,
			sub,
			lead: day.lead ?? day.events[0]?.headline ?? "",
			monthStart: i === 0 || day.date.slice(0, 7) !== view[i - 1]?.date.slice(0, 7),
			weekStart: weeks[i] !== weeks[i - 1] && !summarized.has(weeks[i] ?? ""),
			weekSummary: day.weekDigestPath
				? `${t("memory.weekSummary")} · ${summaryRange(day.weekDigestPath, day.date)}`
				: "",
		};
	});

	if (query.isPending) return <MemoryLoading />;
	if (denied) return <MemoryError title={t("memory.loadFailed")} error={denied} retry={() => void refetch()} />;

	// The switcher belongs in the shell title. Day headings stay in the scroll flow.
	const title = frame?.querySelector("[data-memory-title]");
	const modes = (
		<LiquidLensBar
			ariaLabel={t("memory.memoirMode")}
			className="memory-modes glass-control mb-0 [--tabbar-height:var(--control-sm)]"
			cellClassName="text-caption font-medium cursor-pointer"
			items={[
				{ id: "time", label: t("memory.timeline"), selected: byTime },
				{ id: "story", label: t("memory.timelineByStory"), selected: !byTime },
			].map(({ id, label, selected }) => ({
				id,
				label,
				selected,
				onSelect: () => select(id === "time" ? null : ""),
				render: (layer) => (
					<span className={layer === "lens" ? "text-[var(--color-accent-text)]" : "text-[var(--color-text-secondary)]"}>
						{label}
					</span>
				),
			}))}
		/>
	);

	return (
		<section
			ref={attachTimeline}
			className={active ? "memory-timeline memory-story" : "memory-timeline"}
			aria-label={t("memory.timeline")}
			aria-busy={query.isPending}
		>
			{query.isError && !pageError ? (
				<MemoryError title={t("memory.loadFailed")} error={query.error} retry={() => void refetch()} />
			) : null}
			<div ref={more} className="memory-more">
				{pageError ? (
					<p role="alert" className="memory-error-line">
						{errorText(pageError)}
						<Button size="sm" variant="link" onClick={next}>
							{t("app.retry")}
						</Button>
					</p>
				) : null}
			</div>
			{!byTime && (active || stories.length > 0) && hasNextPage && !pageError ? (
				<Button size="sm" variant="link" onClick={loadOlder} disabled={!loadOlder}>
					{t("memory.timelineOlder")}
				</Button>
			) : null}
			{active ? (
				<div className="memory-story-heading">
					<h2 className="memory-story-title">{active.name}</h2>
					{mixed ? (
						<Button variant="link" size="sm" onClick={() => setAll(!all)}>
							{all ? t("memory.timelineKeyOnly") : t("memory.timelineShowAll", { count: active.points.length })}
						</Button>
					) : null}
				</div>
			) : !byTime ? (
				<Stories
					rotatingFocus={rotatingFocus}
					stories={stories}
					select={select}
					loadOlder={hasNextPage && !pageError ? loadOlder : undefined}
					loadingOlder={query.isFetchingNextPage}
				/>
			) : null}
			<TimelineHostProvider value={host}>
				{view.map((day) => (
					<TimelineDaySection key={day.date} day={day} now={now} current={byTime && day.date === today} />
				))}
			</TimelineHostProvider>
			{title ? createPortal(modes, title) : modes}
			{frame && timeline && scroller && box
				? createPortal(
						<MemoryNavigation
							timeline={timeline}
							scroller={scroller}
							now={now}
							days={railDays}
							plans={byTime ? plans : []}
							box={box}
							startAtLatest={byTime && !position.current && !start && !initialEntry}
							linkedDay={byTime && !position.current ? linkedDay : undefined}
							history={{
								oldest: oldestLoaded,
								loadOlder,
								loading: query.isFetchingNextPage,
								retry: pageError ? next : undefined,
							}}
							onBack={active ? () => select("") : undefined}
						/>,
						frame,
					)
				: null}
			{preview ? <AttachmentPreview file={preview} onClose={() => setPreview(undefined)} /> : null}
		</section>
	);
}

function timelineDays(days: MemoryDay[], today: string, hasSchedules: boolean): MemoryDay[] {
	return days.flatMap((day) => {
		// Only today's projections can stand in for a schedule list that hasn't loaded.
		const blocks =
			day.date === today && !hasSchedules
				? day.blocks
				: day.blocks.filter(
						(block) => block.type !== "entry" || block.entry.deletable || !block.entry.id.startsWith("plan-"),
					);
		const { steps, places, photos } = day.digest ?? {};
		return day.date === today ||
			blocks.length ||
			day.digestPath ||
			day.weekDigestPath ||
			steps != null ||
			places ||
			photos ||
			(day.state === "failed" && day.failure)
			? [{ ...day, blocks }]
			: [];
	});
}

function EntryPanel({ id, actions }: { id: string; actions: EntryActions }) {
	const query = useMemoryDays({ spans: true });
	const { remove } = useMemoryActions();
	const side = useOptionalSidePanel();
	const { page, setTitle } = useContext(WatchDetail) ?? {};
	// A tab outlives the click that opened it. Read the same grouped pages as
	// the list, including refreshed sources on a card whose id hasn't changed.
	const denied = timelineDenial(query);
	const entry = useMemo(() => {
		if (denied || query.isPlaceholderData) return;
		for (const page of query.data?.pages ?? []) {
			for (const day of page.items) {
				const current = dayEntries(day).find((item) => item.id === id);
				if (current) return current;
			}
		}
	}, [query.data, query.isPlaceholderData, denied, id]);
	const title = entry?.title;
	useLayoutEffect(() => {
		if (!page || !setTitle || !title) return;
		setTitle(page, title);
		return () => setTitle(page);
	}, [page, setTitle, title]);
	const missing = !entry && query.isSuccess && query.data && !query.isPlaceholderData && !query.isFetching;
	useLayoutEffect(() => {
		if (denied || missing) side?.close(`timeline:${id}`);
	}, [side, id, denied, missing]);
	if (!entry)
		return query.isError && !denied ? (
			<MemoryError error={query.error} retry={() => void query.refetch()} />
		) : (
			<MemoryLoading />
		);
	return (
		<div className="overflow-y-auto min-h-0 flex-1">
			<EntryDrawer
				entry={entry}
				actions={{
					...actions,
					open: entry.id,
					onDelete: (id) => remove.mutate(id, { onSuccess: () => side?.close(`timeline:${id}`) }),
					deleting: remove.isPending ? entry.id : null,
					deleteError: remove.error ? { id: entry.id, error: remove.error } : null,
				}}
			/>
		</div>
	);
}

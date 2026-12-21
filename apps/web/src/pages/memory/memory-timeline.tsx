import type { MemoryDay, MemoryEntry, MemoryLink, Schedule } from "@yonder/protocol";
import { Button, EmptyState } from "@yonder/ui-components";
import { useMemoryActions, useMemoryDays } from "@yonder/ui-data";
import { useOptionalSidePanel } from "@yonder/ui-shell";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { useOpenAttachmentDetail } from "../../preview/attachment-detail.tsx";
import { AttachmentPreview } from "../../preview/attachment-preview.tsx";
import type { PreviewFile } from "../../preview/file-kind.ts";
import { localDay } from "../items-format.ts";
import { MemoirContext, useMemoirContext } from "./memoir/memoir-context.tsx";
import type { EntryActions } from "./memory-actions.ts";
import { EntryDrawer } from "./memory-drawer.tsx";
import { dayName, useMinute } from "./memory-format.ts";
import { MemoryThumb } from "./memory-media.tsx";
import { useSourceNavigation } from "./memory-navigation.ts";
import { useOverlayBox } from "./memory-overlay.ts";
import { MemoryPinBar, PIN_HEIGHT } from "./memory-pin.tsx";
import type { RailDay } from "./memory-rail.tsx";
import { MemoryError, MemoryLoading, useErrorText } from "./memory-status.tsx";
import { TimelineDaySection, type TimelineHost, TimelineHostProvider } from "./timeline/timeline-cards.tsx";
import { TimelineInline } from "./timeline/timeline-inline.tsx";
import { toTimelineDays } from "./timeline/timeline-model.ts";
import { upcomingPlans } from "./upcoming-plans.tsx";
import "./timeline/timeline-cards.css";
import "./timeline/timeline-part-icons.css";

/**
 * Days newest first, each with its entries on one spine. A pinned
 * bar names the day under the top edge, and a date index waits on the right edge. Both are drawn
 * over the scroller, so neither moves the content.
 */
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
	const { remove } = useMemoryActions();
	const onSource = useSourceNavigation().target;
	const openAttachment = useOpenAttachmentDetail();
	const errorText = useErrorText();
	const [open, setOpen] = useState<string | null>(null);
	const [preview, setPreview] = useState<PreviewFile>();
	const [pending, setPending] = useState<string | null>(initialEntry ?? null);

	const [flash, setFlash] = useState<string | null>(null);
	const [timeline, setTimeline] = useState<HTMLElement | null>(null);
	const scroller = timeline?.closest<HTMLElement>("[data-frame-scroll]") ?? null;
	const frame = scroller?.parentElement ?? null;
	const box = useOverlayBox(timeline, scroller);
	const today = localDay(now);
	const plans = upcomingPlans(schedules ?? [], now).filter((plan) => plan.at.getTime() - now.getTime() <= 86_400_000);
	const hasSchedules = schedules !== undefined;
	const days = useMemo(
		() => timelineDays(query.data?.pages.flatMap((page) => page.items) ?? [], today, hasSchedules),
		[query.data, today, hasSchedules],
	);
	const previousDay = useRef(today);
	const more = useRef<HTMLDivElement>(null);
	const { hasNextPage, fetchNextPage, isFetchNextPageError, refetch } = query;
	const cursor = query.data?.pages.at(-1)?.nextCursor;
	const next = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
	// The calendar, scroll sentinel and deep links share one request. A failed or repeated cursor must stop automatic reads.
	const loadOlder =
		hasNextPage && !query.isFetching && !isFetchNextPageError && !(cursor && query.data?.pageParams?.includes(cursor))
			? next
			: undefined;
	const pageError = isFetchNextPageError ? (query.error as Error | null) : null;

	useEffect(() => {
		if (previousDay.current === today) return;
		previousDay.current = today;
		void refetch();
	}, [today, refetch]);

	// Load older days as the end of the list comes near.
	useEffect(() => {
		const element = more.current;
		if (!element || !loadOlder || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) loadOlder();
			},
			{ root: scroller, rootMargin: "800px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [scroller, loadOlder]);

	// A date link may point into an older page. Stop loading at the first day of its range.
	const hash = useLocation().hash || window.location.hash;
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
	useEffect(() => {
		if (linkedDay && found) document.getElementById(`memory-day-${linkedDay}`)?.scrollIntoView({ block: "start" });
	}, [linkedDay, found]);

	// Following a link scrolls to that entry once it is on the page, opens it and flashes it.
	useEffect(() => {
		if (!pending) return;

		const target = document.getElementById(`memory-entry-${pending}`);
		if (!target) {
			const moreSteps = [...document.querySelectorAll<HTMLButtonElement>("button[data-folded-entries]")].find(
				(button) => button.dataset.foldedEntries?.split(" ").includes(pending),
			);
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

	const scrollToDay = (date: string, smooth = false) => {
		const section = document.getElementById(`memory-day-${date}`);
		if (!section || !scroller) return;

		const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
		// A native header can float over the scroller; land below it.
		const inset = box ? box.top - scroller.offsetTop : 0;
		scroller.scrollTo({
			top: top - inset - PIN_HEIGHT,
			behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto",
		});
	};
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
	const view = toTimelineDays(days, now).reverse();
	const byId = new Map(
		days
			.flatMap((day) =>
				day.blocks.flatMap((block) =>
					block.type === "entry"
						? [block.entry]
						: [...(block.stay.entry ? [block.stay.entry] : []), ...block.stay.entries],
				),
			)
			.map((entry) => [entry.id, entry] as const),
	);
	function showEntry(id: string) {
		const entry = byId.get(id);
		if (!side || !entry) {
			setOpen((current) => (current === id ? null : id));
			return;
		}
		side.open({
			key: `timeline:${id}`,
			title: entry.title,
			content: (
				<MemoirContext value={memoir}>
					<EntryPanel entry={entry} actions={actions} />
				</MemoirContext>
			),
		});
	}
	const host: TimelineHost = {
		inline: (event) => (side && event.entry ? <TimelineInline entry={event.entry} actions={actions} /> : null),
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
			const gap = (Date.parse(link.date) - Date.parse(localDay(new Date(from.at)))) / 86_400_000;
			// An arrow only where the next node lies on another day.
			if (gap < 1) return null;
			return { id: target.id, title: target.title };
		},
		state: (event) => ({ open: event.entry?.id === open, flash: event.entry?.id === flash }),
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
	const railDays: RailDay[] = view.map((day, i) => {
		const { name, sub } = dayName(day.date, now, t, i18n.language);
		return {
			date: day.date,
			name,
			sub,
			lead: day.lead ?? day.events[0]?.headline ?? "",
			monthStart: i === 0 || day.date.slice(0, 7) !== view[i - 1]?.date.slice(0, 7),
		};
	});

	if (query.isPending) return <MemoryLoading />;
	const empty = query.isSuccess && !hasNextPage && !view.length;
	if (empty && !plans.length) return <EmptyState title={t("memory.timelineEmpty")} />;

	return (
		<section
			ref={setTimeline}
			className="memory-timeline"
			aria-label={t("memory.timeline")}
			aria-busy={query.isPending}
		>
			{query.isError && !pageError ? (
				<MemoryError title={t("memory.loadFailed")} error={query.error} retry={() => void refetch()} />
			) : null}
			{empty ? <EmptyState title={t("memory.timelineEmpty")} /> : null}
			<TimelineHostProvider value={host}>
				{view.map((day) => (
					<TimelineDaySection key={day.date} day={day} now={now} />
				))}
			</TimelineHostProvider>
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
			{frame && timeline && scroller && box
				? createPortal(
						<MemoryPinBar
							timeline={timeline}
							scroller={scroller}
							now={now}
							days={railDays}
							plans={plans}
							box={box}
							onJump={scrollToDay}
							history={{
								oldest: oldestLoaded,
								loadOlder,
								loading: query.isFetchingNextPage,
								retry: pageError ? next : undefined,
							}}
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
		return blocks.length ||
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

function EntryPanel({ entry, actions }: { entry: MemoryEntry; actions: EntryActions }) {
	const { remove } = useMemoryActions();
	const side = useOptionalSidePanel();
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

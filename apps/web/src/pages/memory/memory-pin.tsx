import { IconButton } from "@yonder/ui-components";
import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { ArrowDown, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { daysAgo, memoryFormat, parseDay } from "./memory-format.ts";
import type { OverlayBox } from "./memory-overlay.ts";
import { MemoryRail, type RailDay } from "./memory-rail.tsx";
import { UpcomingPlans, type upcomingPlans } from "./upcoming-plans.tsx";

function readingTop(scroller: HTMLElement) {
	return scroller.getBoundingClientRect().top + (Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
}

type RailTarget = { date: string; week?: boolean };
function scrollToDay(scroller: HTMLElement, { date, week }: RailTarget) {
	const section = scroller.querySelector(`#memory-day-${date}`);
	if (!section) return;
	const summary = week && section.querySelector(".tl-weekly");
	const inset = summary ? (section.querySelector(".tl-day-head")?.getBoundingClientRect().height ?? 0) : 0;
	scroller.scrollTop += (summary || section).getBoundingClientRect().top - readingTop(scroller) - inset;
}

/** A weekly disclosure opens below its button, a list above it. Keep the start in view for long passages. */
function revealFold(toggle: Element, scroller: HTMLElement) {
	const heading = toggle.closest(".tl-day")?.querySelector(".tl-day-head");
	const line = readingTop(scroller) + (heading?.getBoundingClientRect().height ?? 0);
	const body = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
	if (!body || !toggle.isConnected) return;
	const button = toggle.getBoundingClientRect();
	const content = body.getBoundingClientRect();
	const bottom =
		scroller.getBoundingClientRect().bottom - (Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0);
	const room = Math.min(button.top, content.top) - line;
	scroller.scrollTop += Math.max(0, Math.min(room, Math.max(button.bottom, content.bottom) - bottom + 12));
}

export function MemoryNavigation({
	onBack,
	timeline,
	scroller,
	now,
	startAtLatest,
	linkedDay,
	box,
	days,
	plans,
	history: { oldest, loadOlder, loading, retry },
}: {
	onBack?: (() => void) | undefined;
	timeline: HTMLElement;
	scroller: HTMLElement;
	now: Date;
	startAtLatest: boolean;
	linkedDay: string | undefined;
	box: OverlayBox;
	days: RailDay[];
	plans: ReturnType<typeof upcomingPlans>;
	history: {
		oldest: string | undefined;
		loadOlder: (() => void) | undefined;
		loading: boolean;
		retry: (() => void) | undefined;
	};
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const actions = scroller.parentElement?.querySelector("[data-memory-action]");
	// The last few dates can share one scroll offset. Keep the explicit choice until the reader moves.
	const selected = useRef<RailTarget | null>(null);
	const follow = useRef(startAtLatest);
	const anchor = useRef<{ section: HTMLElement; top: number; scroll: number } | null>(null);
	const foldPositions = useRef(new WeakMap<Element, number>());
	const expanded = useRef<Element | null>(null);
	const refresh = useRef<(() => void) | null>(null);
	const [focus, setFocus] = useState(0);
	const [panel, setPanel] = useState<"plans" | "dates" | null>(null);
	const lastPanel = useRef<"plans" | "dates">("plans");
	if (panel) lastPanel.current = panel;
	const [calendarDay, setCalendarDay] = useState("");
	const [month, setMonth] = useState("");
	const latest = days.at(-1);
	const release = useCallback(() => {
		follow.current = false;
		selected.current = null;
		expanded.current = null;
	}, []);
	// A day link is the same choice as a calendar jump. Keep it through async
	// summaries and image layout, until the reader deliberately scrolls away.
	useLayoutEffect(() => {
		if (!startAtLatest || linkedDay) release();
		else follow.current = true;
		if (linkedDay) selected.current = { date: linkedDay };
	}, [linkedDay, startAtLatest, release]);
	useLayoutEffect(() => {
		const sections = Array.from(timeline.querySelectorAll<HTMLElement>(".tl-day"));
		if (!sections.length) return;
		const update = () => {
			if (!scroller.clientHeight) return;
			const line = readingTop(scroller);
			const bottom = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
			// Digest text can grow between assigning scrollTop and receiving its scroll event.
			if (!bottom && anchor.current && scroller.scrollTop < anchor.current.scroll) follow.current = false;
			const requested = selected.current ? days.findIndex((item) => item.date === selected.current?.date) : -1;
			// Calendar, date label and rail always describe the same day.
			const index =
				requested >= 0
					? requested
					: bottom
						? sections.length - 1
						: Math.max(
								0,
								sections.findLastIndex((s) => s.getBoundingClientRect().top <= line + 4),
							);
			const section = sections[index];
			if (!section) return;
			anchor.current = { section, top: section.offsetTop, scroll: scroller.scrollTop };
			setFocus(index);
		};
		// Prepending days and loading their summaries move the old day. Compensate only
		// for the change above that day, without undoing a scroll or a deep link.
		const restore = () => {
			if (!scroller.clientHeight) return;
			const prior = anchor.current;
			if (follow.current) scroller.scrollTop = scroller.scrollHeight;
			else if (selected.current) scrollToDay(scroller, selected.current);
			else if (prior?.section.isConnected && prior.scroll === scroller.scrollTop) {
				scroller.scrollTop += prior.section.offsetTop - prior.top;
			}
			// The lower dock can change height when the newly visible text becomes selectable.
			if (expanded.current) revealFold(expanded.current, scroller);
			update();
		};
		refresh.current = update;
		restore();
		const onScroll = () => {
			// A pending scroll from our restore can arrive after another digest reflows,
			// before ResizeObserver. Keep the old position for that next adjustment.
			if (anchor.current?.scroll === scroller.scrollTop) return;
			if (selected.current) {
				// Shorter summaries can clamp the old position to the new bottom before ResizeObserver runs.
				const max = scroller.scrollHeight - scroller.clientHeight;
				if (anchor.current && anchor.current.scroll > max && Math.abs(scroller.scrollTop - max) < 1) return;
				release();
			}
			update();
		};
		scroller.addEventListener("scroll", onScroll, { passive: true });
		// A jump or inline expansion moves the reader. Opening a detail pane only
		// changes the available height temporarily, so keep its return position.
		const handleClick = (event: MouseEvent) => {
			if (!(event.target instanceof Element)) return;
			const date = event.target.closest(".tl-day-calendar")?.closest<HTMLElement>("[data-day]")?.dataset.day;
			if (date) {
				setCalendarDay(date);
				setMonth(date.slice(0, 7));
				setPanel("dates");
				return;
			}
			const toggle = event.target.closest(".tl-weekly-toggle, .tl-day-summary[aria-expanded]");
			if (!toggle) {
				if (event.target.closest('a[href^="#memory-entry-"], .tl-next, [data-folded-entries]')) release();
				return;
			}
			release();
			if (toggle.getAttribute("aria-expanded") === "false") {
				foldPositions.current.set(toggle, toggle.getBoundingClientRect().top);
				expanded.current = toggle;
				return;
			}
			const before = foldPositions.current.get(toggle);
			foldPositions.current.delete(toggle);
			requestAnimationFrame(() => {
				if (toggle.isConnected && before !== undefined)
					scroller.scrollTop += toggle.getBoundingClientRect().top - before;
			});
		};
		timeline.addEventListener("click", handleClick);
		const onKey = (e: KeyboardEvent) => {
			if (["Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", " "].includes(e.key)) release();
		};
		scroller.addEventListener("touchmove", release, { passive: true });
		scroller.addEventListener("wheel", release, { passive: true });
		scroller.addEventListener("keydown", onKey);
		const observer = new ResizeObserver(restore);
		observer.observe(timeline);
		observer.observe(scroller);
		return () => {
			refresh.current = null;
			timeline.removeEventListener("click", handleClick);
			scroller.removeEventListener("scroll", onScroll);
			scroller.removeEventListener("touchmove", release);
			scroller.removeEventListener("wheel", release);
			scroller.removeEventListener("keydown", onKey);
			observer.disconnect();
		};
	}, [timeline, scroller, days, release]);
	// Load through the first of the previous non-empty month, then wait for a month change.
	const months = [...new Set(days.map((d) => d.date.slice(0, 7)))];
	const index = months.indexOf(month);
	const previous = months[index - 1];
	const needsHistory = panel === "dates" && index >= 0 && (!previous || !oldest || oldest > `${previous}-01`);
	useEffect(() => {
		if (needsHistory) loadOlder?.();
	}, [needsHistory, loadOlder]);
	const day = days[focus] ?? days[0];
	if (!day && !plans.length && !onBack) return null;
	const formatMonth = (date: string) =>
		parseDay(date).toLocaleDateString(i18n.language, { year: "numeric", month: "long" });
	const close = () => setPanel(null);
	const jump = (date: string, target: "date" | "latest" | "week" = "date") => {
		close();
		expanded.current = null;
		follow.current = target === "latest";
		selected.current = follow.current ? null : { date, week: target === "week" };
		if (selected.current) scrollToDay(scroller, selected.current);
		else scroller.scrollTop = scroller.scrollHeight;
		refresh.current?.();
	};
	const first = month ? parseDay(`${month}-01`) : now;
	const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
	const actionLabel = (label: string) => ({ "aria-label": label, title: label });
	const action = onBack ? (
		<IconButton {...actionLabel(t("memory.timelineStoriesBack"))} onClick={onBack}>
			<ChevronLeft aria-hidden />
		</IconButton>
	) : plans.length ? (
		<IconButton
			{...actionLabel(t("memory.upNext"))}
			aria-haspopup="dialog"
			aria-expanded={panel === "plans"}
			onClick={() => setPanel("plans")}
		>
			<Clock3 aria-hidden />
		</IconButton>
	) : latest && day !== latest ? (
		<IconButton
			{...actionLabel(t(daysAgo(latest.date, now) === 0 ? "memory.today" : "memory.backToLatest"))}
			onClick={() => jump(latest.date, "latest")}
		>
			<ArrowDown aria-hidden />
		</IconButton>
	) : null;
	return (
		<>
			{actions ? createPortal(action, actions) : action}
			<MemoryRail
				days={days}
				current={focus}
				onJump={(date, week) => jump(date, week ? "week" : date === latest?.date ? "latest" : "date")}
				onScroll={release}
				style={{ top: box.top + 18, bottom: box.bottom + 20 }}
				scroller={scroller}
			/>
			<Overlay
				open={Boolean(panel && (panel === "plans" || day))}
				onClose={close}
				mode={mode}
				title={t((panel ?? lastPanel.current) === "dates" ? "memory.jumpDay" : "memory.upNext")}
				mobilePresentation="sheet"
				size="small"
				closeLabel={t("app.close")}
			>
				{(panel ?? lastPanel.current) === "plans" ? (
					<UpcomingPlans plans={plans} now={now} onSelect={close} />
				) : (
					<div className="memory-calendar">
						<div>
							<strong>{formatMonth(`${month}-01`)}</strong>
							{needsHistory && loading ? <small role="status">{t("app.loading")}</small> : null}
							{needsHistory && retry ? (
								<button type="button" onClick={retry}>
									{t("app.retry")}
								</button>
							) : null}
							{[-1, 1].map((delta) => {
								const next = months[index + delta];
								return (
									<button
										type="button"
										key={delta}
										onClick={() => next && setMonth(next)}
										disabled={!next}
										aria-label={next ? formatMonth(`${next}-01`) : undefined}
									>
										{delta < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
									</button>
								);
							})}
						</div>
						{Array.from({ length: 7 }, (_, n) => n + 1).map((n) => (
							<small key={n}>{new Date(2024, 0, n).toLocaleDateString(i18n.language, { weekday: "short" })}</small>
						))}
						{Array.from({ length: count }, (_, n) => n + 1).map((n) => {
							const date = `${month}-${String(n).padStart(2, "0")}`;
							return (
								<button
									type="button"
									key={date}
									aria-label={memoryFormat.date(date, i18n.language, false)}
									data-calendar-day
									aria-current={date === calendarDay ? "date" : undefined}
									style={n === 1 ? { gridColumnStart: ((first.getDay() + 6) % 7) + 1 } : undefined}
									disabled={!days.some((d) => d.date === date)}
									onClick={() => jump(date)}
								>
									{n}
								</button>
							);
						})}
						<button type="button" onClick={() => latest && jump(latest.date, "latest")}>
							{t("memory.backToLatest")}
						</button>
					</div>
				)}
			</Overlay>
		</>
	);
}

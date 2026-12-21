import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { memoryFormat, parseDay } from "./memory-format.ts";
import type { OverlayBox } from "./memory-overlay.ts";
import { MemoryRail, type RailDay } from "./memory-rail.tsx";
import { UpcomingPlans, type upcomingPlans } from "./upcoming-plans.tsx";

const PIN_HEIGHT = 56;

function scrollToDay(date: string) {
	document.getElementById(`memory-day-${date}`)?.scrollIntoView({ block: "start" });
}

export function MemoryPinBar({
	timeline,
	scroller,
	now,
	startAtLatest,
	box,
	days,
	plans,
	history: { oldest, loadOlder, loading, retry },
}: {
	timeline: HTMLElement;
	scroller: HTMLElement;
	now: Date;
	startAtLatest: boolean;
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
	const bar = useRef<HTMLDivElement>(null);
	// The last few dates can share one scroll offset. Keep the explicit choice until the reader moves.
	const selected = useRef<string | null>(null);
	const follow = useRef(startAtLatest);
	const anchor = useRef<{ section: HTMLElement; top: number; scroll: number } | null>(null);
	const refresh = useRef<(() => void) | null>(null);
	const [focus, setFocus] = useState({ index: 0, pinned: false });
	const [panel, setPanel] = useState<"plans" | "dates" | null>(null);
	const [month, setMonth] = useState("");
	const latest = days.at(-1);
	const release = useCallback(() => {
		follow.current = false;
		selected.current = null;
	}, []);
	useLayoutEffect(() => {
		const sections = Array.from(timeline.querySelectorAll<HTMLElement>(".tl-day"));
		if (!sections.length) return;
		const update = () => {
			if (!scroller.clientHeight) return;
			const line = bar.current?.getBoundingClientRect().bottom ?? 0;
			const bottom = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
			// Digest text can grow between assigning scrollTop and receiving its scroll event.
			if (!bottom && anchor.current && scroller.scrollTop < anchor.current.scroll) follow.current = false;
			const requested = selected.current ? days.findIndex((item) => item.date === selected.current) : -1;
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
			const head = section.querySelector(".tl-day-head");
			const pinned =
				requested >= 0 || (!bottom && index > 0) || (head?.getBoundingClientRect().top ?? Infinity) < line - 12;
			setFocus((old) => (old.index === index && old.pinned === pinned ? old : { index, pinned }));
		};
		// Prepending days and loading their summaries move the old day. Compensate only
		// for the change above that day, without undoing a scroll or a deep link.
		const restore = () => {
			if (!scroller.clientHeight) return;
			const prior = anchor.current;
			if (follow.current) scroller.scrollTop = scroller.scrollHeight;
			else if (selected.current) scrollToDay(selected.current);
			else if (prior?.section.isConnected && prior.scroll === scroller.scrollTop) {
				scroller.scrollTop += prior.section.offsetTop - prior.top;
			}
			update();
		};
		refresh.current = update;
		restore();
		scroller.addEventListener("scroll", update, { passive: true });
		// A jump or inline expansion moves the reader. Opening a detail pane only
		// changes the available height temporarily, so keep its return position.
		const stopFollowing = (event: MouseEvent) => {
			if (
				event.target instanceof Element &&
				event.target.closest(
					'a[href^="#memory-entry-"], .tl-next, .tl-weekly-toggle, .tl-day-summary[aria-expanded], [data-folded-entries]',
				)
			)
				release();
		};
		timeline.addEventListener("click", stopFollowing);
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
			timeline.removeEventListener("click", stopFollowing);
			scroller.removeEventListener("scroll", update);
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
	const day = days[focus.index] ?? days[0];
	if (!day && !plans.length) return null;
	const formatMonth = (date: string) =>
		parseDay(date).toLocaleDateString(i18n.language, { year: "numeric", month: "long" });
	const close = () => setPanel(null);
	const jump = (date: string, bottom = false) => {
		close();
		follow.current = bottom;
		selected.current = bottom ? null : date;
		if (bottom) scroller.scrollTop = scroller.scrollHeight;
		else scrollToDay(date);
		refresh.current?.();
	};
	const first = month ? parseDay(`${month}-01`) : now;
	const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
	return (
		<>
			<div className="memory-pin" ref={bar} style={{ top: box.top, height: PIN_HEIGHT }}>
				{day ? (
					<button
						type="button"
						className="glass-control"
						aria-haspopup="dialog"
						onClick={() => {
							setMonth(day.date.slice(0, 7));
							setPanel("dates");
						}}
					>
						<CalendarDays size={17} aria-hidden />
						{focus.pinned
							? `${memoryFormat.date(day.date, i18n.language, false)} ${memoryFormat.weekday(day.date, i18n.language)}`
							: formatMonth(day.date)}
						<ChevronDown size={14} aria-hidden />
					</button>
				) : null}
				{plans.length ? (
					<button
						type="button"
						className="glass-control memory-plans"
						aria-haspopup="dialog"
						onClick={() => setPanel("plans")}
					>
						<Clock3 size={17} aria-hidden />
						{t("memory.upNext")}
					</button>
				) : null}
			</div>
			<MemoryRail
				days={days}
				current={focus.index}
				onJump={(date) => jump(date, date === latest?.date)}
				onScroll={release}
				style={{ top: box.top + PIN_HEIGHT + 18, bottom: box.bottom + 20 }}
				scroller={scroller}
			/>
			{panel && (panel === "plans" || day) ? (
				<Overlay
					open
					onClose={close}
					mode={mode}
					title={t(panel === "dates" ? "memory.jumpDay" : "memory.upNext")}
					mobilePresentation="sheet"
					size="small"
					closeLabel={t("app.close")}
				>
					{panel === "plans" ? (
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
										aria-current={date === day?.date ? "date" : undefined}
										style={n === 1 ? { gridColumnStart: ((first.getDay() + 6) % 7) + 1 } : undefined}
										disabled={!days.some((d) => d.date === date)}
										onClick={() => jump(date)}
									>
										{n}
									</button>
								);
							})}
							<button type="button" onClick={() => latest && jump(latest.date, true)}>
								{t("memory.backToLatest")}
							</button>
						</div>
					)}
				</Overlay>
			) : null}
		</>
	);
}

import { Overlay, useShellChrome } from "@yonder/ui-shell";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { memoryFormat, parseDay } from "./memory-format.ts";
import type { OverlayBox } from "./memory-overlay.ts";
import { MemoryRail, type RailDay } from "./memory-rail.tsx";
import { UpcomingPlans, type upcomingPlans } from "./upcoming-plans.tsx";

export const PIN_HEIGHT = 56;

export function MemoryPinBar({
	timeline,
	scroller,
	now,
	onJump,
	box,
	days,
	plans,
}: {
	timeline: HTMLElement;
	scroller: HTMLElement;
	now: Date;
	onJump: (date: string) => void;
	box: OverlayBox;
	days: RailDay[];
	plans: ReturnType<typeof upcomingPlans>;
}) {
	const { t, i18n } = useTranslation();
	const { mode } = useShellChrome();
	const bar = useRef<HTMLDivElement>(null);
	const [focus, setFocus] = useState({ index: 0, pinned: false });
	const [panel, setPanel] = useState<"plans" | "dates" | null>(null);
	const [month, setMonth] = useState("");
	useEffect(() => {
		const sections = Array.from(timeline.querySelectorAll<HTMLElement>(".tl-day")).slice(0, days.length);
		const update = () => {
			const line = bar.current?.getBoundingClientRect().bottom ?? 0;
			const index = Math.max(
				0,
				sections.findLastIndex((s) => s.getBoundingClientRect().top <= line + 4),
			);
			const head = sections[index]?.querySelector(".tl-day-head");
			const pinned = (head?.getBoundingClientRect().top ?? Infinity) < line - 12;
			setFocus((old) => (old.index === index && old.pinned === pinned ? old : { index, pinned }));
		};
		update();
		scroller.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(timeline);
		observer.observe(scroller);
		return () => {
			scroller.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [timeline, scroller, days]);
	const day = days[focus.index] ?? days[0];
	if (!day) return null;
	const formatMonth = (date: string) =>
		parseDay(date).toLocaleDateString(i18n.language, { year: "numeric", month: "long" });
	const close = () => setPanel(null);
	const jump = (date: string) => {
		close();
		onJump(date);
	};
	const months = [...new Set(days.map((d) => d.date.slice(0, 7)))].reverse();
	const index = months.indexOf(month);
	const first = parseDay(`${month || months[0]}-01`);
	const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
	return (
		<>
			<div className="memory-pin" ref={bar} style={{ top: box.top, height: PIN_HEIGHT }}>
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
				{plans.length ? (
					<button type="button" className="glass-control" aria-haspopup="dialog" onClick={() => setPanel("plans")}>
						<Clock3 size={17} aria-hidden />
						{t("memory.upNext")}
					</button>
				) : null}
			</div>
			<MemoryRail
				days={days}
				current={focus.index}
				onJump={onJump}
				style={{ top: box.top + 86, bottom: box.bottom + 36 }}
				scroller={scroller}
			/>
			{panel ? (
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
										aria-current={date === day.date ? "date" : undefined}
										style={n === 1 ? { gridColumnStart: ((first.getDay() + 6) % 7) + 1 } : undefined}
										disabled={!days.some((d) => d.date === date)}
										onClick={() => jump(date)}
									>
										{n}
									</button>
								);
							})}
							<button type="button" onClick={() => jump(days[0]?.date ?? day.date)}>
								{t("memory.backToToday")}
							</button>
						</div>
					)}
				</Overlay>
			) : null}
		</>
	);
}

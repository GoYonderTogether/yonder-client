import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { dayName } from "../memory/memory-format.ts";
import { MemoryThumb } from "../memory/memory-media.tsx";
import { MemoryRail } from "../memory/memory-rail.tsx";
import "../memory/memory-overlay.css";
import {
	dayOf,
	type Moment,
	type OpenRecord,
	periodLabel,
	periodStart,
	photoCount,
	recordPhotos,
	type Scale,
	scales,
	timelineDays,
} from "./recall-model.ts";
import { Between, TimelineDay } from "./recall-rows.tsx";
import type { PersonalRecord } from "./records-api.ts";

/** A single gesture changes one level. Leave ordinary scrolling, including horizontal swipes, alone. */
export function usePinch(step: (inward: boolean) => void) {
	const root = useRef<HTMLDivElement>(null);
	const latest = useRef(step);
	useLayoutEffect(() => {
		latest.current = step;
	});
	useEffect(() => {
		const element = root.current;
		if (!element) return;
		let distance = 0;
		let lastWheel = 0;
		let ticks = 0;
		function change(e: TouchEvent) {
			const [a, b] = e.touches;
			if (!a || !b || e.touches.length !== 2) {
				distance = 0;
				return;
			}
			if (e.cancelable) e.preventDefault();
			const next = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
			if (distance > 0 && Math.abs(next - distance) > 38) {
				latest.current(next > distance);
				distance = -1;
			} else if (!distance) distance = next;
		}
		function wheel(e: WheelEvent) {
			if (!e.ctrlKey) return;
			e.preventDefault();
			if (e.timeStamp - lastWheel > 210) ticks = 0;
			lastWheel = e.timeStamp;
			ticks += e.deltaY;
			if (Math.abs(ticks) >= 28) {
				latest.current(ticks < 0);
				ticks = 0;
			}
		}
		element.addEventListener("touchstart", change, { passive: false });
		element.addEventListener("touchmove", change, { passive: false });
		element.addEventListener("touchend", change);
		element.addEventListener("wheel", wheel, { passive: false });
		return () => {
			element.removeEventListener("touchstart", change);
			element.removeEventListener("touchmove", change);
			element.removeEventListener("touchend", change);
			element.removeEventListener("wheel", wheel);
		};
	}, []);
	return root;
}

export function RecallTimeline({
	navigation,
	records,
	onOpen,
	searching,
	hasMore,
	pageCount,
	loading,
	failed,
	fetchNext,
}: {
	navigation: ReactNode;
	records: PersonalRecord[];
	onOpen: OpenRecord;
	searching: boolean;
	hasMore: boolean;
	pageCount: number;
	loading: boolean;
	failed: boolean;
	fetchNext: () => unknown;
}) {
	const { t, i18n } = useTranslation();
	const locale = i18n.language;
	const [scale, setScale] = useState<Scale>("day");
	const [current, setCurrent] = useState(0);
	const [scroll, setScroll] = useState<HTMLElement | null>(null);
	const controls = useRef<HTMLDivElement>(null);
	const anchor = useRef<string | null>(null);
	const parked = useRef<string | null>(null);
	const { days, otherDays } = useMemo(() => timelineDays(records, searching), [records, searching]);
	const groups = useMemo(() => {
		const now = new Date();
		const buckets = new Map<string, Moment[]>();
		for (const day of days) {
			const date = periodStart(day.date, scale);
			const group = buckets.get(date);
			if (group) group.push(...day.moments);
			else buckets.set(date, [...day.moments]);
		}
		const dates = [...buckets];
		return dates.map(([start, moments], i) => {
			const last = dates[i - 1]?.[0];
			const records = moments.map((m) => m.record);
			const lead =
				moments.find(
					({ record: r }) => r.kind === "recording" || r.saved || r.pinned || (r.kind === "note" && r.text),
				) ||
				moments.find(({ record: r }) => !photoCount(r)) ||
				moments[0];
			const day = scale === "day" ? days[i] : undefined;
			const covers =
				scale === "day"
					? []
					: [...new Map(moments.flatMap((m) => m.records.flatMap(recordPhotos)).map((a) => [a.id, a])).values()].slice(
							0,
							4,
						);
			const count = lead?.records.reduce((n, r) => n + photoCount(r), 0) ?? 0;
			const label = periodLabel(start, scale, locale);
			const name =
				scale === "day"
					? dayName(start, now, t, locale)
					: { name: label, sub: t("recall.entries", { count: records.length }) };
			return {
				...name,
				day,
				covers,
				date: start,
				records,
				label,
				lead: count ? t("recall.photoCount", { count }) : lead?.record.title || "",
				monthStart: last?.slice(0, 7) !== start.slice(0, 7),
				weekStart: !last || periodStart(last, "week") !== periodStart(start, "week"),
				weekSummary: "",
			};
		});
	}, [days, scale, t, locale]);
	// Fetch at most two extra pages for a wide view. Further paging is explicit.
	useEffect(() => {
		if ((scale !== "day" || !days.length) && hasMore && !failed && !loading && pageCount < 3) void fetchNext();
	}, [scale, days.length, hasMore, failed, loading, pageCount, fetchNext]);
	const oldest = records.at(-1);
	const active = groups[current] ?? groups[0];
	const zoom = (next: Scale | undefined, date?: string) => {
		if (!next || scale === next) return;
		const nextDay = date
			? dayOf(date)
			: parked.current && periodStart(parked.current, scale) === active?.date
				? parked.current
				: active?.records[0]
					? dayOf(active.records[0].at)
					: null;
		anchor.current = nextDay;
		parked.current = nextDay;
		setScale(next);
	};
	const root = usePinch((inward) => zoom(scales[scales.indexOf(scale) + (inward ? 1 : -1)]));
	const jump = (date: string) => {
		const el = root.current?.querySelector<HTMLElement>(`[data-period="${date}"]`);
		if (!el || !scroll || !controls.current) return;
		scroll.scrollTop += el.getBoundingClientRect().top - controls.current.getBoundingClientRect().bottom;
		if (date === groups.at(-1)?.date && hasMore && !failed && !loading) void fetchNext();
	};
	useLayoutEffect(() => {
		const el = root.current;
		const frame = el?.closest<HTMLElement>("[data-frame-scroll]");
		if (!el || !frame) return;
		setScroll(frame);
		const periods = el.querySelectorAll<HTMLElement>("[data-period]");
		function sync() {
			if (!controls.current?.offsetHeight) return;
			const boundary = controls.current.getBoundingClientRect().bottom + 4;
			let low = 0,
				high = groups.length - 1;
			while (low < high) {
				const mid = Math.ceil((low + high) / 2);
				if ((periods[mid]?.getBoundingClientRect().top ?? Infinity) <= boundary) low = mid;
				else high = mid - 1;
			}
			setCurrent(low);
		}
		if (anchor.current && controls.current) {
			const date = periodStart(anchor.current, scale);
			const match = Array.from(periods).find((p) => p.dataset.period === date);
			if (match) frame.scrollTop += match.getBoundingClientRect().top - controls.current.getBoundingClientRect().bottom;
			anchor.current = null;
		}
		sync();
		frame.addEventListener("scroll", sync, { passive: true });
		return () => frame.removeEventListener("scroll", sync);
	}, [root, scale, groups]);
	const nextScale = scales[scales.indexOf(scale) + 1];
	const periodTitle = (group: (typeof groups)[number]) => (
		<>
			{group.name}
			<small>
				{hasMore && group.date === groups.at(-1)?.date
					? t("recall.loadedCount", { count: group.records.length })
					: group.sub}
				<ChevronRight size={16} aria-hidden />
			</small>
		</>
	);
	const range = hasMore && oldest && scale !== "day" && (
		<small className="recall-scope" role="status">
			{t("recall.loaded", { date: periodLabel(dayOf(oldest.at), "day", locale) })}
		</small>
	);
	return (
		<div className="recall-timeline" ref={root}>
			<div className="recall-time-tools" ref={controls}>
				{navigation}
				{active && (
					<div className="recall-date-heading">
						{scale === "day" ? (
							<h2>
								{active.name}
								<small>{active.sub}</small>
							</h2>
						) : (
							<button
								type="button"
								className="recall-period-title"
								onClick={() => zoom(nextScale, active.records[0]?.at)}
							>
								{periodTitle(active)}
							</button>
						)}
						<div className="recall-scale">
							<select
								aria-label={t("recall.scale")}
								value={scale}
								onChange={(event) => zoom(scales.find((s) => s === event.currentTarget.value))}
							>
								{scales.map((s) => (
									<option key={s} value={s}>
										{t(`recall.${s}Long`)}
									</option>
								))}
							</select>
							<ChevronDown size={14} aria-hidden />
						</div>
					</div>
				)}
				{range}
			</div>
			{scroll && groups.length > 1 && (
				<div className="recall-rail">
					<MemoryRail
						days={groups}
						current={Math.min(current, groups.length - 1)}
						scroller={scroll}
						style={{ top: 20, bottom: "auto", height: "clamp(88px, calc(100dvh - 450px), 460px)", marginBlock: 0 }}
						onScroll={() => {}}
						onJump={jump}
					/>
				</div>
			)}
			<div className="recall-periods" data-scale={scale}>
				{groups.map((group, index) => {
					const { date, name, sub, records, lead, day, covers } = group;
					const first = records[0];
					if (!first) return null;

					return (
						<section key={date}>
							{scale === "day" ? (
								<>
									{index > 0 && (
										<div className="recall-date-heading">
											<h2>
												{name}
												<small>{sub}</small>
											</h2>
										</div>
									)}
									<div data-period={date}>{day && <TimelineDay day={day} onOpen={onOpen} />}</div>
								</>
							) : (
								<button
									data-period={date}
									className="recall-period"
									type="button"
									aria-label={index === 0 ? [name, lead].filter(Boolean).join(" ") : undefined}
									onClick={() => zoom(nextScale, first.at)}
								>
									{index > 0 && <b className="recall-period-title">{periodTitle(group)}</b>}
									{covers.length > 0 && (
										<span className="recall-collection">
											{covers.map((attachment) => (
												<MemoryThumb
													key={attachment.id}
													media={{ attachment, durationMs: null }}
													className="recall-cover"
													persistent={false}
												/>
											))}
										</span>
									)}
									<span className="recall-lead">{lead}</span>
								</button>
							)}
						</section>
					);
				})}
				{otherDays.length > 0 && (
					<Between records={otherDays.flatMap((d) => d.archive)} days={otherDays.length} onOpen={onOpen} archive />
				)}
			</div>
		</div>
	);
}

import { MountainArtwork, PhotoCoverArrow } from "@yonder/ui-components";
import { useMemo, useState } from "react";

export type Insight = {
	kind: "away" | "return" | "days" | "video" | "change" | "still";
	start: string;
	end: string;
	count: number;
	extra: number;
};

export type RecapProps = {
	insights: readonly Insight[];
	zh: boolean;
	hours?: readonly number[] | undefined;
	total?: number | undefined;
	span?: number | undefined;
};

type YMD = {
	year: number;
	month: number;
	day: number;
};

const WEEKDAYS_ZH: readonly string[] = ["一", "二", "三", "四", "五", "六", "日"];
const WEEKDAYS_EN: readonly string[] = ["M", "T", "W", "T", "F", "S", "S"];

function parseYMD(value: string): YMD | null {
	const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(value.length === 7 ? `${value}-01` : value.trim());
	if (!m) return null;
	const y = Number(m[1]);
	const mo = Number(m[2]);
	const d = Number(m[3]);
	if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
	if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
	return { year: y, month: mo, day: d };
}

function toUTC(ymd: YMD): Date {
	return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day));
}

function fromUTC(date: Date): YMD {
	return {
		year: date.getUTCFullYear(),
		month: date.getUTCMonth() + 1,
		day: date.getUTCDate(),
	};
}

function ymdKey(ymd: YMD): number {
	return ymd.year * 10000 + ymd.month * 100 + ymd.day;
}

function diffDaysInclusive(start: string, end: string): number | null {
	const a = parseYMD(start);
	const b = parseYMD(end);
	if (!a || !b) return null;
	const ms = toUTC(b).getTime() - toUTC(a).getTime();
	if (!Number.isFinite(ms)) return null;
	return Math.max(1, Math.round(ms / 86400000) + 1);
}

function pad2(n: number): string {
	return n < 10 ? `0${n}` : String(n);
}

function formatDateRange(start: string, end: string): string {
	const a = parseYMD(start);
	const b = parseYMD(end);
	if (!a && !b) return "";
	if (a && !b) return `${a.year}.${pad2(a.month)}.${pad2(a.day)}`;
	if (!a && b) return `${b.year}.${pad2(b.month)}.${pad2(b.day)}`;
	if (!a || !b) return "";
	const left = `${a.year}.${pad2(a.month)}.${pad2(a.day)}`;
	if (a.year === b.year && a.month === b.month && a.day === b.day) return left;
	if (a.year === b.year) {
		return `${left} – ${pad2(b.month)}.${pad2(b.day)}`;
	}
	return `${left} – ${b.year}.${pad2(b.month)}.${pad2(b.day)}`;
}

function formatMonthLabel(start: string, end: string): string {
	const a = parseYMD(start);
	const b = parseYMD(end);
	if (!a) return "";
	const left = `${a.year}.${pad2(a.month)}`;
	if (!b || (a.year === b.year && a.month === b.month)) return left;
	if (a.year === b.year) return `${left} – ${pad2(b.month)}`;
	return `${left} – ${b.year}.${pad2(b.month)}`;
}

function fmtNumber(n: number): string {
	return Math.round(n).toLocaleString("en-US");
}

function computeSpan(insights: readonly Insight[], explicit?: number): number {
	if (typeof explicit === "number" && Number.isFinite(explicit) && explicit > 0) {
		return Math.round(explicit);
	}
	let minY = Infinity;
	let maxY = -Infinity;
	for (let i = 0; i < insights.length; i += 1) {
		const item = insights[i];
		if (!item) continue;
		const s = parseYMD(item.start);
		const e = parseYMD(item.end);
		if (s) {
			if (s.year < minY) minY = s.year;
			if (s.year > maxY) maxY = s.year;
		}
		if (e) {
			if (e.year < minY) minY = e.year;
			if (e.year > maxY) maxY = e.year;
		}
	}
	if (minY <= maxY && Number.isFinite(minY) && Number.isFinite(maxY)) {
		return Math.max(1, maxY - minY + 1);
	}
	return 1;
}

type CalendarCell = {
	ymd: YMD;
	key: number;
	inMonth: boolean;
	inRange: boolean;
	isStart: boolean;
	isEnd: boolean;
	isRowStart: boolean;
	isRowEnd: boolean;
};

function buildCalendarWeeks(startStr: string, endStr: string): CalendarCell[][] {
	const s = parseYMD(startStr);
	const e = parseYMD(endStr);
	if (!s) return [];
	const startDate = toUTC(s);
	const rawEnd = e ?? s;
	const endDate = toUTC(rawEnd).getTime() >= startDate.getTime() ? toUTC(rawEnd) : startDate;
	const startYmd = fromUTC(startDate);
	const endYmd = fromUTC(endDate);
	const startKey = ymdKey(startYmd);
	const endKey = ymdKey(endYmd);

	const sameMonth = startYmd.year === endYmd.year && startYmd.month === endYmd.month;
	const firstVisible = sameMonth ? new Date(Date.UTC(startYmd.year, startYmd.month - 1, 1)) : startDate;
	const lastVisible = sameMonth ? new Date(Date.UTC(startYmd.year, startYmd.month, 0)) : endDate;

	const startDow = (firstVisible.getUTCDay() + 6) % 7;
	const gridStart = new Date(firstVisible.getTime() - startDow * 86400000);

	const endDow = (lastVisible.getUTCDay() + 6) % 7;
	const gridEnd = new Date(lastVisible.getTime() + (6 - endDow) * 86400000);

	const weeks: CalendarCell[][] = [];
	let cursor = gridStart.getTime();
	const limit = gridEnd.getTime();
	while (cursor <= limit && weeks.length < 7) {
		const row: CalendarCell[] = [];
		for (let col = 0; col < 7; col += 1) {
			const d = new Date(cursor);
			const ymd = fromUTC(d);
			const key = ymdKey(ymd);
			const inRange = key >= startKey && key <= endKey;
			const inMonth = sameMonth
				? ymd.year === startYmd.year && ymd.month === startYmd.month
				: inRange || ymd.month === startYmd.month || ymd.month === endYmd.month;
			row.push({
				ymd,
				key,
				inMonth,
				inRange,
				isStart: key === startKey,
				isEnd: key === endKey,
				isRowStart: col === 0,
				isRowEnd: col === 6,
			});
			cursor += 86400000;
		}
		weeks.push(row);
	}
	return weeks;
}

function DaysCalendar({ start, end, zh }: { start: string; end: string; zh: boolean }) {
	const weeks = useMemo(() => buildCalendarWeeks(start, end), [start, end]);
	const labels = zh ? WEEKDAYS_ZH : WEEKDAYS_EN;
	if (weeks.length === 0) return null;
	return (
		<div className="ar-cal" role="img" aria-label={formatDateRange(start, end)}>
			<div className="ar-cal-head">
				{labels.map((label, idx) => (
					<span key={WEEKDAYS_ZH[idx]} className="ar-cal-dow">
						{label}
					</span>
				))}
			</div>
			{weeks.map((week) => (
				<div key={week[0]?.key} className="ar-cal-row">
					{week.map((cell) => {
						const isEndpoint = cell.isStart || cell.isEnd;
						const cellCls = [
							"ar-cal-cell",
							cell.inRange ? "ar-cal-cell--in" : "",
							cell.isStart ? "ar-cal-cell--start" : "",
							cell.isEnd ? "ar-cal-cell--end" : "",
							cell.inRange && cell.isRowStart ? "ar-cal-cell--row-l" : "",
							cell.inRange && cell.isRowEnd ? "ar-cal-cell--row-r" : "",
						]
							.filter(Boolean)
							.join(" ");
						const numCls = [
							"ar-cal-num",
							isEndpoint ? "ar-cal-num--edge" : "",
							cell.inRange && !isEndpoint ? "ar-cal-num--in" : "",
							!cell.inMonth && !cell.inRange ? "ar-cal-num--out" : "",
						]
							.filter(Boolean)
							.join(" ");
						return (
							<span key={cell.key} className={cellCls}>
								<span className={numCls}>{cell.ymd.day}</span>
							</span>
						);
					})}
				</div>
			))}
		</div>
	);
}

export function RecapFront({ insights, zh, total, span }: RecapProps) {
	const spanYears = computeSpan(insights, span);
	const away = insights.find((item) => item.kind === "away");
	const days = insights.find((item) => item.kind === "days");
	const photoSlots: Insight[] = [];
	if (away) photoSlots.push(away);
	if (days) photoSlots.push(days);
	const firstPhoto = photoSlots[0];
	const secondPhoto = photoSlots[1];
	const title = zh ? `相册里的 ${spanYears} 年` : `${spanYears} Years in Photos`;
	const hasTotal = typeof total === "number" && Number.isFinite(total) && total > 0;
	const sub = hasTotal ? (zh ? `${fmtNumber(total)} 项` : `${fmtNumber(total)} items`) : "";

	return (
		<span className="ar-cover">
			<MountainArtwork className="ar-cover-art" />
			<span className="ar-cover-panes">
				<span className="ar-cover-pane ar-cover-pane--left">
					{firstPhoto ? (
						<img
							className="ar-photo ar-cover-img"
							data-atlas-photo={firstPhoto.kind}
							data-from={firstPhoto.start}
							data-to={firstPhoto.end}
							alt=""
						/>
					) : null}
				</span>
				<span className="ar-cover-pane ar-cover-pane--right">
					{secondPhoto ? (
						<img
							className="ar-photo ar-cover-img ar-cover-img--right"
							data-atlas-photo={secondPhoto.kind}
							data-from={secondPhoto.start}
							data-to={secondPhoto.end}
							alt=""
						/>
					) : null}
				</span>
			</span>
			<span className="ar-cover-scrim" aria-hidden="true" />
			<span className="ar-cover-meta">
				<span className="ar-cover-copy">
					<span className="ar-cover-title">{title}</span>
					{sub ? <span className="ar-cover-sub">{sub}</span> : null}
				</span>
				<PhotoCoverArrow />
			</span>
		</span>
	);
}

import { useEffect, useRef } from "react";

export function RecapChapters({ insights, zh, hours, total, span }: RecapProps) {
	const rootRef = useRef<HTMLElement | null>(null);
	const progressRef = useRef<HTMLDivElement | null>(null);
	const [chosenHour, setSelectedHour] = useState<number | null>(null);

	const spanYears = computeSpan(insights, span);
	const away = insights.find((item) => item.kind === "away");
	const days = insights.find((item) => item.kind === "days");
	const ret = insights.find((item) => item.kind === "return");
	const video = insights.find((item) => item.kind === "video");
	const still = insights.find((item) => item.kind === "still");

	const hasTotal = typeof total === "number" && Number.isFinite(total) && total > 0;
	const headerTitle = zh ? `相册里的 ${spanYears} 年` : `${spanYears} Years in Photos`;
	const headerMeta = hasTotal ? (zh ? `${fmtNumber(total)} 项` : `${fmtNumber(total)} items`) : "";

	const daysStreak = days ? (diffDaysInclusive(days.start, days.end) ?? Math.max(1, Math.round(days.count))) : 0;

	const hourValues = useMemo(() => {
		if (!hours || hours.length === 0) return null;
		const arr: number[] = [];
		for (let h = 0; h < 24; h += 1) {
			const v = hours[h];
			arr.push(typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
		}
		return arr;
	}, [hours]);

	const maxHour = useMemo(() => {
		if (!hourValues) return 0;
		let m = 0;
		for (let h = 0; h < hourValues.length; h += 1) {
			const v = hourValues[h] ?? 0;
			if (v > m) m = v;
		}
		return m;
	}, [hourValues]);

	const selectedHour = chosenHour ?? (hourValues && maxHour > 0 ? hourValues.indexOf(maxHour) : null);
	const selectedValue = selectedHour !== null && hourValues ? (hourValues[selectedHour] ?? 0) : 0;

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const findScroller = (el: HTMLElement): HTMLElement | null => {
			for (
				let cur = el.parentElement;
				cur && cur !== document.body && cur !== document.documentElement;
				cur = cur.parentElement
			) {
				const { overflowY } = getComputedStyle(cur);
				if (overflowY === "auto" || overflowY === "scroll") return cur;
			}
			return null;
		};
		const scrollEl = findScroller(root);
		const scrollTarget: HTMLElement | Window = scrollEl ?? window;
		let raf = 0;
		const update = () => {
			raf = 0;
			const bar = progressRef.current;
			if (!bar) return;
			const max = scrollEl
				? scrollEl.scrollHeight - scrollEl.clientHeight
				: document.documentElement.scrollHeight - window.innerHeight;
			const top = scrollEl ? scrollEl.scrollTop : window.scrollY;
			const progress = max <= 0 ? 1 : Math.min(1, Math.max(0, top / max));
			bar.style.setProperty("--ar-progress", progress.toFixed(4));
		};
		const schedule = () => {
			if (!raf) raf = requestAnimationFrame(update);
		};
		const targets = root.querySelectorAll<HTMLElement>("[data-ar-reveal]");
		const io =
			targets.length > 0 && typeof IntersectionObserver !== "undefined"
				? new IntersectionObserver(
						(entries, obs) => {
							for (const entry of entries) {
								if (!entry.isIntersecting || !(entry.target instanceof HTMLElement)) continue;
								entry.target.dataset.arReveal = "in";
								obs.unobserve(entry.target);
							}
						},
						{ root: scrollEl, threshold: 0.06, rootMargin: "0px 0px -4% 0px" },
					)
				: null;
		targets.forEach((el) => {
			if (el.dataset.arReveal !== "in") io?.observe(el);
		});
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
		ro?.observe(root);
		if (scrollEl) ro?.observe(scrollEl);
		scrollTarget.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("resize", schedule, { passive: true });
		scrollTarget.addEventListener("toggle", schedule, true);
		update();
		return () => {
			if (raf) cancelAnimationFrame(raf);
			io?.disconnect();
			ro?.disconnect();
			scrollTarget.removeEventListener("scroll", schedule);
			window.removeEventListener("resize", schedule);
			scrollTarget.removeEventListener("toggle", schedule, true);
		};
	}, []);

	return (
		<section className="ar-chapters" ref={rootRef}>
			<div className="ar-progress" ref={progressRef} aria-hidden="true">
				<div className="ar-progress-fill" />
			</div>

			<header className="ar-head">
				<span className="ar-accent-bar" aria-hidden="true" />
				<h2 className="ar-head-title">{headerTitle}</h2>
				{headerMeta ? <span className="ar-head-meta">{headerMeta}</span> : null}
			</header>

			{away ? (
				<div className="ar-away" data-ar-reveal="">
					<MountainArtwork className="ar-away-art" />
					<img
						className="ar-photo ar-away-img"
						data-atlas-photo={away.kind}
						data-from={away.start}
						data-to={away.end}
						alt=""
					/>
					<div className="ar-away-scrim" aria-hidden="true" />
					<div className="ar-away-content">
						<div className="ar-away-left">
							<div className="ar-away-label">{zh ? "远行线索" : "Away"}</div>
							<div className="ar-away-date">{formatDateRange(away.start, away.end)}</div>
							{away.extra > 0 ? (
								<div className="ar-away-extra">
									{zh ? `${fmtNumber(away.extra)} 项带定位` : `${fmtNumber(away.extra)} geotagged`}
								</div>
							) : null}
						</div>
						<div className="ar-away-right">
							<span className="ar-away-num">{fmtNumber(away.count)}</span>
							<span className="ar-away-unit">{zh ? "天" : "d"}</span>
						</div>
					</div>
				</div>
			) : null}

			{ret ? (
				<div className="ar-return" data-ar-reveal="">
					<div className="ar-return-left">
						<div className="ar-return-title">{zh ? "重访同一片区" : "Same Area Revisited"}</div>
						<div className="ar-return-date">{formatMonthLabel(ret.start, ret.end)}</div>
					</div>
					<div className="ar-return-stats">
						<div className="ar-return-stat">
							<span className="ar-return-num">{fmtNumber(ret.extra)}</span>
							<span className="ar-return-unit">{zh ? "个月" : "mo"}</span>
						</div>
						<span className="ar-return-sep" aria-hidden="true" />
						<div className="ar-return-stat">
							<span className="ar-return-num">{fmtNumber(ret.count)}</span>
							<span className="ar-return-unit">{zh ? "天" : "d"}</span>
						</div>
					</div>
				</div>
			) : null}

			{days ? (
				<div className="ar-days" data-ar-reveal="">
					<img
						className="ar-photo ar-days-img"
						data-atlas-photo={days.kind}
						data-from={days.start}
						data-to={days.end}
						alt=""
					/>
					<div className="ar-days-grid">
						<div className="ar-days-left">
							<div className="ar-days-month">{formatMonthLabel(days.start, days.end)}</div>
							<div className="ar-days-title">{zh ? `连续 ${daysStreak} 天` : `${daysStreak}-Day Streak`}</div>
							<div className="ar-days-meta">
								{days.extra > 0
									? zh
										? `${fmtNumber(days.count)} 项 · ${fmtNumber(days.extra)} 段视频`
										: `${fmtNumber(days.count)} items · ${fmtNumber(days.extra)} videos`
									: zh
										? `${fmtNumber(days.count)} 项`
										: `${fmtNumber(days.count)} items`}
							</div>
						</div>
						<div className="ar-days-right">
							<DaysCalendar start={days.start} end={days.end} zh={zh} />
						</div>
					</div>
				</div>
			) : null}

			{video || still ? (
				<div className="ar-briefs" data-ar-reveal="">
					{video ? (
						<div className="ar-brief">
							<span className="ar-brief-label">{formatMonthLabel(video.start, video.end)}</span>
							<span className="ar-brief-val">
								{zh ? `${fmtNumber(video.count)} 段视频` : `${fmtNumber(video.count)} videos`}
							</span>
						</div>
					) : null}
					{still ? (
						<div className="ar-brief">
							<span className="ar-brief-label">{formatMonthLabel(still.start, still.end)}</span>
							<span className="ar-brief-val">
								{zh ? `${fmtNumber(still.count)} 张非截图照片` : `${fmtNumber(still.count)} non-screenshot photos`}
							</span>
						</div>
					) : null}
				</div>
			) : null}

			{hourValues && maxHour > 0 ? (
				<div className="ar-hours" data-ar-reveal="">
					<div className="ar-hours-head">
						<span className="ar-hours-title">{zh ? "一天里的记录" : "Hours of the Day"}</span>
						{selectedHour !== null ? (
							<span className="atlas-hours-val ar-hours-val">
								{pad2(selectedHour)}:00 · {fmtNumber(selectedValue)}
								{zh ? " 项" : ""}
							</span>
						) : null}
					</div>
					<div className="ar-hours-chart">
						{hourValues.map((value, hour) => {
							const ratio = maxHour > 0 ? value / maxHour : 0;
							const heightPct = ratio * 100;
							const isActive = selectedHour === hour;
							return (
								<button
									key={pad2(hour)}
									type="button"
									className={isActive ? "atlas-bar ar-bar ar-bar--active" : "atlas-bar ar-bar"}
									aria-pressed={isActive}
									aria-label={
										zh ? `${pad2(hour)} 时 ${fmtNumber(value)} 项` : `${pad2(hour)}:00 ${fmtNumber(value)} items`
									}
									onClick={() => setSelectedHour(hour)}
								>
									<span className="ar-bar-fill" style={{ height: `${heightPct}%` }} />
								</button>
							);
						})}
					</div>
					<div className="ar-hours-axis" aria-hidden="true">
						<span>00</span>
						<span>06</span>
						<span>12</span>
						<span>18</span>
						<span>23</span>
					</div>
				</div>
			) : null}
		</section>
	);
}

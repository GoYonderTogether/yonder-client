import { cn } from "@yonder/ui-components";
import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parseDay } from "./memory-format.ts";

export interface RailDay {
	date: string;
	name: string;
	sub: string;
	lead: string;
	monthStart: boolean;
	weekStart: boolean;
	weekSummary: string;
}

/** Keep actual weeks and month changes ahead of ordinary dates when the rail gets crowded. */
function sampled(days: RailDay[], step: number, current: number, preview: number | null) {
	if (step === 1) return;
	const marks = new Set<number>();
	const taken = new Uint8Array(days.length);
	const add = (i: number) => {
		marks.add(i);
		taken.fill(1, Math.max(0, i - step + 1), i + step);
	};
	add(current);
	if (preview !== null) add(preview);
	for (const match of [
		(d: RailDay) => d.weekSummary,
		(d: RailDay) => d.monthStart,
		(d: RailDay) => d.weekStart,
		() => true,
	]) {
		days.forEach((day, i) => {
			if (!taken[i] && match(day)) add(i);
		});
	}
	return marks;
}

/** Reading stays put during a drag. Only releasing the same pointer commits its preview. */
export function MemoryRail({
	days,
	current,
	style,
	onJump,
	onScroll,
	scroller,
}: {
	days: RailDay[];
	current: number;
	style: CSSProperties;
	onJump: (date: string, week: boolean) => void;
	onScroll: () => void;
	scroller: HTMLElement;
}) {
	const { t, i18n } = useTranslation();
	const [preview, setPreview] = useState<number | null>(null);
	const rail = useRef<HTMLDivElement>(null);
	const press = useRef<{ y: number; index: number } | null>(null);
	const [height, setHeight] = useState(0);
	const visible = days.length > 1 && !!days[current];
	useLayoutEffect(() => {
		const element = rail.current;
		if (!visible || !element) return;
		const observer = new ResizeObserver(() => setHeight(element.clientHeight));
		observer.observe(element);
		return () => observer.disconnect();
	}, [visible]);
	const active = days[current];
	if (!active || days.length < 2) return null;
	// Sample the marks, never the selectable dates. Dense histories still have space between ticks.
	const step = Math.max(1, Math.ceil((days.length * 7) / (height || 600)));
	const marks = sampled(days, step, current, preview);
	const clamp = (n: number) => Math.max(0, Math.min(n, days.length - 1));
	const target = (e: PointerEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		const position = (days.length * (e.clientY - rect.top)) / rect.height;
		const index = clamp(Math.floor(position));
		// A tap can land either side of a thin mark. A drag still visits every recorded day.
		if (!marks || marks.has(index) || (e.type !== "pointerdown" && e.currentTarget.hasPointerCapture(e.pointerId)))
			return index;
		for (const mark of marks) if (Math.abs(mark + 0.5 - position) < step / 2) return mark;
		return index;
	};
	const jump = (n: number, week = false) => {
		const day = days[clamp(n)];
		if (day) onJump(day.date, week && !!day.weekSummary);
		setPreview(null);
	};
	const label = (day: RailDay) => [day.name, day.sub, day.weekSummary].filter(Boolean).join(" ");
	const cancel = () => {
		press.current = null;
		setPreview(null);
	};
	return (
		<div
			className="memory-rail"
			ref={rail}
			style={{ ...style, maxHeight: Math.max(60, days.length * 23) }}
			role="slider"
			tabIndex={0}
			aria-label={t("memory.jumpDay")}
			aria-orientation="vertical"
			aria-valuemin={1}
			aria-valuemax={days.length}
			aria-valuenow={current + 1}
			aria-valuetext={label(active)}
			aria-keyshortcuts={active.weekSummary ? "Enter Space" : undefined}
			onBlur={cancel}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					cancel();
					return;
				}
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					jump(current, true);
					return;
				}
				const n = {
					Home: 0,
					End: days.length - 1,
					ArrowUp: current - 1,
					ArrowDown: current + 1,
					PageUp: current - 7,
					PageDown: current + 7,
				}[e.key];
				if (n !== undefined) {
					e.preventDefault();
					jump(n);
					setPreview(clamp(n));
				}
			}}
			onWheel={(e) => {
				onScroll();
				scroller.scrollTop += e.deltaY;
			}}
			onPointerDown={(e) => {
				if (!e.isPrimary || e.button !== 0) return;
				press.current = { index: target(e), y: e.clientY };
				e.currentTarget.setPointerCapture(e.pointerId);
				setPreview(press.current.index);
			}}
			onPointerMove={(e) => {
				if (!e.isPrimary || (e.pointerType !== "mouse" && !e.currentTarget.hasPointerCapture(e.pointerId))) return;
				if (press.current && Math.abs(e.clientY - press.current.y) > 4) press.current = null;
				setPreview(press.current?.index ?? target(e));
			}}
			onPointerUp={(e) => {
				if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
				if (press.current) jump(press.current.index, true);
				else if (preview !== null) jump(target(e));
			}}
			onPointerCancel={cancel}
			onLostPointerCapture={cancel}
			onPointerLeave={(e) => {
				if (!e.currentTarget.hasPointerCapture(e.pointerId)) setPreview(null);
			}}
		>
			{days.map((day, i) => {
				const distance = Math.abs(i - current);
				if (marks && !marks.has(i)) return null;
				return (
					<div
						key={day.date}
						aria-hidden
						data-date={day.date}
						data-week-summary={day.weekSummary || undefined}
						className={cn(
							"memory-tick",
							(day.weekSummary || day.weekStart) && "memory-week",
							day.monthStart && "memory-month",
							i === current && "memory-current",
							preview === i && "memory-focus",
						)}
						style={{ top: `${(100 * (i + 0.5)) / days.length}%`, height: `${100 / days.length}%` }}
					>
						{preview === i ? (
							<div className="memory-hint">
								<b>
									{day.name} {day.sub}
								</b>
								{day.weekSummary || day.lead ? <span>{day.weekSummary || day.lead}</span> : null}
							</div>
						) : null}
						{i === current ? (
							<strong>{Number(day.date.slice(8))}</strong>
						) : day.monthStart && distance > step * 2 ? (
							<small>{parseDay(day.date).toLocaleDateString(i18n.language, { month: "short" })}</small>
						) : null}
					</div>
				);
			})}
		</div>
	);
}

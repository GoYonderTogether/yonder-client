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
	onJump: (date: string) => void;
	onScroll: () => void;
	scroller: HTMLElement;
}) {
	const { t, i18n } = useTranslation();
	const [preview, setPreview] = useState<number | null>(null);
	const rail = useRef<HTMLDivElement>(null);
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
	const clamp = (n: number) => Math.max(0, Math.min(n, days.length - 1));
	const target = (e: PointerEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		return clamp(Math.floor((days.length * (e.clientY - rect.top)) / rect.height));
	};
	const jump = (n: number) => {
		const day = days[clamp(n)];
		if (day) onJump(day.date);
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
			aria-valuenow={days.length - current}
			aria-valuetext={`${active.name} ${active.sub}`}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					setPreview(null);
					return;
				}
				const n = {
					Home: days.length - 1,
					End: 0,
					ArrowUp: current - 1,
					ArrowDown: current + 1,
					PageUp: current - 7,
					PageDown: current + 7,
				}[e.key];
				if (n !== undefined) {
					e.preventDefault();
					jump(n);
				}
			}}
			onWheel={(e) => {
				onScroll();
				scroller.scrollTop += e.deltaY;
			}}
			onPointerDown={(e) => {
				if (!e.isPrimary || e.button !== 0) return;
				e.currentTarget.setPointerCapture(e.pointerId);
				setPreview(target(e));
			}}
			onPointerMove={(e) => {
				if (e.isPrimary && (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture(e.pointerId)))
					setPreview(target(e));
			}}
			onPointerUp={(e) => {
				if (e.currentTarget.hasPointerCapture(e.pointerId) && preview !== null) jump(target(e));
			}}
			onPointerCancel={() => setPreview(null)}
			onLostPointerCapture={() => setPreview(null)}
			onPointerLeave={(e) => {
				if (!e.currentTarget.hasPointerCapture(e.pointerId)) setPreview(null);
			}}
		>
			{days.map((day, i) => {
				const distance = Math.abs(i - current);
				if (i !== current && i !== preview && (i % step || distance < step)) return null;
				return (
					<div
						key={day.date}
						aria-hidden
						className={cn(
							"memory-tick",
							day.monthStart && "memory-month",
							i === current && "memory-current",
							preview === i && "memory-focus",
						)}
						style={{ top: `${(100 * (i + 0.5)) / days.length}%` }}
					>
						{preview === i ? (
							<div className="memory-hint">
								<b>
									{day.name} {day.sub}
								</b>
								{day.lead ? <span>{day.lead}</span> : null}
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

import { cn } from "@yonder/ui-components";
import { ArrowDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { dayName, memoryFormat } from "./memory-format.ts";

/** Height of the pinned bar; the rail and the title hand-off both measure from it. */
export const PIN_HEIGHT = 52;

/** Show the date at the bottom of the pinned bar, without covering the next date during handoff. */
export function MemoryPinBar({
	timeline,
	scroller,
	today,
	now,
	onToday,
}: {
	timeline: HTMLElement;
	scroller: HTMLElement;
	today: string;
	now: Date;
	onToday: () => void;
}) {
	const { t, i18n } = useTranslation();
	const bar = useRef<HTMLDivElement>(null);

	const [date, setDate] = useState("");

	// biome-ignore lint/correctness/useExhaustiveDependencies: A new day can replace a section without resizing the timeline.
	useEffect(() => {
		const update = () => {
			const top = bar.current?.getBoundingClientRect().top ?? 0;
			const line = top + PIN_HEIGHT;
			const sections = [...timeline.querySelectorAll<HTMLElement>("[data-day]")];
			const current = sections.findLast(
				(section) => (section.querySelector(".tl-day-head")?.getBoundingClientRect().top ?? Infinity) < line,
			);
			const header = current?.querySelector(".tl-day-head");
			setDate(
				current && header && header.getBoundingClientRect().top < top && current.getBoundingClientRect().bottom > line
					? (current?.dataset.day ?? "")
					: "",
			);
		};
		update();
		scroller.addEventListener("scroll", update, { passive: true });
		const observer = new ResizeObserver(update);
		observer.observe(timeline);
		return () => {
			scroller.removeEventListener("scroll", update);
			observer.disconnect();
		};
	}, [timeline, scroller, today]);
	const day = date ? dayName(date, now, t, i18n.language) : null;
	const isToday = date === today;
	return (
		<div ref={bar} className={cn("memory-pin", day && "memory-pin-shown")} aria-hidden={!day}>
			<div className={cn("memory-pin-inner", isToday && "memory-pin-today")}>
				{day ? (
					<>
						<span className="memory-pin-name">
							<strong>{day.name}</strong>
							<span>{day.sub}</span>
						</span>
						{isToday ? (
							<span className="memory-pin-side">
								{t("memory.now", { time: memoryFormat.time(now, i18n.language) })}
							</span>
						) : (
							<button
								type="button"
								className="memory-pin-side memory-pin-down"
								aria-label={t("memory.backToToday")}
								onClick={onToday}
							>
								<ArrowDown size={16} aria-hidden />
							</button>
						)}
					</>
				) : null}
			</div>
		</div>
	);
}

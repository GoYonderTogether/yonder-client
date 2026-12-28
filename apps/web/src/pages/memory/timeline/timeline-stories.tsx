import { Button, EmptyState } from "@yonder/ui-components";
import { Compass } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { parseDay } from "../memory-format.ts";
import { storyVisual } from "./story-icon.tsx";
import { storyNames } from "./timeline-metadata.ts";
import type { TimelineDay, TimelineEvent } from "./timeline-types.ts";
import "./timeline-stories.css";

export interface Point {
	id: string;
	date: string;
	title: string;
	weight: number;
	column: number;
}

export interface Story {
	name: string;
	days: TimelineDay[];
	points: Point[];
	highlights: Set<TimelineEvent>;
}

function memberships(event: TimelineEvent) {
	const names = new Map<string, number>();
	for (const entry of [event.entry, ...event.steps.map((step) => step.entry)]) {
		if (!entry) continue;
		for (const name of storyNames(entry)) names.set(name, Math.max(entry.weight, names.get(name) ?? 0));
	}
	return names;
}

export function StoryLinks({
	event,
	current,
	select,
}: {
	event: TimelineEvent;
	current: string | null;
	select: (name: string, all: boolean, id?: string) => void;
}) {
	const names = memberships(event);
	if (names.size === 1 && ![...names.values()].includes(3)) return null;
	names.delete(current ?? "");
	if (!names.size) return null;
	return (
		<>
			{[...names].map(([name, weight]) => (
				<button
					key={name}
					className="memory-story-link"
					type="button"
					onClick={() => select(name, weight !== 3, event.span?.id ?? event.entry?.id)}
				>
					<span aria-hidden>#</span>
					{name}
				</button>
			))}
		</>
	);
}

// A multi-hour stay is one experience, even when several of its steps share a story.
export function timelineStories(days: TimelineDay[]) {
	const stories = new Map<string, Story>();
	let next = 0;
	for (const day of days) {
		for (const event of day.events) {
			const names = memberships(event);
			const id = event.span?.id ?? event.entry?.id;
			if (!names.size || !id) continue;
			// Alignment across tracks means one shared experience, even on a busy day.
			const column = next++;
			for (const [name, weight] of names) {
				const story: Story = stories.get(name) ?? {
					name,
					days: [],
					points: [],
					highlights: new Set(),
				};
				let group = story.days.at(-1);
				if (group?.date !== day.date) {
					// Full-day digests and unrelated events stay in the chronological view.
					group = { date: day.date, area: day.area, weather: day.weather, events: [] };
					story.days.push(group);
				}
				group.events.push(event);
				story.points.push({ id, date: day.date, title: event.headline, weight, column });
				if (weight === 3) story.highlights.add(event);
				// Reinsertion orders stories by their most recent event.
				stories.delete(name);
				stories.set(name, story);
			}
		}
	}
	return [...stories.values()].reverse();
}

export function highlightDays({ days, highlights }: Story) {
	return days.flatMap((day) => {
		const events = day.events.filter((event) => highlights.has(event));
		return events.length ? [{ ...day, events }] : [];
	});
}

export type SelectStory = (name: string, all?: boolean, id?: string) => void;

interface View {
	width: number;
	start: number;
	step: number;
}

const center = (view: View, column: number) => view.start + (column + 0.5) * view.step;

// Let the tracks with fewer choices keep their best visible turn. Shared events
// keep their aligned nodes, but never repeat a sentence across the chart.
function captions(stories: Story[], view: View) {
	const width = Math.min(228, view.width - 12);
	const labels = new Map<Point, { title: string; shift: number; width: number }>();
	const used = new Set<string>();
	const rows = stories.map(({ points }) =>
		points
			.filter(({ column }) => {
				const x = center(view, column);
				return x >= 8 && x <= view.width - 8;
			})
			.sort((a, b) => b.weight - a.weight || b.column - a.column),
	);
	for (const row of rows.sort((a, b) => a.length - b.length)) {
		const occupied: number[] = [];
		for (const point of row) {
			if (occupied.length && point.weight !== 3) break;
			const title = point.title;
			if (used.has(title)) continue;
			const x = center(view, point.column);
			const mid = Math.min(view.width - width / 2 - 6, Math.max(width / 2 + 6, x));
			if (occupied.some((prior) => Math.abs(mid - prior) < width + 12)) continue;
			labels.set(point, { title, width, shift: mid - x });
			occupied.push(mid);
			used.add(title);
		}
	}
	return labels;
}

export function storyAxis(stories: Story[]) {
	const dates = new Map<string, number>();
	for (const { points } of stories) {
		for (const { date, column } of points) dates.set(date, Math.max(dates.get(date) ?? 0, column));
	}
	const ticks = [...dates].sort((a, b) => b[1] - a[1]);
	const columns = (ticks[0]?.[1] ?? -1) + 1;
	let next = Infinity;
	const labels = new Set<number>();
	for (const [, column] of ticks) {
		if (next - column < 2) continue;
		labels.add(column);
		next = column;
	}
	return { ticks: ticks.reverse(), labels, columns };
}

export type StoryProps = {
	stories: Story[];
	select: SelectStory;
	rotatingFocus: ReturnType<typeof useStoryRotation>;
	loadOlder?: (() => void) | undefined;
	loadingOlder?: boolean | undefined;
};

export function StoriesEmpty({ loadOlder, loadingOlder }: Pick<StoryProps, "loadOlder" | "loadingOlder">) {
	const { t } = useTranslation();
	return (
		<EmptyState
			className="memory-stories-empty"
			icon={<Compass aria-hidden />}
			title={t("memory.timelineStoriesEmpty")}
			body={t("memory.timelineStoriesEmptyBody")}
			action={
				loadOlder ? (
					<Button size="sm" variant="secondary" onClick={loadOlder} disabled={loadingOlder}>
						{t("memory.timelineOlder")}
					</Button>
				) : undefined
			}
		/>
	);
}
// The two axes have different DOM trees. Only hand off a focused preview
// during the same commit, after both scrollports have positioned themselves.
export function useStoryRotation(timeline: HTMLElement | null) {
	const focus = useRef<HTMLButtonElement>(null);
	useLayoutEffect(() => {
		const prior = focus.current;
		focus.current = null;
		if (!prior || !timeline || document.activeElement !== document.body) return;
		const name = prior.closest<HTMLElement>("[data-story]")?.dataset.story;
		const id = prior.dataset.eventId;
		if (!name || !id) return;
		const node = timeline.querySelector<HTMLButtonElement>(
			`[data-story="${CSS.escape(name)}"] .memory-story-node[data-event-id="${CSS.escape(id)}"]`,
		);
		if (!node || node.dataset.date !== prior.dataset.date) return;
		const visible = () => {
			const { left, top, width, height } = node.getBoundingClientRect();
			const hit = document.elementFromPoint?.(left + width / 2, top + height / 2);
			return hit === undefined || node.contains(hit);
		};
		if (!visible()) {
			// The shorter landscape viewport can leave later tracks behind the composer.
			node.scrollIntoView?.({ block: "center", inline: "center", behavior: "instant" });
			if (!visible()) return;
			const frame = requestAnimationFrame(() => {
				if (node.isConnected && document.activeElement === document.body && visible()) {
					node.focus({ preventScroll: true });
				}
			});
			return () => cancelAnimationFrame(frame);
		}
		node.focus({ preventScroll: true });
	});
	return focus;
}

export function useStoryPreview(rotatingFocus: StoryProps["rotatingFocus"]) {
	const { i18n } = useTranslation();
	const root = useRef<HTMLDivElement>(null);
	const [preview, setPreview] = useState<{ node: HTMLElement; point: Point; x: number; y: number }>();
	useLayoutEffect(() => {
		return () => {
			rotatingFocus.current =
				root.current?.querySelector<HTMLButtonElement>(".memory-story-node[data-active]:focus") ?? null;
		};
	}, [rotatingFocus]);
	const full = new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" });
	const describe = (point: Point) => `${full.format(parseDay(point.date))} · ${point.title}`;
	const hide = () => setPreview(undefined);
	function show(node: HTMLElement, point: Point) {
		const rect = node.getBoundingClientRect();
		setPreview({ node, point, x: rect.left + rect.width / 2, y: rect.top });
	}
	useEffect(() => {
		if (!preview) return;
		const close = () => {
			// A queued scroll from layout can arrive after focus measured the new position.
			if (preview.node === document.activeElement) {
				const rect = preview.node.getBoundingClientRect();
				if (preview.x === rect.left + rect.width / 2 && preview.y === rect.top) return;
			}
			setPreview(undefined);
		};
		window.addEventListener("scroll", close, true);
		return () => window.removeEventListener("scroll", close, true);
	}, [preview]);
	const tooltip = preview
		? createPortal(
				<div
					className="memory-story-tooltip"
					role="tooltip"
					style={{ "--x": `${preview.x}px`, top: preview.y } as CSSProperties}
				>
					{describe(preview.point)}
				</div>,
				document.body,
			)
		: null;
	return { root, active: preview?.point.id, show, hide, tooltip, describe };
}

export function StoryNode({
	name,
	point,
	preview,
	select,
	children,
	style,
}: {
	name: string;
	point: Point;
	preview: ReturnType<typeof useStoryPreview>;
	select: SelectStory;
	children?: ReactNode;
	style?: CSSProperties;
}) {
	return (
		<button
			type="button"
			className="memory-story-node"
			data-weight={point.weight}
			data-event-id={point.id}
			data-date={point.date}
			data-active={preview.active === point.id || undefined}
			aria-label={preview.describe(point)}
			style={style}
			onMouseEnter={(e) => preview.show(e.currentTarget, point)}
			onMouseLeave={preview.hide}
			onFocus={(e) => preview.show(e.currentTarget, point)}
			onBlur={preview.hide}
			onKeyDown={(e) => {
				if (e.key === "Escape") preview.hide();
			}}
			onClick={() => select(name, point.weight !== 3, point.id)}
		>
			{children}
		</button>
	);
}

export function HorizontalStories({ stories, select, rotatingFocus, loadOlder, loadingOlder }: StoryProps) {
	const { i18n } = useTranslation();
	const preview = useStoryPreview(rotatingFocus);
	const scroller = preview.root;
	const { ticks, labels, columns } = useMemo(() => storyAxis(stories), [stories]);
	const x = (column: number) => `${((column + 0.5) / columns) * 100}%`;
	const short = new Intl.DateTimeFormat(i18n.language, { month: "numeric", day: "numeric" });
	const [view, setView] = useState<View>({ width: 0, start: 0, step: 0 });
	const titles = useMemo(() => captions(stories, view), [stories, view]);
	useLayoutEffect(() => {
		const el = scroller.current;
		const track = el?.querySelector<HTMLElement>(".memory-story-track");
		const name = el?.querySelector<HTMLElement>(".memory-story-name");
		if (!el || !track || !name) return;
		const measure = () => {
			setView({
				width: el.clientWidth - name.offsetWidth,
				start: track.offsetLeft - name.offsetWidth - el.scrollLeft,
				step: track.clientWidth / columns,
			});
		};
		el.scrollLeft = el.scrollWidth;
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		el.addEventListener("scroll", measure);
		return () => {
			observer.disconnect();
			el.removeEventListener("scroll", measure);
		};
	}, [columns, scroller]);
	if (!stories.length) return <StoriesEmpty loadOlder={loadOlder} loadingOlder={loadingOlder} />;
	return (
		<div className="memory-stories memory-stories-horizontal" ref={scroller}>
			<div className="memory-story-grid" style={{ "--columns": columns } as CSSProperties}>
				<div className="memory-story-scale">
					{ticks.map(([date, column]) => (
						<time key={date} dateTime={date} style={{ left: x(column) }}>
							{labels.has(column) && center(view, column) >= 18 ? short.format(parseDay(date)) : null}
						</time>
					))}
				</div>
				{stories.map(({ name, points }) => {
					const { Icon, color } = storyVisual(name);
					const first = points[0];
					const last = points.at(-1);
					if (!first || !last) return null;
					const past = center(view, last.column) < 8;
					return (
						<div
							key={name}
							className="memory-story-row"
							data-story={name}
							style={{ "--story-color": color } as CSSProperties}
						>
							<button type="button" className="memory-story-name" onClick={() => select(name)}>
								<Icon aria-hidden />
								<span>
									{name}
									{past ? <small aria-hidden>← {short.format(parseDay(last.date))}</small> : null}
								</span>
							</button>
							<div className="memory-story-track">
								<span
									className="memory-story-line"
									style={{ left: x(first.column), right: x(columns - 1 - last.column) }}
								/>
								{points.map((point) => {
									const caption = titles.get(point);
									return (
										<StoryNode
											point={point}
											name={name}
											key={point.id}
											select={select}
											preview={preview}
											style={{ left: x(point.column) }}
										>
											{caption ? (
												<span
													style={{
														width: caption.width,
														marginLeft: caption.shift,
														textAlign: caption.shift < -24 ? "end" : caption.shift > 24 ? "start" : "center",
													}}
												>
													{caption.title}
												</span>
											) : null}
										</StoryNode>
									);
								})}
							</div>
						</div>
					);
				})}
			</div>
			{preview.tooltip}
		</div>
	);
}

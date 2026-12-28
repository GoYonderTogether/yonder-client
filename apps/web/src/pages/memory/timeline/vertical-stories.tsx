import { type CSSProperties, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { parseDay } from "../memory-format.ts";
import { storyVisual } from "./story-icon.tsx";
import {
	type Point,
	StoriesEmpty,
	type Story,
	StoryNode,
	type StoryProps,
	storyAxis,
	useStoryPreview,
} from "./timeline-stories.tsx";
import "./vertical-stories.css";

// The horizontal axis already places a shared event in one slot. Give that slot
// one readable sentence, even when the event appears on several tracks.
function verticalAxis(stories: Story[]) {
	const { columns, ticks } = storyAxis(stories);
	const turns: Point[] = [];
	for (const { points } of stories) {
		for (const point of points) {
			if ((turns[point.column]?.weight ?? -1) < point.weight) turns[point.column] = point;
		}
	}
	const labels = new Set<Point>();
	const used = new Set<string>();
	let next = Infinity;
	for (const point of turns.reverse()) {
		if (!point || used.has(point.title) || (point.weight !== 3 && next - point.column < 4)) continue;
		labels.add(point);
		used.add(point.title);
		next = point.column;
	}
	return { columns, ticks, labels };
}

export function VerticalStories({ stories, select, rotatingFocus, loadOlder, loadingOlder }: StoryProps) {
	const { i18n } = useTranslation();
	const preview = useStoryPreview(rotatingFocus);
	const { columns, ticks, labels } = useMemo(() => verticalAxis(stories), [stories]);
	const short = new Intl.DateTimeFormat(i18n.language, { month: "numeric", day: "numeric" });
	if (!columns) return <StoriesEmpty loadOlder={loadOlder} loadingOlder={loadingOlder} />;
	return (
		<div
			ref={preview.root}
			className="memory-stories memory-stories-vertical"
			style={{ "--tracks": stories.length, "--rows": columns } as CSSProperties}
		>
			{ticks.map(([date, end], i) => (
				<div
					className="memory-story-days"
					key={date}
					style={{ gridRow: `${(ticks[i - 1]?.[1] ?? -1) + 3} / ${end + 3}` }}
				>
					<time className="memory-story-date" dateTime={date}>
						{short.format(parseDay(date))}
					</time>
				</div>
			))}
			{stories.map(({ name, points }, index) => {
				const { Icon, color } = storyVisual(name);
				const first = points[0];
				const last = points.at(-1);
				if (!first || !last) return null;
				return (
					<div
						className="memory-story-row"
						key={name}
						data-story={name}
						style={{ "--track": index + 2, "--story-color": color } as CSSProperties}
					>
						<button className="memory-story-name" type="button" onClick={() => select(name)}>
							<Icon aria-hidden />
							<span>{name}</span>
						</button>
						{first !== last ? (
							<span
								className="memory-story-line"
								aria-hidden
								style={{ gridRow: `${first.column + 2} / ${last.column + 2}` }}
							/>
						) : null}
						{points.map((point) => (
							<StoryNode
								key={point.id}
								point={point}
								name={name}
								select={select}
								preview={preview}
								style={{ gridRow: point.column + 2 }}
							>
								{labels.has(point) ? (
									<span aria-hidden>
										<span>{point.title}</span>
									</span>
								) : null}
							</StoryNode>
						))}
					</div>
				);
			})}
			{preview.tooltip}
		</div>
	);
}

import { ChevronRight, Tags } from "lucide-react";
import { useTranslation } from "react-i18next";
import { memoryFormat } from "../memory-format.ts";
import { storyNames } from "./timeline-metadata.ts";
import type { TimelineDay, TimelineEvent } from "./timeline-types.ts";
import "./timeline-stories.css";

interface Story {
	name: string;
	days: TimelineDay[];
	count: number;
	preview: string;
	titles: string[];
	weight: number;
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
	const { t } = useTranslation();
	const names = memberships(event);
	if (names.size === 1 && ![...names.values()].includes(3)) return null;
	names.delete(current ?? "");
	if (!names.size) return null;
	return (
		<fieldset className="memory-story-links" aria-label={t("memory.timelineByStory")}>
			<Tags size={14} aria-hidden />
			{[...names].map(([name, weight]) => (
				<button key={name} type="button" onClick={() => select(name, weight !== 3, event.span?.id ?? event.entry?.id)}>
					{name}
				</button>
			))}
		</fieldset>
	);
}

// A multi-hour stay is one experience, even when several of its steps share a story.
export function timelineStories(days: TimelineDay[]) {
	const stories = new Map<string, Story>();
	for (const day of days) {
		for (const event of day.events) {
			for (const [name, weight] of memberships(event)) {
				const story: Story = stories.get(name) ?? {
					name,
					days: [],
					count: 0,
					preview: "",
					titles: [],
					weight: -1,
					highlights: new Set(),
				};
				let group = story.days.at(-1);
				if (group?.date !== day.date) {
					// Full-day digests and unrelated events stay in the chronological view.
					group = { date: day.date, area: day.area, weather: day.weather, events: [] };
					story.days.push(group);
				}
				group.events.push(event);
				story.count++;
				if (weight === 3) story.highlights.add(event);
				if (weight >= story.weight) {
					if (weight > story.weight) story.titles.length = 0;
					story.titles.push(event.headline);
					story.weight = weight;
				}
				// Reinsertion orders stories by their most recent event.
				stories.delete(name);
				stories.set(name, story);
			}
		}
	}
	const rows = [...stories.values()].reverse();
	// Let stories with fewer top-weight moments choose first, without reordering the list.
	const used = new Set<string>();
	for (const row of [...rows].sort((a, b) => a.titles.length - b.titles.length)) {
		row.preview = row.titles.findLast((title) => !used.has(title)) ?? row.titles.at(-1) ?? "";
		used.add(row.preview);
	}
	return rows;
}

export function highlightDays({ days, highlights }: Story) {
	return days.flatMap((day) => {
		const events = day.events.filter((event) => highlights.has(event));
		return events.length ? [{ ...day, events }] : [];
	});
}

export function StoryList({ stories, select }: { stories: Story[]; select: (name: string) => void }) {
	const { t, i18n } = useTranslation();
	if (!stories.length) return <p className="memory-story-dates">{t("memory.timelineStoriesEmpty")}</p>;
	return (
		<ul className="memory-stories">
			{stories.map(({ name, days, count, preview }) => {
				const first = days[0]?.date ?? "";
				const last = days.at(-1)?.date ?? first;
				const date = (value: string) => memoryFormat.date(value, i18n.language, first.slice(0, 4) !== last.slice(0, 4));
				return (
					<li key={name}>
						<button type="button" onClick={() => select(name)}>
							<span className="memory-story-dates">
								{date(first)}
								{first !== last ? ` – ${date(last)}` : ""} · {t("memory.timelineStoryCount", { count })}
							</span>
							<strong>{name}</strong>
							<span className="memory-story-preview">{preview}</span>
							<ChevronRight aria-hidden size={18} />
						</button>
					</li>
				);
			})}
		</ul>
	);
}

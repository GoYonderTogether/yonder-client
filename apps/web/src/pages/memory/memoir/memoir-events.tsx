import { Button } from "@yonder/ui-components";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TimelineEvent } from "../timeline/timeline-types.ts";
import { useMemoirContext } from "./memoir-context.tsx";
import type { MemoirEvent } from "./memoir-data.ts";

export function organizeMemoirDay(input: TimelineEvent[], meta: Record<string, MemoirEvent>) {
	const result: TimelineEvent[] = [];
	const groups = new Map<string, TimelineEvent>();
	for (const original of input) {
		const id = original.entry?.id;
		const fact = id ? meta[id] : undefined;
		const event = {
			...original,
			steps: original.steps.map((s) => {
				const step = { ...s };
				if (fact?.hasNewFacts === false) delete step.detail;
				return step;
			}),
		};
		if (fact?.hasNewFacts === false) {
			delete event.summary;
			event.steps = event.steps.filter((s) => s.media?.length || s.entry || s.kind === "recording");
		}
		const key = fact?.themeIds[0] ?? (fact?.hasNewFacts === false ? "quiet" : undefined);
		const prior = key && event.entry?.weight !== 3 && !event.span ? groups.get(key) : undefined;
		if (prior) {
			prior.memoirFolded = [...(prior.memoirFolded ?? []), event];
			continue;
		}
		result.push(event);
		if (key) groups.set(key, event);
	}
	return result;
}
export function ThemeBacklinks({ event }: { event: TimelineEvent }) {
	const { events, themes, onTheme } = useMemoirContext();
	const { t } = useTranslation();
	const id = event.entry?.id;
	if (!id) return null;
	const matches = themes.filter((theme) => events[id]?.themeIds.includes(theme.patternId));
	if (!matches.length) return null;
	return (
		<div className="memoir-backlinks">
			{matches.map((theme) => {
				const n =
					(events[id]?.ordinals?.[theme.patternId] ?? theme.occurrences.findIndex((o) => o.entry === id) + 1) - 1;
				return (
					<button type="button" key={theme.patternId} onClick={() => onTheme(theme.patternId)}>
						{theme.title}
						{n >= 0 ? ` · ${t("memory.memoirOccurrence", { n: n + 1, count: theme.count })}` : ""}
					</button>
				);
			})}
		</div>
	);
}
export function FoldedMemoirEvents({
	events,
	render,
}: {
	events: TimelineEvent[];
	render: (e: TimelineEvent) => React.ReactNode;
}) {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	return (
		<div className="memoir-fold">
			<Button
				variant="link"
				size="sm"
				data-folded-entries={
					!open
						? events
								.flatMap((e) => [e.entry?.id, ...e.steps.map((s) => s.entryId)])
								.filter(Boolean)
								.join(" ")
						: undefined
				}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{t(open ? "memory.collapseAll" : "memory.memoirFolded", { count: events.length })}
			</Button>
			{open ? (
				<ol className="tl-blocks">
					{events.map((e) => (
						<li className="memoir-fold-entry" key={e.entry?.id ?? e.headline}>
							<ol>{render(e)}</ol>
						</li>
					))}
				</ol>
			) : null}
		</div>
	);
}

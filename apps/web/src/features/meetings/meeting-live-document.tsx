import { messageMarkdownOptions } from "@yonder/chat-presentation";
import { formatMeetingTime, type MeetingLiveSummary } from "@yonder/protocol";
import Markdown from "markdown-to-jsx/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import "./meeting-live-document.css";

const options = {
	...messageMarkdownOptions,
	forceWrapper: true,
	overrides: { img: () => null, a: "span" },
} satisfies NonNullable<Parameters<typeof Markdown>[0]["options"]>;

type Insert = { id: string; atMs: number; content: ReactNode };
type Topic = { start: number | null; heading: string; paragraphs: ReactNode[]; items: Insert[] };

function topic(heading = "", start: number | null = null): Topic {
	return { heading, start, paragraphs: [], items: [] };
}

function EarlierSuggestions({ items }: { items: Insert[] }) {
	const { t } = useTranslation();
	return (
		<details className="meeting-earlier">
			<summary>
				<span>{t("meetingRecorder.earlierSuggestions", { count: items.length })}</span>
				<span>{t("meetingRecorder.hideSuggestions")}</span>
			</summary>
			{items.map((item) => (
				<div key={item.id}>{item.content}</div>
			))}
		</details>
	);
}

// Note IDs are the protocol's original IDs. A personal note or media item always ends a run.
function inserts({ items }: Topic) {
	const rows: ReactNode[] = [];
	let earlier: Insert[] = [];
	for (const [index, item] of items.entries()) {
		if (item.id.startsWith("suggestion:") && items[index + 1]?.id.startsWith("suggestion:")) {
			earlier.push(item);
			continue;
		}
		rows.push(
			<div data-topic-paragraph key={earlier[0]?.id ?? item.id}>
				{earlier.length > 0 && <EarlierSuggestions items={earlier} />}
				{item.content}
			</div>,
		);
		earlier = [];
	}
	return rows;
}

/** Only time headings from the draft can anchor a group. Untimed text stays with its preceding heading. */
export function MeetingLiveDocument({
	summary,
	items = [],
	durationMs,
	onSeek,
}: {
	summary?: MeetingLiveSummary | undefined;
	items?: readonly Insert[] | undefined;
	durationMs?: number | undefined;
	onSeek?: ((ms: number) => void) | undefined;
}) {
	const through = Math.min(durationMs ?? Infinity, summary?.throughMs ?? 0);
	const chapters = summary ? [...(summary.chapters ?? []), summary] : [];
	const sections = chapters.map((chapter, index) => {
		const number = index === chapters.length - 1 ? null : index;
		const groups: Topic[] = [];
		for (const [i, paragraph] of chapter.body.split(/\n\s*\n/u).entries()) {
			const title = /^\*\*\[((?:\d{1,3}:[0-5]\d|\d{1,3}):[0-5]\d)\]\s+([^*\n]+)\*\*/u.exec(paragraph);
			if (title) {
				const start = Number(title[1]?.split(":").reduce((s, value) => s * 60 + Number(value), 0)) * 1000;
				groups.push(topic(title[2], start <= through ? start : null));
			}
			if (!groups.length) groups.push(topic());
			const body = paragraph.slice(title?.[0].length ?? 0).trimStart();
			if (!body) continue;
			const changed = summary?.changed?.some((item) => item.chapter === number && item.paragraph === i);
			groups.at(-1)?.paragraphs.push(
				<div key={i} data-topic-paragraph data-recent-change={changed || undefined}>
					<Markdown options={options}>{body}</Markdown>
				</div>,
			);
		}
		return { title: chapter.title, groups };
	});

	// AI may revise older sections out of chronological order. Leave unassigned material independent.
	const timed = sections
		.flatMap(({ groups }) => groups)
		.filter((group) => group.start !== null)
		.sort((a, b) => Number(a.start) - Number(b.start));
	const extra = topic();
	for (const item of [...items].sort((a, b) => a.atMs - b.atMs)) {
		const group = item.atMs <= through && timed.findLast((entry) => Number(entry.start) <= item.atMs);
		(group || extra).items.push(item);
	}

	return (
		<article className="meeting-live-document">
			{sections.map(({ title, groups }, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: Chapter and paragraph positions are the draft's revision coordinates.
				<section key={index} data-draft-chapter={index === sections.length - 1 ? "current" : index}>
					<h3>{title}</h3>
					{groups.map((group, i) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: Older drafts may have no time markers.
						<div key={i} className="meeting-topic">
							{group.heading && (
								<h4>
									{group.start !== null &&
										(onSeek ? (
											<button type="button" onClick={() => group.start !== null && onSeek(group.start)}>
												{formatMeetingTime(group.start)}
											</button>
										) : (
											<time>{formatMeetingTime(group.start)}</time>
										))}
									{group.heading}
								</h4>
							)}
							{group.paragraphs}
							{inserts(group)}
						</div>
					))}
				</section>
			))}
			{inserts(extra)}
		</article>
	);
}

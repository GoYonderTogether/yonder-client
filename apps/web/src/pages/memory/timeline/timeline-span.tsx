import type { MemoryEntry } from "@yonder/protocol";
import { Button } from "@yonder/ui-components";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useContext, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMemoirContext } from "../memoir/memoir-context.tsx";
import { EntityText } from "../memory-entity-link.tsx";
import { isDateOnly, memoryFormat } from "../memory-format.ts";
import { QuestionRow } from "./timeline-question.tsx";
import { QuoteBlock } from "./timeline-quote.tsx";
import { EventContext, EventTitle, HostContext, Step } from "./timeline-step.tsx";
import type { TimelineEvent } from "./timeline-types.ts";

const recording = (entry: MemoryEntry) =>
	entry.sources.find((source) => source.kind === "meeting" && source.meetingId)?.meetingId;

const imageOf = (entry: MemoryEntry) => entry.media.find(({ attachment }) => attachment.mimeType.startsWith("image/"));

const quoted = (e: MemoryEntry) => e.quote?.text.trim() && (e.quote.source.trim() || recording(e));

/** A highlight and its own recording belong together. Never attribute an unrelated clip to a quote. */
function highlights(event: TimelineEvent, entries: MemoryEntry[]) {
	const ranked = entries.toSorted((a, b) => b.weight - a.weight);
	const lead =
		ranked.find((e) => e.weight === 3 && quoted(e) && recording(e)) ??
		ranked.find((e) => e.weight === 3 && quoted(e)) ??
		ranked.find((e) => e.weight === 3 && e !== event.entry && e.kind !== "photo" && e.title !== event.headline) ??
		ranked.find(quoted);
	const photo = ranked.find(imageOf);
	const audio = lead ? (recording(lead) ? lead : undefined) : ranked.find(recording);
	return { lead, photo, audio };
}

export function SpanCard({ event, period }: { event: TimelineEvent; period?: ReactNode }) {
	const host = useContext(HostContext);
	const memoir = useMemoirContext();
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const id = useId();
	const span = event.span;
	if (!span) return null;
	const at = (iso: string) => memoryFormat.time(iso, i18n.language);
	const entries = [event.entry, ...event.steps.map((step) => step.entry)].filter(
		(entry): entry is MemoryEntry => !!entry,
	);
	const foldable = event.steps.some((step) => step.entry);
	const brief = foldable && !open;
	const { lead, photo, audio } = brief ? highlights(event, entries) : {};
	const quote = (entry?: MemoryEntry) =>
		entry?.quote ? (
			<QuoteBlock
				entities={entry.entities}
				quote={entry.quote}
				entryAt={entry.at}
				metadata={memoir.events[entry.id]?.quote}
			/>
		) : null;
	function photos(entry?: MemoryEntry, single = false) {
		if (!entry?.media.length) return null;
		const image = single && imageOf(entry);
		const nodes = host.photos({
			kind: "photo",
			at: at(entry.at),
			text: entry.title,
			media: image ? [image] : entry.media,
			photoCount: image ? 1 : entry.mediaCount,
			...(entry.visibility === "secret" ? { secretMedia: true } : {}),
		}).nodes;
		return nodes.length ? <div className={`tl-strip tl-strip-${Math.min(nodes.length, 4)}`}>{nodes}</div> : null;
	}
	// Several moments can point into the same recording. Keep one direct play action per original.
	const played = new Set<string>();
	function inline(item: TimelineEvent) {
		const meeting = item.entry && recording(item.entry);
		if (meeting && item.entry && played.has(meeting)) {
			// Suppress repeated audio only. Each moment may carry its own document or message.
			const sources = item.entry.sources.filter((source) => source.meetingId !== meeting);
			return host.inline?.({ ...item, entry: { ...item.entry, sources } });
		}
		if (meeting) played.add(meeting);
		return host.inline?.(item);
	}
	const intervals = entries.filter(
		(entry) => entry.endsAt && !isDateOnly(entry.at) && (entry.kind === "voice" || recording(entry)),
	);
	const during = brief
		? []
		: event.steps.map(({ entry }) => {
				if (!entry || isDateOnly(entry.at)) return false;
				const time = Date.parse(entry.at);
				return intervals.some((clip) => Date.parse(clip.at) < time && time < Date.parse(clip.endsAt ?? ""));
			});
	const range = (
		<span className="tl-span-range">
			<time className="tl-span-time" dateTime={span.startsAt}>
				{at(span.startsAt)}
				{period ? <span className="sr-only">{period}</span> : null}
			</time>
			{span.endsAt ? (
				<>
					–
					<time dateTime={span.endsAt}>
						{span.nextDay ? t("memory.nextDay", { time: at(span.endsAt) }) : at(span.endsAt)}
					</time>
				</>
			) : null}
		</span>
	);
	return (
		<div className="tl-body tl-span-body">
			<EventTitle event={event} range={range} brief={brief && !!lead} />
			{brief ? (
				<div className="tl-span-preview">
					{lead && quoted(lead) ? (
						quote(lead)
					) : lead ? (
						<p className="tl-span-result">
							<EntityText text={lead.title} entities={lead.entities} />
						</p>
					) : null}
					{photos(photo, true)}
					{audio ? inline({ headline: audio.title, entry: audio, steps: [] }) : null}
				</div>
			) : (
				<>
					{quote(event.entry)}
					{photos(event.entry)}
					{inline(event)}
				</>
			)}
			{host.detail?.(event)}
			<div className="tl-span-tags">
				<EventContext event={event} />
			</div>
			{foldable ? (
				<Button
					size="sm"
					variant="link"
					className="tl-span-more"
					aria-controls={id}
					aria-expanded={open}
					data-folded-entries={open ? undefined : event.steps.map((step) => step.entryId).join(" ")}
					onClick={() => setOpen(!open)}
				>
					{open ? t("memory.collapseMoments") : t("memory.expandMoments", { count: event.steps.length })}
					{open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
				</Button>
			) : null}
			{event.steps.length ? (
				<ol id={id} className="tl-steps tl-span-steps" hidden={brief}>
					{!brief &&
						event.steps.map((step, index) => {
							const entry = step.entry;
							if (!entry) return <Step key={step.entryId ?? `${step.at}:${step.text}`} step={step} />;
							const child = {
								headline: step.text,
								entry,
								steps: [],
								...(step.detail ? { summary: step.detail } : {}),
								...(entry.place && entry.place !== event.place ? { place: entry.place } : {}),
							};
							const sameTime = step.at === (index ? event.steps[index - 1]?.at : at(span.startsAt));
							return (
								<li
									className="tl-step"
									key={entry.id}
									id={`memory-entry-${entry.id}`}
									data-during={during[index] || undefined}
									data-weight={entry.weight}
								>
									<div className="tl-span-clock">
										{!sameTime ? (
											<time className="tl-time" dateTime={entry.at}>
												{step.at}
											</time>
										) : null}
										{during[index] && !during[index - 1] ? (
											<span className="tl-during">{t("memory.duringRecording")}</span>
										) : null}
									</div>
									<div className="tl-step-body">
										<EventTitle event={child} nested />
										{photos(entry)}
										{quote(entry)}
										{inline(child)}
										{host.detail?.(child)}
									</div>
								</li>
							);
						})}
				</ol>
			) : null}
			<div className="tl-span-questions">
				{entries.map((entry) =>
					entry.question ? (
						<QuestionRow key={entry.id + entry.question.id} entryId={entry.id} question={entry.question} />
					) : null,
				)}
			</div>
		</div>
	);
}

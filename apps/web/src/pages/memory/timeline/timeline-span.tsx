import { Button, cn } from "@yonder/ui-components";
import { MapPin } from "lucide-react";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMemoirContext } from "../memoir/memoir-context.tsx";
import { EntryEntities } from "../memory-entity-link.tsx";
import { memoryFormat } from "../memory-format.ts";
import { snowyMorning } from "./timeline-metadata.ts";
import { partOf } from "./timeline-model.ts";
import { QuestionRow } from "./timeline-question.tsx";
import { QuoteBlock } from "./timeline-quote.tsx";
import { SkyIcon } from "./timeline-sky.tsx";
import { EventTitle, HostContext, Step } from "./timeline-step.tsx";
import type { TimelineEvent } from "./timeline-types.ts";

/**
 * A stay the organizer named (04 段落卡): one card on the spine whose left rail runs from the start
 * time to the end time, with both times labelled. The place sits at the end of the title row; one grey
 * line says what it was. Keep important steps visible before folding the rest behind 展开全部.
 */
export function SpanCard({ event }: { event: TimelineEvent }) {
	const host = useContext(HostContext);
	const memoir = useMemoirContext();
	const { t, i18n } = useTranslation();
	const [open, setOpen] = useState(false);
	const span = event.span;
	if (!span) return null;
	const at = (iso: string) => memoryFormat.time(iso, i18n.language);
	const photos = event.entry?.media.length
		? host.photos({
				kind: "photo",
				at: at(span.startsAt),
				text: event.headline,
				media: event.entry.media,
				photoCount: event.entry.mediaCount,
				...(event.entry.visibility === "secret" ? { secretMedia: true } : {}),
			}).nodes
		: [];
	// An explicit recording interval can annotate moments in this stay, never pull in unrelated events.
	const entries = [event.entry, ...event.steps.map((step) => step.entry)];
	const recordings = entries.flatMap((entry) =>
		entry?.endsAt &&
		(entry.kind === "voice" || entry.sources.some((source) => source.kind === "meeting" && source.meetingId))
			? [{ start: Date.parse(entry.at), end: Date.parse(entry.endsAt) }]
			: [],
	);
	const important = event.steps.findLastIndex((step) => step.entry?.weight === 3);
	const limit = Math.max(important + 1, recordings.length ? 6 : 3);
	const shown = open ? event.steps : event.steps.slice(0, limit);
	const folded = event.steps.length - shown.length;
	const during = shown.map(({ entry }) => {
		const at = Date.parse(entry?.at ?? "");
		return recordings.some(({ start, end }) => start < at && at < end);
	});
	return (
		<>
			<div className="tl-span-rail">
				<time className="tl-span-time" dateTime={span.startsAt}>
					{at(span.startsAt)}
				</time>
				<span className="tl-span-bar" aria-hidden />
				{span.endsAt ? (
					<time className="tl-span-time tl-span-end" dateTime={span.endsAt}>
						{span.nextDay ? t("memory.nextDay", { time: at(span.endsAt) }) : at(span.endsAt)}
					</time>
				) : null}
			</div>
			<div className={cn("tl-body", "tl-span-body")}>
				<div className="tl-span-head">
					<h3 className="tl-card-title">
						<EventTitle event={event} />
					</h3>
					{event.place ? (
						<span className="tl-span-place">
							<MapPin aria-hidden />
							{event.place}
						</span>
					) : null}
				</div>
				<EntryEntities entities={event.entry?.entities} />
				{event.summary ? <p className="tl-span-summary">{event.summary}</p> : null}
				{photos.length ? <div className={`tl-strip tl-strip-${Math.min(photos.length, 4)}`}>{photos}</div> : null}
				{host.inline?.(event)}
				{host.detail?.(event)}
				{event.entry?.quote ? (
					<QuoteBlock
						quote={event.entry.quote}
						entryAt={event.entry.at}
						metadata={memoir.events[event.entry.id]?.quote}
					/>
				) : null}
				{event.entry?.question ? (
					<QuestionRow key={event.entry.question.id} entryId={event.entry.id} question={event.entry.question} />
				) : null}
				{event.steps.length ? (
					<ol className="tl-steps tl-span-steps">
						{shown.map((step, index) => {
							const child = step.entry ? { headline: step.text, entry: step.entry, steps: [] } : null;
							const media = step.media?.length ? host.photos(step).nodes : [];
							return child ? (
								<li
									className="tl-step"
									key={step.entryId}
									id={`memory-entry-${step.entryId}`}
									data-during={during[index] || undefined}
									data-weight={child.entry.weight}
								>
									<div className="tl-span-clock">
										<SkyIcon sky={partOf(child.entry.at)} snow={snowyMorning(child.entry, event.entry)} />
										<time className="tl-time" dateTime={child.entry.at}>
											{step.at}
										</time>
										{during[index] && !during[index - 1] ? (
											<span className="tl-during">{t("memory.duringRecording")}</span>
										) : null}
									</div>
									<div className="tl-step-body">
										<EventTitle event={child} />
										{step.detail && step.detail !== step.text ? <p className="tl-span-summary">{step.detail}</p> : null}
										<EntryEntities entities={child.entry.entities} />
										{media.length ? (
											<div className={`tl-strip tl-strip-${Math.min(media.length, 4)}`}>{media}</div>
										) : null}
										{step.entry?.quote ? (
											<QuoteBlock
												quote={step.entry.quote}
												entryAt={step.entry.at}
												metadata={memoir.events[step.entry.id]?.quote}
											/>
										) : null}
										{host.inline?.(child)}
										{host.detail?.(child)}
										{step.entry?.question ? (
											<QuestionRow
												key={step.entry.question.id}
												entryId={step.entry.id}
												question={step.entry.question}
											/>
										) : null}
									</div>
								</li>
							) : (
								<Step key={step.entryId ?? `${step.at}:${step.text}`} step={step} />
							);
						})}
					</ol>
				) : null}
				{folded > 0 || open ? (
					<Button
						size="sm"
						variant="link"
						className="tl-span-more"
						data-folded-entries={
							open
								? undefined
								: event.steps
										.slice(limit)
										.map((step) => step.entryId)
										.join(" ")
						}
						aria-expanded={open}
						onClick={() => setOpen(!open)}
					>
						{open ? t("memory.collapseAll") : t("memory.expandAll", { count: event.steps.length })}
					</Button>
				) : null}
			</div>
		</>
	);
}

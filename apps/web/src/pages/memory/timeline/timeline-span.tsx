import { Button, cn } from "@yonder/ui-components";
import { MapPin } from "lucide-react";
import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMemoirContext } from "../memoir/memoir-context.tsx";
import { EntryEntities } from "../memory-entity-link.tsx";
import { memoryFormat } from "../memory-format.ts";
import { QuestionRow } from "./timeline-question.tsx";
import { QuoteBlock } from "./timeline-quote.tsx";
import { HostContext, Step } from "./timeline-step.tsx";
import type { TimelineEvent } from "./timeline-types.ts";

/**
 * A stay the organizer named (04 段落卡): one card on the spine whose left rail runs from the start
 * time to the end time, with both times labelled. The place sits at the end of the title row; one grey
 * line says what it was; the entries inside it are timed steps, the first three shown and the rest
 * folded behind 展开全部. A span that ends on the next day marks its end 次日.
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
	const shown = open ? event.steps : event.steps.slice(0, 3);
	const folded = event.steps.length - shown.length;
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
						{host.onEvent && event.entry ? (
							<button
								type="button"
								className="tl-card-open"
								aria-expanded={host.state?.(event).open ?? false}
								onClick={() => host.onEvent?.(event)}
							>
								{event.headline}
							</button>
						) : (
							event.headline
						)}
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
						{shown.map((step) => {
							const child = step.entry ? { headline: step.text, entry: step.entry, steps: [] } : null;
							return child ? (
								<li className="tl-step" key={step.entryId} id={`memory-entry-${step.entryId}`}>
									<time className="tl-time">{step.at}</time>
									<div>
										<button
											type="button"
											className="tl-card-open"
											onClick={() => host.onEvent?.(child)}
											aria-expanded={host.state?.(child).open ?? false}
										>
											{step.text}
										</button>
										<EntryEntities entities={step.entry?.entities} />
										{step.media?.length ? <div className="tl-strip">{host.photos(step).nodes}</div> : null}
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
										.slice(3)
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

import { cn } from "@yonder/ui-components";
import { ChevronDown, Footprints, Images, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { useReadingSource } from "../../../app/reading-source.tsx";
import { useMemoirContext } from "../memoir/memoir-context.tsx";
import { FoldedMemoirEvents, organizeMemoirDay, ThemeBacklinks } from "../memoir/memoir-events.tsx";
import { DaySummary } from "../memory-day-summary.tsx";
import { EntryEntities } from "../memory-entity-link.tsx";
import { dayName, memoryFormat } from "../memory-format.ts";
import { summaryRange } from "./timeline-bands.tsx";
import { snowDuring } from "./timeline-model.ts";
import { NextArrow } from "./timeline-next.tsx";
import { QuestionRow } from "./timeline-question.tsx";
import { QuoteBlock } from "./timeline-quote.tsx";
import { SkyIcon } from "./timeline-sky.tsx";
import { SpanCard } from "./timeline-span.tsx";
import { EventTitle, HostContext, Step } from "./timeline-step.tsx";
import type { TimelineDay, TimelineEvent } from "./timeline-types.ts";
import { WeekSummary } from "./timeline-week.tsx";

export { HostContext, Step, type TimelineHost, TimelineHostProvider } from "./timeline-step.tsx";

function observeSnow(layer: HTMLSpanElement | null) {
	if (!layer || typeof IntersectionObserver === "undefined") return;
	const observer = new IntersectionObserver(([entry]) => {
		layer.toggleAttribute("data-visible", Boolean(entry?.isIntersecting));
	});
	observer.observe(layer);
	return () => observer.disconnect();
}

function Moments({ events, day }: { events: TimelineEvent[]; day?: TimelineDay }) {
	if (!events.length) return null;
	return (
		<ol className="tl-blocks">
			{events.map((event) => (
				<Card
					key={event.entry?.id ?? event.span?.id ?? event.headline}
					event={event}
					snow={!!day && snowDuring(day, event)}
				/>
			))}
		</ol>
	);
}

/** One day: its date sticks to the top, the narrator's line, then cards and quiet lists in time order. */
export function TimelineDaySection({
	day,
	now,
	current = false,
	after,
}: {
	day: TimelineDay;
	now?: Date;
	current?: boolean;
	after?: ReactNode;
}) {
	const { t, i18n } = useTranslation();
	const host = useContext(HostContext);
	const weekday = day.weekday ?? memoryFormat.weekday(day.date, i18n.language);
	const named = now ? dayName(day.date, now, t, i18n.language) : null;
	const memoir = useMemoirContext();
	const past = organizeMemoirDay(
		day.events.filter((event) => !event.upcoming),
		memoir.events,
	);
	const ahead = day.events.filter((event) => event.upcoming);
	const stats = day.digest && (day.digest.steps != null || day.digest.places || day.digest.photos);
	const summaryOnly = !day.events.length && !day.stays?.length;
	const weekOnly =
		!current && summaryOnly && day.weekDigestPath && !day.digestPath && !day.lead && !stats && !day.failure;
	const range = day.weekDigestPath ? summaryRange(day.weekDigestPath, day.date) : "";
	const context = [day.area, day.weather].filter(Boolean).join(" · ");
	const date = <time dateTime={day.date}>{memoryFormat.date(day.date, i18n.language, false)}</time>;
	const heading = weekOnly ? null : (
		<h2 className="tl-day-head">
			{now ? (
				<button
					className="tl-day-calendar"
					type="button"
					aria-haspopup="dialog"
					title={context || undefined}
					aria-description={context || undefined}
				>
					{date}
					<ChevronDown aria-hidden size={14} />
				</button>
			) : (
				date
			)}
			<span>{weekday}</span>
		</h2>
	);
	const progress =
		current && now ? (
			<p className="tl-now">
				<time dateTime={now.toISOString()}>{t("memory.now", { time: memoryFormat.time(now, i18n.language) })}</time>
				{day.state === "failed" ? (
					<span role="alert" className="memory-error-line wrap-anywhere">
						{day.failure || t("memory.summaryFailed")}
					</span>
				) : day.state === "organizing" ? (
					<span>{t("memory.summaryOrganizing")}</span>
				) : !day.digestPath ? (
					<span>{t("memory.noSummaryYet")}</span>
				) : null}
			</p>
		) : null;
	const summary = day.digestPath ? (
		<DaySummary path={day.digestPath} date={day.date} current={current} context={context} />
	) : null;
	return (
		<section
			id={`memory-day-${day.date}`}
			className={cn("tl-day", summaryOnly && "tl-summary-only", weekOnly && "tl-week-only")}
			data-day={day.date}
			aria-label={weekOnly ? undefined : named ? `${named.name} ${named.sub}` : day.date}
		>
			{heading}
			{!current && summary}
			{!day.digestPath && day.lead ? <p className="tl-narration">{day.lead}</p> : null}
			{!current && day.state === "failed" && day.failure ? (
				<p role="alert" className="memory-error-line wrap-anywhere">
					{day.failure}
				</p>
			) : null}
			{day.digest && stats ? (
				<p className="memory-digest">
					{day.digest.steps != null ? (
						<span>
							<Footprints aria-hidden />
							{t("memory.steps", {
								count: day.digest.steps,
								value: memoryFormat.number(day.digest.steps, i18n.language),
							})}
						</span>
					) : null}
					{day.digest.places ? (
						<span>
							<MapPin aria-hidden />
							{t("memory.places", { count: day.digest.places })}
						</span>
					) : null}
					{day.digest.photos ? (
						<span>
							<Images aria-hidden />
							{t("memory.photoCount", { count: day.digest.photos })}
						</span>
					) : null}
				</p>
			) : null}
			{day.stays?.length ? (
				<div className="tl-places">
					{day.stays.map((stay) => {
						const from = memoryFormat.time(stay.startsAt, i18n.language);
						const span = stay.endsAt
							? t("memory.span", { from, to: memoryFormat.time(stay.endsAt, i18n.language) })
							: t("memory.stillHere", { from });
						return (
							<p key={stay.id} className="tl-place">
								<MapPin aria-hidden />
								{stay.place}
								<small>{stay.area ? t("memory.joinNote", { first: stay.area, second: span }) : span}</small>
							</p>
						);
					})}
				</div>
			) : null}
			{after}
			<Moments events={past} day={day} />
			{progress}
			{current && summary}
			<Moments events={ahead} />
			{day.weekDigestPath ? <WeekSummary path={day.weekDigestPath} range={range} onJump={host.onJump} /> : null}
		</section>
	);
}

function Card({ event, snow }: { event: TimelineEvent; snow?: boolean }) {
	const { t, i18n } = useTranslation();
	const host = useContext(HostContext);
	const state = host.state?.(event) ?? { open: false, flash: false };
	const next = host.next?.(event);
	const reading = useReadingSource();
	const entry = event.entry;
	const weight = entry?.weight ?? 2;
	const time = entry ? (event.part ? memoryFormat.time(entry.at, i18n.language) : "") : event.steps[0]?.at;
	const from = event.part ? t(`memory.part_${event.part}`) : "";
	const period = weight === 3 && from ? <span className="tl-period">{from}</span> : null;
	const to = event.endPart ? t(`memory.part_${event.endPart}`) : "";
	const label = to ? t("memory.partSpan", { from, to }) : from;
	const line = event.steps.length === 1 ? event.steps[0] : null;
	const prose = !event.span && entry?.text && line?.text === entry.text && !line.media ? entry.text : null;
	const steps = prose ? [] : event.steps;
	const memoir = useMemoirContext();
	const metadata = entry ? memoir.events[entry.id] : undefined;
	return (
		<li
			className={cn(
				"tl-card",
				weight === 1 && "tl-quiet",
				event.upcoming && "memory-upcoming",
				state.open && "memory-open",
				state.flash && "memory-flash",
				event.span && "tl-card-span",
			)}
			ref={reading(t("memory.timeline"), event.headline, state.open)}
			data-size={entry?.size}
			data-weight={weight}
			data-part={event.part}
			data-kind={entry?.kind}
			data-upcoming={event.upcoming || undefined}
			id={event.span ? `memory-entry-${event.span.id}` : entry ? `memory-entry-${entry.id}` : undefined}
		>
			{snow ? <span ref={observeSnow} className="tl-snow" aria-hidden /> : null}
			<span className="tl-node" title={label}>
				{weight === 3 && event.part ? <SkyIcon sky={event.part} /> : weight === 2 ? <i /> : null}
			</span>
			{event.span ? (
				<SpanCard event={event} period={period} />
			) : (
				<>
					{time ? (
						<time className="tl-at" title={label} dateTime={entry?.at}>
							{time}
							{period}
						</time>
					) : null}
					<div className="tl-body">
						<EventTitle event={prose ? { ...event, summary: prose } : event} />
						<EntryEntities entities={entry?.entities} />
						{entry?.quote ? <QuoteBlock quote={entry.quote} entryAt={entry.at} metadata={metadata?.quote} /> : null}
						{host.inline?.(event)}
						{host.detail?.(event)}
						{steps.length ? (
							<ol className="tl-steps">
								{steps.map((step) => (
									<Step key={`${step.at}:${step.text}`} step={step} />
								))}
							</ol>
						) : null}
						{entry?.question ? (
							<QuestionRow key={entry.question.id} entryId={entry.id} question={entry.question} />
						) : null}
					</div>
				</>
			)}
			<ThemeBacklinks event={event} />
			{next ? <NextArrow target={next} /> : null}
			{event.memoirFolded?.length ? (
				<FoldedMemoirEvents events={event.memoirFolded} render={(child) => <Card event={child} />} />
			) : null}
		</li>
	);
}

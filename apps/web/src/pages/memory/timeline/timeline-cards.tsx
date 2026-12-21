import { cn } from "@yonder/ui-components";
import { ChevronRight, Footprints, Images, MapPin, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { useReadingSource } from "../../../app/reading-source.tsx";
import { useMemoirContext } from "../memoir/memoir-context.tsx";
import { isMediaTag } from "../memoir/memoir-data.ts";
import { FoldedMemoirEvents, organizeMemoirDay, ThemeBacklinks } from "../memoir/memoir-events.tsx";
import { CategoryLabel } from "../memoir/memoir-view.tsx";
import { DaySummary } from "../memory-day-summary.tsx";
import { EntryEntities } from "../memory-entity-link.tsx";
import { dayName, daysAgo, memoryFormat } from "../memory-format.ts";
import { summaryRange } from "./timeline-bands.tsx";
import { skyOfPart } from "./timeline-model.ts";
import { NextArrow } from "./timeline-next.tsx";
import { QuestionRow } from "./timeline-question.tsx";
import { QuoteBlock } from "./timeline-quote.tsx";
import { type Sky, SkyIcon } from "./timeline-sky.tsx";
import { SpanCard } from "./timeline-span.tsx";
import { HostContext, Step } from "./timeline-step.tsx";
import type { TimelineDay, TimelineEvent } from "./timeline-types.ts";
import { WeekSummary } from "./timeline-week.tsx";

export { HostContext, Step, type TimelineHost, TimelineHostProvider } from "./timeline-step.tsx";

/** A part of the day the owner wrote as words ("从上午到下午") takes the sky it starts in. */
export const skyOfMarker = (marker = ""): Sky => {
	const first = marker.replace(/^从/u, "").split("到")[0] ?? marker;
	if (/清晨|早上/u.test(first)) return "dawn";
	if (/傍晚/u.test(first)) return "dusk";
	if (/上午|中午|下午/u.test(first)) return "day";
	return "night";
};

const skyOf = (event: TimelineEvent): Sky => (event.part ? skyOfPart(event.part) : skyOfMarker(event.marker));

/** What mattered gets a card of its own; a single quiet line of talk does not. */
const isMajor = (event: TimelineEvent) =>
	event.major ??
	(event.steps.length > 1 ||
		event.steps.some(
			(step) =>
				step.photos?.length || step.media?.length || step.from || step.kind === "decision" || step.kind === "recording",
		));

const timeOf = (event: TimelineEvent) =>
	event.entry ? memoryFormat.time(event.entry.at, "en-GB") : (event.steps[0]?.at ?? "");

function Moments({ events }: { events: TimelineEvent[] }) {
	if (!events.length) return null;
	return (
		<ol className="tl-blocks">
			{events.map((event, i) => {
				const previous = events[i - 1];
				const part = event.marker ?? event.part;
				return (
					<Card
						key={event.entry?.id ?? event.span?.id ?? event.headline}
						event={event}
						start={!previous || part !== (previous.marker ?? previous.part)}
						sameTime={!!previous && timeOf(event) === timeOf(previous)}
					/>
				);
			})}
		</ol>
	);
}

/** One day: its date sticks to the top, the narrator's line, then cards and quiet lists in time order. */
export function TimelineDaySection({ day, now, after }: { day: TimelineDay; now?: Date; after?: ReactNode }) {
	const { t, i18n } = useTranslation();
	const host = useContext(HostContext);
	const weekday = day.weekday ?? memoryFormat.weekday(day.date, i18n.language);
	const named = now ? dayName(day.date, now, t, i18n.language) : null;
	const isToday = now ? daysAgo(day.date, now) === 0 : false;
	const memoir = useMemoirContext();
	const past = organizeMemoirDay(
		day.events.filter((event) => !event.upcoming),
		memoir.events,
	);
	const ahead = day.events.filter((event) => event.upcoming);
	const stats = day.digest && (day.digest.steps != null || day.digest.places || day.digest.photos);
	const summaryOnly = !day.events.length && !day.stays?.length;
	const weekOnly = summaryOnly && day.weekDigestPath && !day.digestPath && !day.lead && !stats && !day.failure;
	const range = day.weekDigestPath ? summaryRange(day.weekDigestPath, day.date) : "";
	const heading = weekOnly ? null : (
		<h2 className="tl-day-head">
			<time dateTime={day.date}>{memoryFormat.date(day.date, i18n.language, false)}</time>
			<span>{weekday}</span>
		</h2>
	);
	return (
		<section
			id={`memory-day-${day.date}`}
			className={cn("tl-day", summaryOnly && "tl-summary-only", weekOnly && "tl-week-only")}
			data-day={day.date}
			aria-label={weekOnly ? undefined : named ? `${named.name} ${named.sub}` : day.date}
		>
			{day.digestPath ? <DaySummary path={day.digestPath} date={day.date} heading={heading} /> : heading}
			{!day.digestPath && day.lead ? <p className="tl-narration">{day.lead}</p> : null}
			{day.state === "failed" && day.failure ? (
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
			<Moments events={past} />
			{isToday && now && ahead.length > 0 ? (
				<p className="tl-now">
					<time dateTime={now.toISOString()}>{t("memory.now", { time: memoryFormat.time(now, i18n.language) })}</time>
				</p>
			) : null}
			<Moments events={ahead} />
			{day.weekDigestPath ? <WeekSummary path={day.weekDigestPath} range={range} onJump={host.onJump} /> : null}
		</section>
	);
}

function Card({
	event,
	start = true,
	sameTime = false,
}: {
	event: TimelineEvent;
	start?: boolean;
	sameTime?: boolean;
}) {
	const { t, i18n } = useTranslation();
	const host = useContext(HostContext);
	const state = host.state?.(event) ?? { open: false, flash: false };
	const next = host.next?.(event);
	const reading = useReadingSource();
	const sky = skyOf(event);
	const from = event.part ? t(`memory.part_${event.part}`) : "";
	const to = event.endPart ? t(`memory.part_${event.endPart}`) : "";
	const label = event.marker ?? (to ? t("memory.partSpan", { from, to }) : from);
	const entry = event.entry;
	const steps = event.steps;
	const memoir = useMemoirContext();
	const people =
		entry?.people.filter((person) => person.name && !entry.entities?.some((e) => e.name === person.name)) ?? [];
	const metadata = entry ? memoir.events[entry.id] : undefined;
	return (
		<li
			className={cn(
				"tl-card",
				!isMajor(event) && "tl-quiet",
				event.upcoming && "memory-upcoming",
				state.open && "memory-open",
				state.flash && "memory-flash",
				event.span && "tl-card-span",
			)}
			ref={reading(t("memory.timeline"), event.headline, state.open)}
			data-sky={sky}
			data-size={entry?.size}
			data-part={event.part}
			data-kind={entry?.kind}
			data-upcoming={event.upcoming || undefined}
			id={event.span ? `memory-entry-${event.span.id}` : entry ? `memory-entry-${entry.id}` : undefined}
		>
			<span className="tl-node" title={label}>
				{start ? <SkyIcon sky={event.part ?? sky} /> : <i />}
			</span>
			<ThemeBacklinks event={event} />
			{event.span ? (
				<SpanCard event={event} />
			) : (
				<>
					{sameTime ? null : (
						<time className="tl-at" title={label}>
							{timeOf(event)}
						</time>
					)}
					<div className="tl-body">
						<h3 className="tl-card-title">
							{host.onEvent && host.openable?.(event) !== false ? (
								<button
									type="button"
									className="tl-card-open"
									aria-expanded={state.open}
									aria-controls={entry ? `memory-drawer-${entry.id}` : undefined}
									onClick={() => host.onEvent?.(event)}
								>
									<span>{event.headline}</span>
									<ChevronRight size={15} aria-hidden />
								</button>
							) : (
								event.headline
							)}
						</h3>
						{entry && (entry.tags.length || entry.place || people.length) ? (
							<div className="tl-facts">
								{entry.place ? (
									<span className="tl-fact">
										<MapPin aria-hidden />
										{entry.place}
									</span>
								) : null}
								{people.length ? (
									<span className="tl-fact">
										<UsersRound aria-hidden />
										{people.map((p) => p.name).join(i18n.language.startsWith("zh") ? "、" : ", ")}
									</span>
								) : null}
								{entry.tags
									.filter((tag) => !isMediaTag(tag))
									.map((tag) => (
										<span key={tag} className="tl-fact">
											<CategoryLabel category={metadata?.category ?? "unknown"} label={tag} />
										</span>
									))}
							</div>
						) : null}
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
			{next ? <NextArrow target={next} /> : null}
			{event.memoirFolded?.length ? (
				<FoldedMemoirEvents events={event.memoirFolded} render={(child) => <Card event={child} />} />
			) : null}
		</li>
	);
}

import type { MemoryDay, MemoryEntry, MemoryStay } from "@yonder/protocol";
import { timelineOrder } from "../memory-format.ts";
import { dayContext, quoteText } from "./timeline-metadata.ts";
import type { DayPart, StepKind, TimelineDay, TimelineEvent, TimelineStep } from "./timeline-types.ts";

// The names here are source tags, independent of the language used to render the clock.
const periods = [
	[0, "predawn", "凌晨"],
	[5, "dawn", "清晨"],
	[8, "morning", "上午"],
	[11, "noon", "中午"],
	[13, "afternoon", "下午"],
	[17, "dusk", "傍晚"],
	[19, "evening", "晚上"],
	[22, "night", "深夜"],
] as const;

export function partOf(iso: string): DayPart | undefined {
	if (!/[T ]\d{2}:\d{2}/u.test(iso)) return;
	const hour = new Date(iso).getHours();
	return periods.findLast(([start]) => hour >= start)?.[1];
}

// A report must name a period, and the event must actually intersect it.
export function snowDuring(day: TimelineDay, event: TimelineEvent) {
	if (!day.weather || event.upcoming || !event.part) return false;
	const observed = /^(.{2})(?:有|下了?|飘了?)?[小中大暴阵]?雪$/u.exec(day.weather)?.[1];
	const index = periods.findIndex(([, , tag]) => tag === observed);
	const period = periods[index];
	if (!period) return false;
	const date = new Date(`${day.date}T00:00:00`);
	const from = date.setHours(period[0]);
	const to = date.setHours(periods[index + 1]?.[0] ?? 24);
	const start = Date.parse(event.span?.startsAt ?? event.entry?.at ?? "");
	const end = Date.parse(event.span?.endsAt ?? event.entry?.endsAt ?? "");
	return start < to && (start >= from || end > from);
}

const clock = (iso: string) => {
	if (!partOf(iso)) return "";
	const date = new Date(iso);
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

/** The local calendar date of an instant, as `YYYY-MM-DD`, for telling a span's own day from the next. */
const localDate = (iso: string) => {
	const date = new Date(iso);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
};

const stepKind = (entry: MemoryEntry): StepKind => {
	if (entry.media.length || entry.kind === "photo") return "photo";
	if (entry.kind === "voice") return "recording";
	if (entry.kind === "ai") return "thought";
	return "talk";
};

function isQuote(text: string, entry?: MemoryEntry) {
	return entry?.quote && quoteText(text) === quoteText(entry.quote.text);
}

/** One entry inside a span, as a timed step: its pictures when it has them, otherwise the line it carries. */
function entryStep(entry: MemoryEntry): TimelineStep {
	const at = clock(entry.at);
	if (entry.media.length) {
		return {
			at,
			kind: "photo",
			text: entry.title,
			entryId: entry.id,
			entry,
			media: entry.media,
			...(entry.visibility === "secret" ? { secretMedia: true } : {}),
			photoCount: Math.max(entry.media.length, entry.mediaCount),
			...(entry.place ? { photoNote: entry.place } : {}),
		};
	}
	return {
		at,
		kind: stepKind(entry),
		text: entry.title,
		entryId: entry.id,
		entry,
		...(entry.text && !isQuote(entry.text, entry) ? { detail: entry.text } : {}),
	};
}

/**
 * A stay the organizer named is one span: one headline with both times, one grey line, then the
 * entries inside it as timed steps. A stay with no title keeps the old place line, so an older
 * account reads exactly as before.
 */
function stayEvent(stay: MemoryStay, now: number): TimelineEvent {
	const part = partOf(stay.startsAt);
	const endPart = stay.endsAt ? partOf(stay.endsAt) : part;
	const steps = stay.entries
		.slice()
		.sort((a, b) => timelineOrder(a.at) - timelineOrder(b.at))
		.map(entryStep);
	return {
		...(part ? { part } : {}),
		...(endPart && endPart !== part ? { endPart } : {}),
		headline: stay.title ?? stay.place,
		...(stay.entry ? { entry: stay.entry } : {}),
		...(stay.text && !isQuote(stay.text, stay.entry) ? { summary: stay.text } : {}),
		steps,
		...(Date.parse(stay.startsAt) > now ? { upcoming: true } : {}),
		...(stay.place ? { place: stay.place } : {}),
		span: {
			id: stay.id,
			startsAt: stay.startsAt,
			endsAt: stay.endsAt,
			...(stay.endsAt && localDate(stay.endsAt) !== localDate(stay.startsAt) ? { nextDay: true as const } : {}),
		},
	};
}

const isNamedStay = (stay: MemoryStay) => Boolean(stay.title?.trim());

/** What happened inside an entry: its pictures, or the line the organizer kept. A quiet line has no process. */
function stepsOf(entry: MemoryEntry): TimelineStep[] {
	const at = clock(entry.at);
	if (entry.media.length) {
		return [
			{
				at,
				kind: "photo",
				text: entry.text ?? "",
				media: entry.media,
				...(entry.visibility === "secret" ? { secretMedia: true } : {}),
				photoCount: Math.max(entry.media.length, entry.mediaCount),
				...(entry.place ? { photoNote: entry.place } : {}),
			},
		];
	}
	if (entry.size !== "line" && entry.text && !isQuote(entry.text, entry))
		return [{ at, kind: stepKind(entry), text: entry.text }];
	return [];
}

function eventOf(entry: MemoryEntry, now: number, place?: string): TimelineEvent {
	const part = partOf(entry.at);
	const endPart = entry.endsAt ? partOf(entry.endsAt) : part;
	return {
		...(part ? { part } : {}),
		...(endPart && endPart !== part ? { endPart } : {}),
		headline: entry.title,
		steps: stepsOf(entry),
		...(part && Date.parse(entry.at) > now ? { upcoming: true } : {}),
		...(place || entry.place ? { place: place ?? entry.place ?? "" } : {}),
		...(entry.quote ? { quote: entry.quote } : {}),
		...(entry.question ? { question: entry.question } : {}),
		entry,
	};
}

/**
 * The account's days as the page draws them: oldest day first, and inside a day oldest event first,
 * whatever order the server sent. A named stay becomes one span event; an unnamed stay keeps its
 * entries lifted out under the place they happened in.
 */
export function toTimelineDays(days: MemoryDay[], now: Date): TimelineDay[] {
	const at = now.getTime();
	return days
		.slice()
		.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
		.map((day) => {
			const events = day.blocks.flatMap((block) => {
				if (block.type === "entry") return [eventOf(block.entry, at)];
				const { stay } = block;
				return isNamedStay(stay) ? [stayEvent(stay, at)] : stay.entries.map((entry) => eventOf(entry, at, stay.place));
			});
			// Sort every span by its own start, even when it has no backing entry.
			const start = (event: TimelineEvent) => timelineOrder(event.span?.startsAt ?? event.entry?.at ?? "");
			events.sort((a, b) => start(a) - start(b));
			return {
				date: day.date,
				...dayContext(day.blocks),
				digestPath: day.digestPath,
				weekDigestPath: day.weekDigestPath ?? null,
				state: day.state,
				failure: day.failure,
				digest: day.digest,
				stays: day.blocks
					.flatMap((block) =>
						block.type === "stay" && !isNamedStay(block.stay)
							? [
									{
										id: block.stay.id,
										place: block.stay.place,
										area: block.stay.area,
										startsAt: block.stay.startsAt,
										endsAt: block.stay.endsAt,
									},
								]
							: [],
					)
					.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
				events,
			};
		});
}

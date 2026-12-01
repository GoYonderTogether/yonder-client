import type { MemoryDay, MemoryEntry, MemoryStay } from "@yonder/protocol";
import type { Sky } from "./timeline-sky.tsx";
import type { DayPart, StepKind, TimelineDay, TimelineEvent, TimelineStep } from "./timeline-types.ts";

/** The part of the day a moment falls in, by the device's clock: the same clock that files events into days. */
export function partOf(iso: string): DayPart {
	const hour = new Date(iso).getHours();
	if (hour < 5) return "predawn";
	if (hour < 8) return "dawn";
	if (hour < 11) return "morning";
	if (hour < 13) return "noon";
	if (hour < 17) return "afternoon";
	if (hour < 19) return "dusk";
	if (hour < 23) return "evening";
	return "night";
}

/** Which sky a part of the day sits under. A span takes the sky it starts in. */
export function skyOfPart(part: DayPart): Sky {
	if (part === "dawn") return "dawn";
	if (part === "dusk") return "dusk";
	if (part === "morning" || part === "noon" || part === "afternoon") return "day";
	return "night";
}

const clock = (iso: string) => {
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
		...(entry.text ? { detail: entry.text } : {}),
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
		.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
		.map(entryStep);
	return {
		part,
		...(endPart !== part ? { endPart } : {}),
		headline: stay.title ?? stay.place,
		...(stay.entry ? { entry: stay.entry } : {}),
		...(stay.text ? { summary: stay.text } : {}),
		steps,
		major: true,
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
	if (entry.size !== "line" && entry.text) return [{ at, kind: stepKind(entry), text: entry.text }];
	return [];
}

function eventOf(entry: MemoryEntry, now: number, place?: string): TimelineEvent {
	const part = partOf(entry.at);
	const endPart = entry.endsAt ? partOf(entry.endsAt) : part;
	return {
		part,
		...(endPart !== part ? { endPart } : {}),
		headline: entry.title,
		steps: stepsOf(entry),
		// A quote or an open question earns a card even on an entry the organizer called a line.
		major: entry.size !== "line" || Boolean(entry.quote) || Boolean(entry.question),
		...(Date.parse(entry.at) > now ? { upcoming: true } : {}),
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
			const items = day.blocks.flatMap((block) =>
				block.type === "entry"
					? [{ entry: block.entry, place: undefined as string | undefined }]
					: isNamedStay(block.stay)
						? []
						: block.stay.entries.map((entry) => ({ entry, place: block.stay.place })),
			);
			items.sort((a, b) => Date.parse(a.entry.at) - Date.parse(b.entry.at));
			// A span takes the moment it starts; entries at other times sort around it.
			const moments = day.blocks.flatMap((block) =>
				block.type === "stay" && isNamedStay(block.stay)
					? [{ key: Date.parse(block.stay.startsAt), event: stayEvent(block.stay, at) }]
					: [],
			);
			const events = items.map((item) => eventOf(item.entry, at, item.place));
			for (const moment of moments) {
				const where = events.findIndex((event) => Date.parse(event.entry?.at ?? "") > moment.key);
				events.splice(where === -1 ? events.length : where, 0, moment.event);
			}
			return {
				date: day.date,
				digestPath: day.digestPath,
				weekDigestPath: day.weekDigestPath ?? null,
				state: day.state,
				failure: day.failure,
				digest: day.digest,
				stays: day.blocks.flatMap((block) =>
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
				),
				events,
			};
		});
}

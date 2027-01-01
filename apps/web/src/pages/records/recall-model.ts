import { BRANDS, CUSTOM_RECORD_PRESETS, PlaceClusters } from "@yonder/protocol";
import type { TFunction } from "i18next";
import type { Location } from "react-router";
import { isLocalTaskId } from "../../lib/local-task-route.ts";
import { localDay } from "../items-format.ts";
import { isDateOnly, parseDay, timelineOrder } from "../memory/memory-format.ts";
import type { PersonalRecord, PersonalRecordKind } from "./records-api.ts";

export type OpenRecord = (record: PersonalRecord) => void;

function isRecordTaskId(id: string | undefined): id is string {
	return (
		typeof id === "string" && /^[\w-][\w.:-]*$/.test(id) && id !== "new" && id !== "scheduled" && !isLocalTaskId(id)
	);
}

// A record can mention a task without being that task. Only an explicit "View task"
// on the original may follow a secondary reference.
export function recordTaskLink(r: PersonalRecord, location: Location, explicit = false) {
	const id = r.itemId;
	if (!isRecordTaskId(id) || r.meetingId || r.path || !r.id) return;
	if (!explicit && (r.kind !== "item" || r.sourceMeetingId || r.attachments.length || r.url)) return;
	const { recordTag, recallTag } = location.state ?? {};
	return {
		to: `/tasks/${encodeURIComponent(id)}`,
		state: {
			fromRecord: r.id,
			...(explicit && { explicitRecordTask: true }),
			tabLocation: `${location.pathname}${location.search}${location.hash}`,
			recordParentState: {
				recordParent: true,
				recordOriginKey: location.key,
				...(recordTag && { recordTag }),
				...(recallTag && { recallTag }),
			},
		},
	};
}

export const modes = ["timeline", "media", "map", "topics", "files"] as const;
export const sources = [
	"note",
	"photo",
	"recording",
	"attachment",
	"file",
	"memory",
	"event",
	"item",
	"message",
	"place",
] as const satisfies readonly PersonalRecordKind[];
export const scales = ["year", "month", "week", "day"] as const;
export type Scale = (typeof scales)[number];
export const fileTypes = ["recent", "docs", "audio", "video", "image", "other", "links"] as const;
export type FileType = (typeof fileTypes)[number];

function isConnectorEvent(r: PersonalRecord) {
	return r.kind === "event" && r.id.startsWith("event:") && !!r.connector?.startsWith("custom:");
}

export function isConnectorThread(r: PersonalRecord): r is PersonalRecord & { connector: string; threadRef: string } {
	return isConnectorEvent(r) && !!r.threadRef;
}

function channelBrand(r: PersonalRecord) {
	return BRANDS.find((item) => item.id === r.recordSource?.brand);
}

export function channelName(r: PersonalRecord, locale: string) {
	return channelBrand(r)?.name[locale.startsWith("zh") ? "zh" : "en"] ?? r.recordSource?.name;
}

export function sourceLabel(r: PersonalRecord, t: TFunction, locale: string) {
	if (isConnectorEvent(r)) {
		const preset = r.recordSource?.preset;
		const name = channelName(r, locale);
		const kind =
			preset && Object.hasOwn(CUSTOM_RECORD_PRESETS, preset)
				? t(`recall.preset.${preset}`)
				: r.threadRef
					? t("recall.kind.message")
					: undefined;
		return [name, kind].filter(Boolean).join(" · ") || t("recall.connector");
	}
	switch (r.connector) {
		case "wechat-history":
			return t("recall.wechatHistory");
		case "ai-history":
			return t("recall.aiHistory");
		case "apple-mail":
			return t("recall.appleMail");
		case "apple-reminders":
			return t("recall.appleReminders");
		case "apple-calendar":
			return t("recall.appleCalendar");
		case "apple-notes":
			return t("recall.appleNotes");
		case "apple-voice-memos":
			return t("recall.appleVoice");
		case "apple-photos":
			return t("recall.applePhotos");
		case "android-photos":
			return t("recall.androidPhotos");
		default:
			return r.connector ? t("recall.connector") : t(`recall.kind.${r.kind}`);
	}
}

export function dayOf(iso: string) {
	return isDateOnly(iso) ? iso : localDay(new Date(iso));
}

/** Local days may last 23 or 25 hours. Keep bounds on calendar boundaries. */
export function dayBound(day: string, next = false) {
	const date = parseDay(day);
	if (next) date.setDate(date.getDate() + 1);
	return date.toISOString();
}

export function periodStart(day: string, scale: Scale) {
	if (scale === "year") return `${day.slice(0, 4)}-01-01`;
	if (scale === "month") return `${day.slice(0, 7)}-01`;
	if (scale === "day") return day;
	const start = parseDay(day);
	start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
	return localDay(start);
}

export function periodLabel(start: string, scale: Scale, locale: string) {
	const date = parseDay(start);
	if (scale === "day") return date.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric" });
	if (scale === "week") {
		const end = new Date(date);
		end.setDate(date.getDate() + 6);
		return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" }).formatRange(date, end);
	}
	return date.toLocaleDateString(locale, scale === "year" ? { year: "numeric" } : { year: "numeric", month: "long" });
}

export function periods(rows: PersonalRecord[], scale: Scale) {
	const groups = new Map<string, PersonalRecord[]>();
	const seen = new Set<string>();
	for (const r of rows) {
		if (seen.has(r.id)) continue;
		seen.add(r.id);
		const start = periodStart(dayOf(r.at), scale);
		const group = groups.get(start);
		if (group) group.push(r);
		else groups.set(start, [r]);
	}
	return Array.from(groups, ([start, records]) => ({ start, records })).sort((a, b) => b.start.localeCompare(a.start));
}

export function retainStep(r: PersonalRecord) {
	return (
		r.pinned || r.saved || r.kind === "note" || r.kind === "photo" || r.kind === "attachment" || r.kind === "recording"
	);
}

/** Always keep the two endpoints and every explicitly saved moment in context. */
export function foldSteps(records: PersonalRecord[], compact = false) {
	const head = compact ? 1 : 3;
	const tail = compact ? 1 : 2;
	const steps: Array<PersonalRecord | PersonalRecord[]> = [];
	let middle: PersonalRecord[] = [];
	function push() {
		if (middle.length > (compact ? 1 : 2)) steps.push(middle);
		else steps.push(...middle);
		middle = [];
	}
	records.forEach((r, i) => {
		if (i < head || i >= records.length - tail || retainStep(r)) {
			push();
			steps.push(r);
		} else middle.push(r);
	});
	push();
	return steps;
}

export function recordPhotos(record: PersonalRecord) {
	return record.attachments.filter((a) => a.kind === "image" && a.mimeType !== "image/svg+xml");
}

/** Imported photos sometimes have only an autogenerated filename or capture stamp. */
export function photoCount(record: PersonalRecord) {
	const images = recordPhotos(record);
	if (record.kind === "photo") return Math.max(1, images.length);
	if (record.kind === "note" && !record.text?.trim()) return images.length;
	return record.kind === "attachment" && images.length === record.attachments.length ? images.length : 0;
}

/** The files API returns the source day only for confirmed dated Apple
 * notes and voice memos. Timestamped files carry import time, not source time. */
function hasSourceDay(r: PersonalRecord) {
	return (
		r.kind === "file" &&
		(r.connector === "apple-notes" || r.connector === "apple-voice-memos") &&
		isDateOnly(r.at) &&
		localDay(parseDay(r.at)) === r.at &&
		!/(?:^|\/)_?index(?:\.md)?$/i.test(r.path ?? "")
	);
}

/** Only selected records and directly sourced experiences belong on the axis.
 * Ordinary chats, generated output and unsupported summaries remain searchable. */
function onAxis(r: PersonalRecord) {
	if (r.saved || r.pinned) return true;
	if (r.connector === "apple-calendar" && isDateOnly(r.at)) return false;
	return (
		r.kind === "note" ||
		r.kind === "recording" ||
		r.kind === "place" ||
		r.kind === "photo" ||
		r.kind === "event" ||
		hasSourceDay(r) ||
		(r.kind === "memory" && !!r.connector)
	);
}

export type Moment = {
	record: PersonalRecord;
	/** All photos stay independently addressable even when shown as one burst. */
	records: PersonalRecord[];
	recording?: PersonalRecord;
	until: string | undefined;
	during: boolean;
};
type Channel = { channel: string; moments: Moment[] };
export type Day = { date: string; moments: Moment[]; rows: (Moment | Channel)[]; archive: PersonalRecord[] };

/** Fold only the day display. The first (newest) occurrence fixes a channel's
 * position, while other scales and source actions still use the original moments. */
function dayRows(moments: Moment[]) {
	const rows: Day["rows"] = [];
	const positions = new Map<string, number>();
	for (const moment of moments) {
		const r = moment.record;
		const channel = isConnectorEvent(r) && (channelBrand(r)?.id ?? r.connector);
		if (!channel) {
			rows.push(moment);
			continue;
		}
		const index = positions.get(channel) ?? rows.length;
		const row = rows[index];
		if (!row) {
			positions.set(channel, index);
			rows.push(moment);
		} else if ("channel" in row) row.moments.push(moment);
		else rows[index] = { channel, moments: [row, moment] };
	}
	return rows;
}

function endInstant(r: PersonalRecord) {
	if (isDateOnly(r.at)) return;
	const start = Date.parse(r.at);
	if (r.endsAt && !isDateOnly(r.endsAt) && Date.parse(r.endsAt) > start) return r.endsAt;
	// A recording's elapsed audio duration may exclude pauses, so never
	// manufacture a wall-clock end from it.
}

function sameBurst(moment: Moment, r: PersonalRecord) {
	const head = moment.record;
	const last = moment.records.at(-1);
	if (
		!last ||
		r.kind !== "photo" ||
		head.kind !== "photo" ||
		r.connector !== head.connector ||
		head.saved ||
		head.pinned ||
		r.saved ||
		r.pinned ||
		isDateOnly(r.at) ||
		isDateOnly(head.at) ||
		head.text ||
		r.text ||
		r.place !== head.place ||
		!recordPhotos(r).length ||
		!recordPhotos(head).length
	)
		return false;
	if (Date.parse(r.at) - Date.parse(last.at) > 5 * 60_000 || Date.parse(r.at) - Date.parse(head.at) > 15 * 60_000)
		return false;
	if (head.location && r.location) {
		const area = new PlaceClusters();
		return area.add(head.location.lat, head.location.lng) === 0 && area.add(r.location.lat, r.location.lng) === 0;
	}
	return !head.location && !r.location;
}

function evidenceKey(r: PersonalRecord) {
	if (r.meetingId) return `recording:${r.meetingId}`;

	if (r.messageId && r.conversationId) return `message:${r.conversationId}:${r.messageId}`;
	if (r.path) return `path:${r.path}`;
	// A conversation is not an event. Only deduplicate identical projections
	// from the same thread and interval, never two nearby distinct messages.
	if (r.threadRef && r.connector && !isDateOnly(r.at))
		return JSON.stringify([r.connector, r.threadRef, r.at, r.endsAt, r.title, r.text]);
	if (r.entryId) return `entry:${r.entryId}`;
}

/** All scales derive from this pass. Deduplication is local to the visible
 * collection and never discards originals from the day disclosure. */
export function timelineDays(records: PersonalRecord[], searching = false) {
	const days: Day[] = [];
	const otherDays: Day[] = [];
	for (const { start: date, records: rows } of periods(records, "day")) {
		rows.sort((a, b) => timelineOrder(a.at) - timelineOrder(b.at));
		const day: Day = { date, moments: [], rows: [], archive: [] };
		const sources = new Set(
			rows.flatMap((r) => {
				const key = (r.saved || r.pinned) && evidenceKey(r);
				return key ? [key] : [];
			}),
		);

		const selectedPhotos = new Set(
			rows
				.filter((r) => r.saved || r.pinned || (onAxis(r) && r.kind !== "photo"))
				.flatMap((r) => recordPhotos(r).map((a) => a.id)),
		);

		for (const r of rows) {
			if (!searching) {
				const key = evidenceKey(r);
				const duplicatePhoto =
					r.kind === "photo" && r.attachments.length > 0 && r.attachments.every((a) => selectedPhotos.has(a.id));
				if (!onAxis(r) || (!r.saved && !r.pinned && ((key && sources.has(key)) || duplicatePhoto))) {
					day.archive.push(r);
					continue;
				}
				if (key) sources.add(key);
				if (r.kind === "photo") for (const a of r.attachments) selectedPhotos.add(a.id);
				const previous = day.moments.at(-1);
				if (previous && sameBurst(previous, r)) {
					previous.records.push(r);
					previous.until = r.at;
					continue;
				}
			}
			day.moments.push({ record: r, records: [r], until: endInstant(r), during: false });
		}
		if (!searching) {
			// A connector narrative with its own evidence can also cite the audio.
			// Let the experience lead and retain the exact player and its own times.
			const recordings = new Map(
				day.moments.flatMap(({ record: r }) =>
					r.kind === "recording" && r.meetingId ? [[r.meetingId, r] as const] : [],
				),
			);
			const paired = new Set<string>();
			for (const moment of day.moments) {
				const r = moment.record;
				if (!r.connector || !r.sourceMeetingId || (r.kind !== "memory" && r.kind !== "event")) continue;
				const recording = recordings.get(r.sourceMeetingId);
				if (recording && !paired.has(recording.id)) {
					moment.recording = recording;
					paired.add(recording.id);
				}
			}
			if (paired.size) day.moments = day.moments.filter((m) => !paired.has(m.record.id));
			let until = Number.NEGATIVE_INFINITY;
			for (const m of day.moments) {
				m.during = !isDateOnly(m.record.at) && Date.parse(m.record.at) < until;
				if (m.until && m.record.connector !== "apple-calendar") until = Math.max(until, Date.parse(m.until));
			}
		}
		// Build bursts and overlaps forwards. Reverse only the presentation of
		// their start times, never the shots or endpoints inside a burst.
		day.moments.sort((a, b) => timelineOrder(b.record.at) - timelineOrder(a.record.at));
		day.rows = searching ? day.moments : dayRows(day.moments);
		day.archive.sort((a, b) => timelineOrder(b.at) - timelineOrder(a.at));
		(day.moments.length ? days : otherDays).push(day);
	}
	return { days, otherDays };
}

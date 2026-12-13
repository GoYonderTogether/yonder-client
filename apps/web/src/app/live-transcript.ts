import { meetingTranscriptParagraphs, parseMeetingTranscript } from "@yonder/protocol";
import type { MeetingPhoto } from "../lib/meeting-photos.ts";

type TurnTiming = { startMs: number; endMs: number; speaker?: { batch: string; number: string } };
type LiveTranscriptEntry = { kind: "speech"; index: number; text: string; timing?: TurnTiming };
type TimelineEntry = (LiveTranscriptEntry & { turns?: LiveTranscriptEntry[] }) | { kind: "photo"; photo: MeetingPhoto };

/**
 * A photo, video clip or chat line placed on the recording by server time, whatever device produced
 * it. `atMs` is milliseconds from the recording's server start, the same axis the transcript times
 * use, so one sort orders everything.
 */
export type LiveTimelineItem =
	| { kind: "photo"; id: string; atMs: number; sourceId?: string; photo?: MeetingPhoto; sentToBot?: boolean }
	| { kind: "clip"; meetingId?: string; id: string; atMs: number; durationMs: number; sourceId: string }
	| { kind: "note"; id: string; atMs: number; text: string }
	| {
			kind: "message";
			id: string;
			atMs: number;
			sender: "owner" | "bot";
			text: string;
			messageId: string;
	  };

/** A merged timeline row: one paragraph of speech, or one item from another source. */
export type RecordingRow =
	| (LiveTranscriptEntry & { kind: "speech"; turns?: LiveTranscriptEntry[] })
	| { kind: "photo"; item: Extract<LiveTimelineItem, { kind: "photo" }> }
	| { kind: "clip"; item: Extract<LiveTimelineItem, { kind: "clip" }> }
	| { kind: "note"; item: Extract<LiveTimelineItem, { kind: "note" }> }
	| { kind: "message"; item: Extract<LiveTimelineItem, { kind: "message" }> };

/**
 * The live page shows the shared reading format (`@yonder/protocol`): sentences are split by
 * `parseMeetingTranscript`, and the paragraph rule lives there too, so the Bot's `meeting_view`
 * reads the same paragraphs. The rule used to be defined here; it is not duplicated again. A
 * sentence with no trustworthy time is still shown, with no time attached.
 */
export function liveTranscriptEntries(transcript: string): LiveTranscriptEntry[] {
	return parseMeetingTranscript(transcript).map((sentence, index) => {
		const timed = sentence.startMs !== null && sentence.endMs !== null;
		return {
			kind: "speech" as const,
			index,
			text: sentence.text,
			...(timed
				? {
						timing: {
							startMs: sentence.startMs as number,
							endMs: sentence.endMs as number,
							...(sentence.speaker ? { speaker: sentence.speaker } : {}),
						},
					}
				: {}),
		};
	});
}

/** Whether the shared rule puts these two sentences in one paragraph. */
function mergesIntoOneParagraph(previous: LiveTranscriptEntry, entry: LiveTranscriptEntry) {
	if (!previous.timing || !entry.timing) return false;
	const sentence = (item: LiveTranscriptEntry) => ({
		startMs: item.timing?.startMs ?? null,
		endMs: item.timing?.endMs ?? null,
		speaker: item.timing?.speaker ?? null,
		text: item.text,
	});
	return meetingTranscriptParagraphs([sentence(previous), sentence(entry)]).length === 1;
}

/**
 * Place photos (and, in the recording-scene previews, clips and chat lines) at the next known speech
 * boundary, never splitting a turn or dating an untimed paragraph: an item due before a sentence
 * also breaks the paragraph there, because the previous speech and this one are no longer adjacent
 * on screen. Everything is ordered by the same server clock (DESIGN 3.2), so a photo from a phone
 * lands where it was taken, not where the laptop's transcript had got to.
 */
export function liveRecordingTimeline(transcript: LiveTranscriptEntry[], photos: MeetingPhoto[]): TimelineEntry[] {
	const shots = [...photos].sort((a, b) => a.elapsedMs - b.elapsedMs);
	const timeline: TimelineEntry[] = [];
	let offset = 0;
	let previous: TimelineEntry | undefined;
	for (const entry of transcript) {
		const { timing } = entry;
		let flushed = false;
		while (timing && shots[offset] && (shots[offset] as MeetingPhoto).elapsedMs <= timing.startMs) {
			timeline.push({ kind: "photo", photo: shots[offset++] as MeetingPhoto });
			flushed = true;
		}
		if (flushed) previous = undefined;
		if (previous?.kind === "speech" && mergesIntoOneParagraph(previous, entry) && previous.timing && timing) {
			const merged: TimelineEntry = {
				...previous,
				text: `${previous.text} ${entry.text}`,
				turns: [...(previous.turns ?? [previous]), entry],
				timing: { ...previous.timing, endMs: timing.endMs },
			};
			timeline[timeline.length - 1] = merged;
			previous = merged;
			continue;
		}
		timeline.push(entry);
		previous = entry;
	}
	for (const photo of shots.slice(offset)) timeline.push({ kind: "photo", photo });
	return timeline;
}

/**
 * The multi-source timeline (DESIGN 3.2): transcript paragraphs, photos, video clips and the chat
 * lines sent while recording, all placed by server time on one axis. Speech keeps its own paragraph
 * merge; the other items sit at their exact time and break a paragraph where they land. Ties keep a
 * stable order — speech first, then photos, clips, and chat — so a fixed rehearsal always draws the
 * same picture.
 */
export function liveRecordingRows(
	transcript: LiveTranscriptEntry[],
	items: readonly LiveTimelineItem[],
): RecordingRow[] {
	const rows: RecordingRow[] = [];
	const ordered = [...items]
		.filter((item) => (item.kind === "photo" && item.photo) || item.kind !== "photo")
		.sort((a, b) => a.atMs - b.atMs || kindRank(a.kind) - kindRank(b.kind));
	let index = 0;
	let previous: RecordingRow | undefined;
	const flushUntil = (time: number) => {
		// Strictly before the sentence: an item stamped at the same millisecond reads as following the
		// speech it accompanies, so a fixed rehearsal draws one picture.
		while (ordered[index] && (ordered[index] as LiveTimelineItem).atMs < time) {
			rows.push(itemRow(ordered[index] as LiveTimelineItem));
			index++;
			previous = undefined;
		}
	};
	for (const entry of transcript) {
		const { timing } = entry;
		if (timing) flushUntil(timing.startMs);
		if (!timing) {
			rows.push(entry);
			previous = undefined;
			continue;
		}
		if (previous?.kind === "speech" && previous.timing && mergesIntoOneParagraph(previous, entry)) {
			const merged: RecordingRow = {
				...previous,
				text: `${previous.text} ${entry.text}`,
				turns: [...(previous.turns ?? [previous]), entry],
				timing: { ...previous.timing, endMs: timing.endMs },
			};
			rows[rows.length - 1] = merged;
			previous = merged;
			continue;
		}
		rows.push(entry);
		previous = entry;
	}
	for (const item of ordered.slice(index)) rows.push(itemRow(item));
	return rows;
}

function kindRank(kind: LiveTimelineItem["kind"]) {
	return kind === "clip" ? 1 : kind === "message" ? 2 : 0;
}

function itemRow(item: LiveTimelineItem): RecordingRow {
	if (item.kind === "photo") return { kind: "photo", item };
	if (item.kind === "clip") return { kind: "clip", item };
	if (item.kind === "note") return { kind: "note", item };
	return { kind: "message", item };
}

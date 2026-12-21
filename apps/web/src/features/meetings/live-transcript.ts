import { meetingTranscriptParagraphs, parseMeetingTranscript } from "@yonder/protocol";
import type { MeetingPhoto } from "../../lib/meeting-photos.ts";

type TurnTiming = { startMs: number; endMs: number; speaker?: { batch: string; number: string } };
type LiveTranscriptEntry = { kind: "speech"; index: number; text: string; timing?: TurnTiming };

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
 * Merged timeline rows ordered by server time (DESIGN 3.2). When `items` is non-empty, it runs in
 * multi-source mode with transcript paragraphs, photos, clips, notes and chat lines — items at the
 * exact same millisecond as a sentence follow it (`<`). When `items` is empty, it falls back to
 * single-source `photos`, where a photo stamped at a sentence's start millisecond stays before it
 * (`<=`). Speech keeps its paragraph merge unless an item lands between two sentences; untimed
 * sentences stay in place with no time attached.
 */
export function liveRecordingRows(
	transcript: LiveTranscriptEntry[],
	items: readonly LiveTimelineItem[],
	photos: readonly MeetingPhoto[] = [],
): RecordingRow[] {
	const rows: RecordingRow[] = [];
	const multiSource = items.length > 0;
	const ordered: LiveTimelineItem[] = multiSource
		? items.filter((item) => item.kind !== "photo" || item.photo)
		: photos.map((photo) => ({ kind: "photo", id: photo.id, atMs: photo.elapsedMs, photo }));
	ordered.sort((a, b) => a.atMs - b.atMs || kindRank(a.kind) - kindRank(b.kind));
	let index = 0;
	for (const entry of transcript) {
		const { timing } = entry;
		while (timing) {
			const item = ordered[index];
			if (!item || !(multiSource ? item.atMs < timing.startMs : item.atMs <= timing.startMs)) break;
			rows.push(itemRow(item));
			index++;
		}
		const previous = rows.at(-1);
		if (timing && previous?.kind === "speech" && previous.timing && mergesIntoOneParagraph(previous, entry)) {
			rows[rows.length - 1] = {
				...previous,
				text: `${previous.text} ${entry.text}`,
				turns: [...(previous.turns ?? [previous]), entry],
				timing: { ...previous.timing, endMs: timing.endMs },
			};
		} else rows.push(entry);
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

/**
 * The account's recording in progress is one object the live scene panel reads
 * (`GET /v1/meetings/live/current`). The realtime events of DESIGN 4.2 carry partial views of it —
 * a state change, the new source list, or one new item — so they patch the cached scene in place
 * instead of invalidating it and waiting for a poll: a pause on one device has to show on another
 * within a second. These are the only writers of that shape; the reader hook fetches it once and
 * relies on the events from then on.
 */
import type { QueryClient } from "@tanstack/react-query";
import type {
	MeetingLiveCaptionChanged,
	MeetingLiveCurrent,
	MeetingLiveItem,
	MeetingLiveStateChanged,
} from "@yonder/protocol";
import { keys } from "../query/keys.ts";

const TIMESTAMP = String.raw`\d{2}:[0-5]\d:[0-5]\d\.\d{3}`;
const SENTENCE = new RegExp(
	String.raw`^(${TIMESTAMP})–(${TIMESTAMP}) (?:归属待确认|第([1-9]\d*)段说话人(\d{1,3}))：(.*)$`,
	"u",
);

/** The stored transcript form: one line per recognized sentence with millisecond times. */
function formatTranscriptSentence(startMs: number, endMs: number, text: string) {
	const stamp = (ms: number) => new Date(Math.max(0, ms)).toISOString().slice(11, 23);
	const end = Math.max(startMs, endMs);
	return `${stamp(startMs)}–${stamp(end)} 归属待确认：${text}`;
}

/** Parse the persisted timestamp to recover an omitted end time. */
function elapsedMs(value: string) {
	const [hours, minutes, seconds, milliseconds] = value.split(/[:.]/).map(Number) as [number, number, number, number];
	return ((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds;
}

/** The last timed sentence's end, so a segment that arrives without an end time still gets one. */
function lastSentenceEnd(transcript: string): number {
	let end = 0;
	for (const line of transcript.split(/\r?\n/)) {
		const match = SENTENCE.exec(line);
		if (match?.[2]) end = Math.max(end, elapsedMs(match[2]));
	}
	return end;
}

/** Merge a new photo or clip into a list by id, keeping server order; a repeat replaces in place. */
function upsertById<T extends { id: string; serverAtMs: number }>(items: T[], item: T): T[] {
	if (items.some((existing) => existing.id === item.id))
		return items.map((existing) => (existing.id === item.id ? item : existing));
	return [...items, item].sort((a, b) => a.serverAtMs - b.serverAtMs);
}

/**
 * Apply one `meeting.live.item` to a scene. The event carries the same item shape for photos, clips
 * and transcript segments, so a photo or clip lands on the timeline and a transcript segment is
 * appended to the stored transcript the panel reads.
 */
export function applyLiveItem(scene: MeetingLiveCurrent, item: MeetingLiveItem): MeetingLiveCurrent {
	switch (item.kind) {
		case "photo": {
			const { kind: _kind, ...photo } = item;
			return { ...scene, photos: upsertById(scene.photos, photo) };
		}
		case "clip":
			return { ...scene, clips: upsertById(scene.clips, item.clip) };
		case "note":
			return { ...scene, notes: upsertById(scene.notes ?? [], item.note) };
		case "transcript": {
			const { captionId, startMs, endMs, text } = item;
			const { transcript, recentCaptionIds = [] } = scene;
			// Snapshots may already include this sentence with different speaker formatting.
			if (captionId && recentCaptionIds.includes(captionId)) return scene;
			const sentence = formatTranscriptSentence(startMs, endMs || startMs || lastSentenceEnd(transcript), text);
			if (!captionId && transcript.split("\n").includes(sentence)) return scene;
			return {
				...scene,
				transcript: transcript ? `${transcript}\n${sentence}` : sentence,
				...(captionId && { recentCaptionIds: [...recentCaptionIds, captionId].slice(-64) }),
			};
		}
	}
}

function patchScene(
	client: QueryClient,
	meetingId: string,
	patch: (scene: MeetingLiveCurrent) => MeetingLiveCurrent | null,
) {
	client.setQueryData<MeetingLiveCurrent | null>(keys.meetings.liveScene(), (scene) =>
		scene && scene.meetingId === meetingId ? patch(scene) : (scene ?? null),
	);
}

/** `meeting.live.state`: the capture state and the device that paused or ended it. */
export function applyLiveState(client: QueryClient, update: MeetingLiveStateChanged & { at?: string }) {
	patchScene(client, update.meetingId, (scene) =>
		update.captureState === "ended"
			? null
			: {
					...scene,
					captureState: update.captureState,
					pausedBy: update.pausedBy,
					endedBy: update.endedBy,
					captureInterrupted: update.captureInterrupted ?? false,
					...(update.captureConfirmedAt !== undefined
						? {
								captureConfirmedAt: update.captureConfirmedAt,
								serverAtMs: update.at ? Date.parse(update.at) : update.captureConfirmedAt,
							}
						: {}),
				},
	);
}

/** `meeting.live.source`: the whole source list, so devices that joined, changed role or left align. */
export function applyLiveSources(
	client: QueryClient,
	update: { meetingId: string; sources: MeetingLiveCurrent["sources"] },
) {
	patchScene(client, update.meetingId, (scene) => ({ ...scene, sources: update.sources }));
}

/** `meeting.live.item`: one new photo, clip or transcript segment on a running recording. */
export function applyLiveItemAdded(client: QueryClient, update: { meetingId: string; item: MeetingLiveItem }) {
	patchScene(client, update.meetingId, (scene) => applyLiveItem(scene, update.item));
}

export function applyLiveCaption(client: QueryClient, update: MeetingLiveCaptionChanged) {
	patchScene(client, update.meetingId, (scene) => {
		const previous = scene.captions ?? [];
		// A sentence can still be settling when the next one starts on the same track.
		const index = previous.findIndex(
			(caption) =>
				caption.sourceId === update.sourceId &&
				caption.streamId === update.streamId &&
				caption.sentenceId === update.sentenceId,
		);
		if (index < 0) return update.final ? scene : { ...scene, captions: [...previous, update] };
		const captions = previous.slice();
		if (update.final) captions.splice(index, 1);
		else captions[index] = update;
		return { ...scene, captions };
	});
}

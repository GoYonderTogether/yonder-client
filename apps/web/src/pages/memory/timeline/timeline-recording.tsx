import {
	formatMeetingTime,
	type MeetingRecord,
	type MeetingTranscriptSentence,
	meetingTranscriptParagraphs,
} from "@yonder/protocol";
import { meetingAccessLost, useMeeting, usePerson } from "@yonder/ui-data";
import { useMemo, useRef } from "react";
import { recordingSentenceHash } from "../../../app/product-links.ts";
import { MeetingAudio, type MeetingAudioControls } from "../../item-meeting-audio.tsx";
import { legacyPrimary, primarySentences, recordingSentence, recordingSentences } from "../../recording-sentence.ts";

function recordingExcerpts(record: MeetingRecord) {
	const sentences = recordingSentences(record);
	const byTime = new Map<number, MeetingTranscriptSentence[]>();
	for (const sentence of sentences) {
		if (sentence.startMs === null) continue;
		const group = byTime.get(sentence.startMs) ?? [];
		group.push(sentence);
		byTime.set(sentence.startMs, group);
	}
	const primary = new Set(primarySentences(record).map((s) => `${s.startMs}:${s.text}`));
	return meetingTranscriptParagraphs(sentences)
		.filter((p) => p.startMs !== null)
		.slice(0, 3)
		.map((p) => ({
			...p,
			occurrence: p.startMs !== null && p.sentences[0] ? byTime.get(p.startMs)?.indexOf(p.sentences[0]) : 0,
			playable: p.sentences.every(
				(s) =>
					s.startMs !== null &&
					recordingSentence(byTime.get(s.startMs) ?? [], s.startMs, recordingSentenceHash(s.text)) === s &&
					(primary.has(`${s.startMs}:${s.text}`) || legacyPrimary(record, s)),
			),
		}));
}

/** Load recording metadata only when the detail opens. The player requests audio on play. */
export function TimelineRecording({ id }: { id: string }) {
	const { data, error, isFetchedAfterMount, isError } = useMeeting(id);
	const owner = usePerson()?.id;
	const audio = useRef<MeetingAudioControls>(null);
	const record = data && owner && isFetchedAfterMount && !isError && !meetingAccessLost(error) ? data : null;
	const excerpts = useMemo(() => (record ? recordingExcerpts(record) : []), [record]);
	if (!record || !owner || !record.segments.some((s) => s.durationMs > 0)) return null;
	return (
		<div className="memory-recording">
			<MeetingAudio ref={audio} meeting={record} ownerId={owner} />
			{excerpts.map(({ startMs, text, playable, occurrence }) =>
				startMs !== null ? (
					<button
						key={`${startMs}-${text}-${occurrence}`}
						className="disabled:pointer-events-none disabled:[&_time]:text-inherit!"
						disabled={!playable || (record.audioRetained === false && record.mediaRetention !== "expired")}
						type="button"
						onClick={() => audio.current?.seekTo(startMs)}
					>
						<time>{formatMeetingTime(startMs)}</time>
						<span>{text}</span>
					</button>
				) : null,
			)}
		</div>
	);
}

import { formatMeetingTime, meetingTranscriptParagraphs, parseMeetingTranscript } from "@yonder/protocol";
import { meetingAccessLost, useMeeting, usePerson } from "@yonder/ui-data";
import { useRef } from "react";
import { MeetingAudio, type MeetingAudioControls } from "../../item-meeting-audio.tsx";

/** Load recording metadata only when the detail opens. The player requests audio on play. */
export function TimelineRecording({ id }: { id: string }) {
	const { data, error } = useMeeting(id);
	const owner = usePerson()?.id;
	const audio = useRef<MeetingAudioControls>(null);
	if (!data || !owner || meetingAccessLost(error) || !data.segments.some((s) => s.durationMs > 0)) return null;
	const excerpts = meetingTranscriptParagraphs(parseMeetingTranscript(data.transcript))
		.filter((p) => p.startMs !== null)
		.slice(0, 3);
	return (
		<div className="memory-recording">
			<MeetingAudio ref={audio} meeting={data} ownerId={owner} />
			{excerpts.map(({ startMs, text }) =>
				startMs !== null ? (
					<button key={`${startMs}-${text}`} type="button" onClick={() => audio.current?.seekTo(startMs)}>
						<time>{formatMeetingTime(startMs)}</time>
						<span>{text}</span>
					</button>
				) : null,
			)}
		</div>
	);
}

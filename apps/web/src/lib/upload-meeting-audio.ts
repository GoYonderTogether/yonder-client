import type { createEndpoints } from "@yonder/api-client";
import { type MeetingRecording, meetingUploadReady } from "../features/meetings/index.ts";

export async function uploadMeetingAudio(
	api: Pick<ReturnType<typeof createEndpoints>, "createMeeting" | "uploadMeetingSegment" | "processMeeting">,
	recording: MeetingRecording,
	conversationId: string,
	read: (id: string, index: number) => Promise<Uint8Array>,
	assertOwner: () => void,
	signal?: AbortSignal,
) {
	function assertCurrent() {
		signal?.throwIfAborted();
		assertOwner();
	}
	const { state, endedAt, id, title, startedAt, segments } = recording;
	if (
		recording.backup ||
		state === "recording" ||
		endedAt === null ||
		!Number.isFinite(endedAt) ||
		!meetingUploadReady(recording, Date.now())
	)
		throw new Error("audio_unavailable");
	assertCurrent();
	const meeting = await api.createMeeting(
		{
			clientRecordingId: id,
			conversationId,
			title,
			...(recording.separateSpeakers ? { separateSpeakers: true } : {}),
			startedAt,
			endedAt,
			state,
			segments,
		},
		signal,
	);
	assertCurrent();
	if (meeting.status !== "uploading") return meeting;
	for (const segment of meeting.segments) {
		if (segment.uploaded) continue;
		assertCurrent();
		const bytes = await read(id, segment.index);
		assertCurrent();
		const timeout =
			typeof AbortSignal.timeout === "function" && typeof AbortSignal.any === "function"
				? AbortSignal.timeout(120_000)
				: undefined;
		const receipt = await api.uploadMeetingSegment(
			meeting.id,
			segment.index,
			new Blob([new Uint8Array(bytes)], { type: "audio/wav" }),
			timeout && signal ? AbortSignal.any([signal, timeout]) : (timeout ?? signal),
			{ background: true },
		);
		assertCurrent();
		if (receipt.id !== meeting.id || !receipt.segments.some((s) => s.index === segment.index && s.uploaded))
			throw new Error("unacknowledged_meeting_segment");
	}
	assertCurrent();
	const submitted = await api.processMeeting(meeting.id, signal);
	assertCurrent();
	return submitted;
}

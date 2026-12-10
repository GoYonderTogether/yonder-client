import type { createEndpoints } from "@yonder/api-client";
import type { LiveMeetingCaptureState, LiveMeetingProgress } from "@yonder/protocol";
import {
	MEETING_MAX_DURATION_MS,
	MEETING_MAX_SEGMENTS,
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecording,
	meetingUploadReady,
} from "../features/meetings/index.ts";

import { normalizeRecordingLocality } from "./recording-locality.ts";

type LiveApi = Pick<
	ReturnType<typeof createEndpoints>,
	"startLiveMeeting" | "liveMeeting" | "checkpointLiveMeeting" | "uploadLiveMeetingSegment" | "finalizeLiveMeeting"
>;

const HEARTBEAT_MS = 60_000;

function readyToSeal(recording: MeetingRecording, now: number, photoCount: number) {
	return (
		meetingUploadReady(recording, now) ||
		(!recording.segments.length &&
			photoCount > 0 &&
			recording.endedAt !== null &&
			(recording.state === "ended" ||
				(recording.state === "interrupted" && now >= recording.endedAt + MEETING_RESUME_WINDOW_MS)))
	);
}

export function shouldSyncMeeting(recording: MeetingRecording, now: number, photoCount = 0): boolean {
	return Boolean(
		recording.conversationId &&
			recording.transportMode &&
			!recording.backup &&
			((recording.transportMode === "live" &&
				(recording.segments.length || (recording.state === "recording" && recording.durationMs > 0))) ||
				readyToSeal(recording, now, photoCount)),
	);
}

/** Old native recorders could save more audio than this meeting can accept. Keep those files locally. */
function uploadableSegmentCount(segments: MeetingRecording["segments"]): number {
	let duration = 0;
	for (const [index, segment] of segments.entries()) {
		duration += segment.durationMs;
		if (index === MEETING_MAX_SEGMENTS || duration > MEETING_MAX_DURATION_MS) return index;
	}
	return segments.length;
}

export async function syncMeetingLive({
	api,
	recording,
	meetingId,
	captureState,
	previewChoice,
	notifyInterruption,
	localPhotoCount = 0,
	locality,
	readAudio,
	awaitPreviewClose,
	drainPhotos,
	signal,
	assertOwner,
	onProgress,
}: {
	api: LiveApi;
	recording: MeetingRecording;
	meetingId?: string | undefined;
	captureState?: LiveMeetingCaptureState | undefined;
	previewChoice?: () => boolean | undefined;
	notifyInterruption?: boolean;
	localPhotoCount?: number;
	locality?: string;
	readAudio: (recordingId: string, index: number) => Promise<Uint8Array>;
	awaitPreviewClose?: () => Promise<unknown> | undefined;
	drainPhotos: (meetingId: string) => Promise<number>;
	signal: AbortSignal;
	assertOwner: () => void;
	onProgress: (progress: LiveMeetingProgress) => void;
}): Promise<boolean> {
	function assertCurrent() {
		signal.throwIfAborted();
		assertOwner();
	}
	const { id, conversationId, segments, startedAt, title, transportMode } = recording;
	if (!conversationId || !transportMode || !shouldSyncMeeting(recording, Date.now(), localPhotoCount)) return false;
	assertCurrent();
	const initialPreview = previewChoice?.();
	let status = meetingId
		? await api.liveMeeting(meetingId, signal)
		: await api.startLiveMeeting(
				{
					clientRecordingId: id,
					conversationId,
					startedAt,
					title,
					transportMode,
					...(initialPreview !== undefined ? { previewEnabled: initialPreview } : {}),
				},
				signal,
			);
	const verifiedId = meetingId ?? status.meetingId;
	function observe() {
		assertCurrent();
		if (
			!verifiedId ||
			status.meetingId !== verifiedId ||
			!Number.isSafeInteger(status.nextSegmentIndex) ||
			status.nextSegmentIndex < 0
		)
			throw new Error("invalid_live_cursor");
		onProgress(status);
	}
	async function reconcileCapture(syncCaptureState: boolean) {
		if (recording.transportMode !== "live" || !status.recording || status.captureState === "ended") return;
		const nextState = (syncCaptureState ? captureState : undefined) ?? status.captureState;
		const desiredPreview = previewChoice?.();
		const updatePreview =
			typeof status.previewEnabled === "boolean" && desiredPreview !== status.previewEnabled
				? desiredPreview
				: undefined;
		const keepAlive =
			syncCaptureState && recording.state === "recording" && Date.now() - status.lastClientSeenAt >= HEARTBEAT_MS;
		if (nextState === status.captureState && updatePreview === undefined && !keepAlive) return;
		if ((nextState !== status.captureState && nextState !== "recording") || updatePreview === false) {
			await awaitPreviewClose?.();
		}
		assertCurrent();
		status = await api.checkpointLiveMeeting(verifiedId, nextState, signal, updatePreview);
		observe();
	}
	observe();
	const segmentCount = Math.max(uploadableSegmentCount(segments), status.nextSegmentIndex);
	const endReady = () =>
		readyToSeal(recording, Date.now(), localPhotoCount) &&
		status.nextSegmentIndex === segmentCount &&
		segmentCount <= segments.length;
	// A previous seal may have succeeded even if its response was lost or another device ended it.
	if (!status.recording) return readyToSeal(recording, Date.now(), localPhotoCount);
	if (recording.transportMode === "live") {
		if (notifyInterruption && status.captureState !== "interrupted") {
			await awaitPreviewClose?.();
			assertCurrent();
			status = await api.checkpointLiveMeeting(verifiedId, "interrupted", signal);
			observe();
		}
		await reconcileCapture(true);
	}

	// Bound each pass so a long offline backlog cannot monopolize a running recording.
	for (let sent = 0; sent < 4 && status.nextSegmentIndex < segmentCount; sent++) {
		const index = status.nextSegmentIndex;
		if (segments[index]?.index !== index) throw new Error("missing_local_recording_segment");
		assertCurrent();
		const bytes = await readAudio(id, index);
		await reconcileCapture(false);
		if (!status.recording) return readyToSeal(recording, Date.now(), localPhotoCount);
		assertCurrent();
		status = await api.uploadLiveMeetingSegment(verifiedId, index, new Blob([new Uint8Array(bytes)]), signal);
		observe();
		if (status.nextSegmentIndex <= index) throw new Error("unacknowledged_live_segment");
		if (!status.recording) return readyToSeal(recording, Date.now(), localPhotoCount);
	}
	const { endedAt, state } = recording;
	if (!endReady() || endedAt === null || state === "recording") return false;
	assertCurrent();
	const photoCount = await drainPhotos(verifiedId);
	if (!segmentCount && !photoCount) return false;
	await awaitPreviewClose?.();
	assertCurrent();
	const label = normalizeRecordingLocality(locality);
	await api.finalizeLiveMeeting(
		verifiedId,
		{ endedAt, state, segmentCount, photoCount, ...(label ? { locality: label } : {}) },
		signal,
	);
	assertCurrent();
	return true;
}

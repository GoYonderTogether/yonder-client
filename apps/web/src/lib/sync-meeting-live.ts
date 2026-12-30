import type { createEndpoints } from "@yonder/api-client";
import type { LiveMeetingCaptureState, LiveMeetingProgress } from "@yonder/protocol";
import {
	MEETING_MAX_DURATION_MS,
	MEETING_MAX_SEGMENTS,
	MEETING_RESUME_WINDOW_MS,
	type MeetingRecorderState,
	type MeetingRecording,
	meetingUploadReady,
} from "../features/meetings/index.ts";

import { normalizeRecordingLocality } from "./recording-locality.ts";

type LiveApi = Pick<
	ReturnType<typeof createEndpoints>,
	"startLiveMeeting" | "liveMeeting" | "checkpointLiveMeeting" | "uploadLiveMeetingSegment" | "finalizeLiveMeeting"
>;

const HEARTBEAT_MS = 60_000;

/** A sealed meeting cannot accept the local tail, even after reconnecting. */
export class IncompleteMeetingSeal extends Error {}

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

function hasContiguousSegments(segments: MeetingRecording["segments"], count: number): boolean {
	if (count > segments.length) return false;
	for (let index = 0; index < count; index++) {
		if (segments[index]?.index !== index) return false;
	}
	return true;
}

function hasConsistentDuration(recording: MeetingRecording, segmentCount: number): boolean {
	// Photo-only captures have no audio segments to sum.
	if (!recording.segments.length) return true;
	// Legacy captures past the meeting cap keep their rejected tail locally.
	if (segmentCount < recording.segments.length) return true;
	let total = 0;
	for (const segment of recording.segments) {
		if (!Number.isFinite(segment.durationMs) || segment.durationMs < 0) return false;
		total += segment.durationMs;
	}
	return total === recording.savedDurationMs;
}

export function sameSegments(a: MeetingRecording["segments"], b: MeetingRecording["segments"]): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index++) {
		const left = a[index];
		const right = b[index];
		if (
			!left ||
			!right ||
			left.index !== right.index ||
			left.durationMs !== right.durationMs ||
			left.byteLength !== right.byteLength
		) {
			return false;
		}
	}
	return true;
}

function sameRecordingForFinalize(snapshot: MeetingRecording, latest: MeetingRecording): boolean {
	return (
		latest.id === snapshot.id &&
		latest.ownerId === snapshot.ownerId &&
		latest.conversationId === snapshot.conversationId &&
		latest.transportMode === snapshot.transportMode &&
		Boolean(latest.backup) === Boolean(snapshot.backup) &&
		latest.state === snapshot.state &&
		latest.state !== "recording" &&
		latest.startedAt === snapshot.startedAt &&
		latest.endedAt !== null &&
		Number.isFinite(latest.endedAt) &&
		latest.endedAt === snapshot.endedAt &&
		latest.savedDurationMs === snapshot.savedDurationMs &&
		sameSegments(latest.segments, snapshot.segments)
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
	getDeviceState,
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
	getDeviceState?: (() => MeetingRecorderState | undefined) | undefined;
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
					...(transportMode === "live" ? { supportsStopRequest: true } : {}),
					...(initialPreview !== undefined ? { previewEnabled: initialPreview } : {}),
				},
				signal,
			);
	const verifiedId = meetingId ?? status.meetingId;
	const localCount = uploadableSegmentCount(segments);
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
		if (!status.recording && status.nextSegmentIndex < localCount) throw new IncompleteMeetingSeal();
	}
	async function reconcileCapture(syncCaptureState: boolean) {
		if (
			recording.transportMode !== "live" ||
			// A preview change also confirms capture on newer servers. Never renew a stopped microphone.
			(recording.state === "ended" && status.captureConfirmedAt !== undefined) ||
			!status.recording ||
			status.stopRequested ||
			status.captureState === "ended"
		)
			return;
		const nextState = (syncCaptureState ? captureState : undefined) ?? status.captureState;
		const desiredPreview = previewChoice?.();
		const updatePreview =
			typeof status.previewEnabled === "boolean" && desiredPreview !== status.previewEnabled
				? desiredPreview
				: undefined;
		const keepAlive =
			syncCaptureState &&
			recording.state === "recording" &&
			(status.serverAtMs ?? Date.now()) - (status.captureConfirmedAt ?? status.lastClientSeenAt) >= HEARTBEAT_MS;
		if (nextState === status.captureState && updatePreview === undefined && !keepAlive) return;
		if ((nextState !== status.captureState && nextState !== "recording") || updatePreview === false) {
			await awaitPreviewClose?.();
		}
		assertCurrent();
		status = await api.checkpointLiveMeeting(verifiedId, nextState, signal, updatePreview);
		observe();
	}
	observe();
	const segmentCount = Math.max(localCount, status.nextSegmentIndex);
	const localCaptureEnded = (photoCount: number) => {
		const now = Date.now();
		const knownPhotos = Math.max(localPhotoCount, photoCount);
		if (
			recording.endedAt === null ||
			!Number.isFinite(recording.endedAt) ||
			recording.state === "recording" ||
			!readyToSeal(recording, now, knownPhotos) ||
			!hasContiguousSegments(segments, segmentCount) ||
			!hasConsistentDuration(recording, segmentCount)
		) {
			return false;
		}
		if (!getDeviceState) return true;
		const deviceState = getDeviceState();
		if (!deviceState?.supported || deviceState.activeId === recording.id) return false;
		const latestRecording = deviceState.recordings.find((item) => item.id === recording.id);
		if (!latestRecording || !sameRecordingForFinalize(recording, latestRecording)) return false;
		return (
			readyToSeal(latestRecording, now, knownPhotos) &&
			hasContiguousSegments(latestRecording.segments, segmentCount) &&
			hasConsistentDuration(latestRecording, segmentCount)
		);
	};
	const finalizeReady = (photoCount: number) =>
		status.nextSegmentIndex === segmentCount && localCaptureEnded(photoCount);
	// A previous seal may have succeeded even if its response was lost or another device ended it.
	if (!status.recording) return finalizeReady(localPhotoCount);
	if (recording.transportMode === "live") {
		if (!status.stopRequested && notifyInterruption && status.captureState !== "interrupted") {
			await awaitPreviewClose?.();
			assertCurrent();
			status = await api.checkpointLiveMeeting(verifiedId, "interrupted", signal);
			observe();
		}
		await reconcileCapture(true);
		if (!status.recording) return finalizeReady(localPhotoCount);
	}

	// Bound each pass so a long offline backlog cannot monopolize a running recording.
	for (let sent = 0; sent < 4 && status.nextSegmentIndex < segmentCount; sent++) {
		const index = status.nextSegmentIndex;
		if (segments[index]?.index !== index) throw new Error("missing_local_recording_segment");
		assertCurrent();
		const bytes = await readAudio(id, index);
		await reconcileCapture(false);
		if (!status.recording) return finalizeReady(localPhotoCount);
		assertCurrent();
		status = await api.uploadLiveMeetingSegment(
			verifiedId,
			index,
			new Blob([new Uint8Array(bytes)], { type: "audio/wav" }),
			signal,
			localCaptureEnded(localPhotoCount) ? { background: true } : undefined,
		);
		observe();
		if (!status.recording) return finalizeReady(localPhotoCount);
		if (status.nextSegmentIndex <= index) throw new Error("unacknowledged_live_segment");
	}
	const { endedAt, state } = recording;
	if (endedAt === null || state === "recording" || !finalizeReady(localPhotoCount)) return false;
	assertCurrent();
	const photoCount = await drainPhotos(verifiedId);
	assertCurrent();
	if (!segmentCount && !photoCount) return false;
	if (!finalizeReady(photoCount)) return false;
	await awaitPreviewClose?.();
	assertCurrent();
	if (!finalizeReady(photoCount)) return false;
	const label = normalizeRecordingLocality(locality);
	await api.finalizeLiveMeeting(
		verifiedId,
		{ endedAt, state, segmentCount, photoCount, ...(label ? { locality: label } : {}) },
		signal,
	);
	assertCurrent();
	return true;
}

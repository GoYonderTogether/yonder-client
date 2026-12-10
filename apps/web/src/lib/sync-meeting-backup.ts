import { ApiError } from "@yonder/api-client";
import type { Endpoints } from "@yonder/ui-data";
import type { MeetingRecording } from "../features/meetings/index.ts";

type BackupApi = Pick<Endpoints, "liveMeeting" | "uploadLiveMeetingSegment">;

/** The native and browser recorders write the same canonical 44-byte, PCM16 WAV header. */
function backupWavPrefix(bytes: Uint8Array, durationMs: number): Uint8Array<ArrayBuffer> | null {
	if (durationMs < 1) return null;
	const headerLength = 44;
	if (bytes.length < headerLength) throw new Error("invalid_backup_wav");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const format = view.getUint16(20, true);
	const framesPerSecond = view.getUint32(24, true);
	const frameLength = view.getUint16(32, true);
	const dataLength = view.getUint32(40, true);
	if (
		view.getUint32(0) !== 0x52494646 ||
		view.getUint32(36) !== 0x64617461 ||
		format !== 1 ||
		!framesPerSecond ||
		!frameLength ||
		dataLength + headerLength !== bytes.length ||
		dataLength % frameLength
	)
		throw new Error("invalid_backup_wav");
	const prefixLength = Math.min(dataLength, Math.floor((framesPerSecond * durationMs) / 1000) * frameLength);
	if (prefixLength < Math.ceil(framesPerSecond / 1000) * frameLength) return null;
	const prefix = new Uint8Array(bytes.subarray(0, headerLength + prefixLength));
	const prefixView = new DataView(prefix.buffer);
	prefixView.setUint32(4, prefix.length - 8, true);
	prefixView.setUint32(40, prefixLength, true);
	return prefix;
}

export async function syncMeetingBackup({
	api,
	recording,
	readAudio,
	stopLocal,
	signal,
}: {
	api: BackupApi;
	recording: MeetingRecording & { backup: NonNullable<MeetingRecording["backup"]> };
	readAudio: (recordingId: string, index: number) => Promise<Uint8Array>;
	stopLocal: () => Promise<void>;
	signal: AbortSignal;
}): Promise<"syncing" | "saved" | "retained"> {
	const { meetingId, sourceId, clockOffsetMs, firstSegmentIndex } = recording.backup;
	let remote = await api.liveMeeting(meetingId, signal, sourceId);
	const finalIndex = firstSegmentIndex + recording.segments.length;
	function assertCursor() {
		signal.throwIfAborted();
		if (
			remote.meetingId !== meetingId ||
			!Number.isInteger(remote.nextSegmentIndex) ||
			remote.nextSegmentIndex < firstSegmentIndex
		)
			throw new Error("invalid_backup_cursor");
	}
	assertCursor();
	let stopRequested = false;
	async function stopIfNeeded() {
		if (
			!stopRequested &&
			recording.state === "recording" &&
			(!remote.recording || remote.captureState !== "recording")
		) {
			stopRequested = true;
			await stopLocal();
		}
	}
	await stopIfNeeded();
	let capturedAtMs = recording.startedAt - clockOffsetMs;
	let uploaded = 0;
	for (const segment of recording.segments) {
		const index = firstSegmentIndex + segment.index;
		const segmentStart = capturedAtMs;
		capturedAtMs += segment.durationMs;
		if (index < remote.nextSegmentIndex) continue;
		if (index !== remote.nextSegmentIndex) throw new Error("missing_local_recording_segment");
		if (uploaded === 4) break;
		signal.throwIfAborted();
		const local = await readAudio(recording.id, segment.index);
		const audio = remote.recording
			? new Uint8Array(local)
			: backupWavPrefix(local, (remote.endedAt ?? 0) - segmentStart);
		if (!audio) return "retained";
		signal.throwIfAborted();
		try {
			remote = await api.uploadLiveMeetingSegment(meetingId, index, new Blob([audio]), signal, {
				sourceId,
				capturedAtMs: segmentStart,
			});
		} catch (error) {
			if (!remote.recording && error instanceof ApiError && error.status === 409) return "retained";
			throw error;
		}
		assertCursor();
		if (remote.nextSegmentIndex !== index + 1) throw new Error("unacknowledged_backup_segment");
		uploaded++;
		if (audio.length !== local.length) return "retained";
	}
	await stopIfNeeded();
	return recording.state === "recording" || remote.nextSegmentIndex < finalIndex ? "syncing" : "saved";
}

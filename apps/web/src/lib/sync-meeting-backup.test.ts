import { expect, test, vi } from "vitest";
import type { BackupRecordingSource, MeetingRecording } from "../features/meetings/index.ts";
import { pcm16WavHeader } from "./browser-meeting-wav.ts";
import { syncMeetingBackup } from "./sync-meeting-backup.ts";

test("backup resume keeps its own cursor and retains the original when the primary seal cuts a segment", async () => {
	const samples = new Uint8Array(4 * 32000);
	const local = new Uint8Array(44 + samples.length);
	local.set(pcm16WavHeader(samples.length));
	local.set(samples, 44);
	const recording: MeetingRecording & { backup: BackupRecordingSource } = {
		id: "local-backup",
		ownerId: "owner",
		title: "Meeting",
		conversationId: "chat",
		transportMode: "record",
		backup: { meetingId: "shared-meeting", sourceId: "backup-device", clockOffsetMs: 100, firstSegmentIndex: 3 },
		state: "recording",
		startedAt: 10_000,
		endedAt: null,
		durationMs: 8000,
		savedDurationMs: 8000,
		sampleRate: 16000,
		channels: 1,
		segments: [0, 1].map((index) => ({ index, durationMs: 4000, byteLength: local.length })),
		error: null,
	};
	const request = { meetingId: "shared-meeting", recording: false, endedAt: 15_000, nextSegmentIndex: 4 };
	const api = {
		liveMeeting: vi.fn().mockResolvedValue(request),
		uploadLiveMeetingSegment: vi.fn().mockResolvedValue({ ...request, nextSegmentIndex: 5 }),
	};
	const stopLocal = vi.fn().mockResolvedValue(undefined);
	const readAudio = vi.fn().mockResolvedValue(local);
	const { signal } = new AbortController();
	expect(await syncMeetingBackup({ api, recording, readAudio, stopLocal, signal })).toBe("retained");
	expect(stopLocal).toHaveBeenCalledOnce();
	expect(readAudio).toHaveBeenCalledExactlyOnceWith("local-backup", 1);
	expect(api.liveMeeting).toHaveBeenCalledExactlyOnceWith("shared-meeting", signal, "backup-device");
	const [meetingId, index, wave, uploadSignal, source] = api.uploadLiveMeetingSegment.mock.calls[0] ?? [];
	expect([meetingId, index, uploadSignal, source]).toEqual([
		"shared-meeting",
		4,
		signal,
		{ sourceId: "backup-device", capturedAtMs: 13_900 },
	]);
	expect(wave.size).toBe(44 + 1.1 * 32_000);
	expect(new DataView(await wave.arrayBuffer()).getUint32(40, true)).toBe(1.1 * 32_000);
	expect(local.length).toBe(44 + 4 * 32_000);
});

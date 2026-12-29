import { ApiError, isStorageLimitError } from "@yonder/api-client";
import { useData } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BackupRecordingSource, MeetingRecorderController, MeetingRecording } from "../features/meetings/index.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { syncMeetingBackup } from "../lib/sync-meeting-backup.ts";
import type { WaitForRecordingSpace } from "./use-recording-space.ts";

function isBackup(recording: MeetingRecording): recording is MeetingRecording & { backup: BackupRecordingSource } {
	return Boolean(recording.backup);
}

/** Backups remain owned by the global recorder when the recording panel closes. */
export function useMeetingBackup(
	ownerId: string | null,
	recorder: MeetingRecorderController,
	shortVoiceActive: boolean,
	wait?: WaitForRecordingSpace,
) {
	const { api, storage, realtime } = useData();
	const { t } = useTranslation();
	const notify = useAppNotice();
	const owner = useRef(ownerId);
	owner.current = ownerId;
	const latest = useRef(recorder);
	latest.current = recorder;
	const [starting, setStarting] = useState<string | null>(null);
	const lock = useRef<string | null>(null);
	const stopInFlight = useRef<{ key: string; promise: Promise<void> } | null>(null);
	const recording = recorder.state.recordings.find(({ id }) => id === recorder.state.activeId);
	const active = recording && isBackup(recording) ? recording : undefined;
	const key = (recording: MeetingRecording) => `meeting-backup.${recording.ownerId}.${recording.id}`;

	function stop(recording: MeetingRecording): Promise<void> {
		const id = key(recording);
		if (stopInFlight.current?.key === id) return stopInFlight.current.promise;
		const stopped = (async () => {
			if (owner.current !== recording.ownerId || latest.current.state.activeId !== recording.id) return;
			if (!(await latest.current.stop(recording.id))) throw new Error("backup_stop_failed");
		})();
		const release = () => {
			if (stopInFlight.current?.promise === stopped) stopInFlight.current = null;
		};
		void stopped.then(release, release);
		stopInFlight.current = { key: id, promise: stopped };
		return stopped;
	}

	// A cursor request or upload may still be pending when another device seals the meeting.
	const onEnded = useEffectEvent((meetingId: string) => {
		if (active?.state === "recording" && active.backup.meetingId === meetingId) void stop(active).catch(() => {}); // The cursor loop retries and drains remaining segments.
	});
	useEffect(() => {
		if (!ownerId) return;
		return realtime.subscribeEvents((event) => {
			if (owner.current === ownerId && event.type === "meeting.live.state" && event.captureState === "ended")
				onEnded(event.meetingId);
		});
	}, [realtime, ownerId]);

	async function start(
		meetingId: string,
		conversationId: string,
		title: string,
		join: () => Promise<{ sourceId: string; clockOffsetMs: number } | undefined>,
	) {
		if (
			!ownerId ||
			!recorder.ready ||
			!recorder.state.supported ||
			recorder.state.activeId ||
			recorder.busy ||
			shortVoiceActive ||
			lock.current
		)
			throw new Error("backup_unavailable");
		lock.current = ownerId;
		setStarting(meetingId);
		try {
			const pending = latest.current.state.recordings.some(
				(item) =>
					item.backup?.meetingId === meetingId && item.segments.length > 0 && storage.get(key(item)) !== "saved",
			);
			if (pending) throw new Error("backup_pending");
			const source = await join();
			if (!source || owner.current !== ownerId) return;
			const status = await api.liveMeeting(meetingId, AbortSignal.timeout(10_000), source.sourceId);
			if (
				!status.recording ||
				status.captureState !== "recording" ||
				status.meetingId !== meetingId ||
				!Number.isInteger(status.nextSegmentIndex) ||
				status.nextSegmentIndex < 0
			)
				throw new Error("backup_unavailable");
			if (owner.current !== ownerId) return;
			await latest.current.start(title, conversationId, false, "record", {
				meetingId,
				sourceId: source.sourceId,
				clockOffsetMs: source.clockOffsetMs,
				firstSegmentIndex: status.nextSegmentIndex,
			});
		} finally {
			if (lock.current === ownerId) {
				lock.current = null;
				setStarting(null);
			}
		}
	}

	const tick = useEffectEvent(async (id: string, signal: AbortSignal, retry: Map<string, number>) => {
		const { state, ready } = latest.current;
		if (!ready || owner.current !== id) return;
		const time = Date.now();
		const waiting = state.recordings
			.filter(isBackup)
			.filter(
				(item) =>
					item.ownerId === id &&
					(item.state === "recording" || item.segments.length > 0) &&
					!storage.get(key(item)) &&
					(retry.get(item.id) ?? 0) <= time,
			);
		for (const recording of waiting) {
			if (signal.aborted || owner.current !== id) return;
			try {
				const result = await syncMeetingBackup({
					api,
					recording,
					readAudio: latest.current.readAudio,
					stopLocal: () => stop(recording),
					signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
				});
				if (signal.aborted || owner.current !== id) return;
				if (result !== "syncing") storage.set(key(recording), result);
				if (result === "retained")
					notify({ key: `backup:${recording.id}`, tone: "warning", text: t("meetingRecorder.backupSavedOnDevice") });
			} catch (error) {
				if (signal.aborted || owner.current !== id) return;
				if (wait && isStorageLimitError(error)) {
					retry.set(recording.id, Infinity);
					wait(signal, () => retry.delete(recording.id));
					continue;
				}
				const rejected = error instanceof ApiError && [400, 403, 404, 413].includes(error.status);
				if (rejected) {
					await stop(recording).catch(() => {});
					if (signal.aborted || owner.current !== id) return;
					if (recording.state !== "recording") storage.set(key(recording), "retained");
					notify({ key: `backup:${recording.id}`, tone: "warning", text: t("meetingRecorder.backupSavedOnDevice") });
				}
				retry.set(recording.id, time + 4000);
			}
		}
	});
	useEffect(() => {
		lock.current = null;
		setStarting(null);
		if (!ownerId) return;
		const controller = new AbortController();
		const retry = new Map<string, number>();
		let timer: ReturnType<typeof setTimeout>;
		async function observe() {
			if (!ownerId || controller.signal.aborted) return;
			try {
				await tick(ownerId, controller.signal, retry);
			} finally {
				if (!controller.signal.aborted) timer = setTimeout(() => void observe(), 1000);
			}
		}
		void observe();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [ownerId]);

	return {
		active,
		starting,
		start,
		stop: (meetingId: string) => (active?.backup.meetingId === meetingId ? stop(active) : Promise.resolve()),
	};
}

export type MeetingBackup = ReturnType<typeof useMeetingBackup>;

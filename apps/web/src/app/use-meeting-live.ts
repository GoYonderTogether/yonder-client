import { ApiError, isStorageLimitError, NetworkError } from "@yonder/api-client";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { keys, useData, useDataQueryClient } from "@yonder/ui-data";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { MeetingRecorderController, MeetingRecording } from "../features/meetings/index.ts";
import {
	pendingRecordings,
	type RecordingConfirmation,
	type RecordingUpload,
	submittedRecordingKey,
} from "../features/meetings/pending-recordings.ts";
import { isTauri } from "../lib/keychain.ts";
import { drainMeetingPhotos, listMeetingPhotos } from "../lib/meeting-photos.ts";
import { mergeMeetingPreview } from "../lib/meeting-preview.ts";
import { IncompleteMeetingSeal, shouldSyncMeeting, syncMeetingLive } from "../lib/sync-meeting-live.ts";
import { scheduleTaskRecovery } from "../lib/task-recovery.ts";
import { useMeetingPreview } from "./use-meeting-preview.ts";
import { IDLE_MEETING_MS } from "./use-meeting-recorder.ts";
import type { WaitForRecordingSpace } from "./use-recording-space.ts";

type UploadRetry = { until: number; delay: number };
const FIRST_RETRY_MS = 4000;
const MAX_RETRY_MS = 60_000;
const SYNC_PASS_TIMEOUT_MS = 120_000;

export interface MeetingLiveStatus {
	liveSummary?: MeetingLiveCurrent["liveSummary"];
	liveSummaryState?: MeetingLiveCurrent["liveSummaryState"];
	caption: { recordingId: string; conversationId: string; text: string; isFinal: boolean; segmentIndex: number } | null;
	transcript: string;
	asrErrorCode: string | null;
	audioAccepted: boolean;
	syncFailed: boolean;
	storageFull?: boolean;
	offline: boolean;
	meetingId: string | null;
	previewEnabled: boolean | undefined;
	previewServerReady?: boolean;
	previewTransport?: "stream" | undefined;
	cloudSpeakersAvailable?: boolean;
}

const EMPTY: MeetingLiveStatus = {
	caption: null,
	transcript: "",
	asrErrorCode: null,
	audioAccepted: false,
	syncFailed: false,
	offline: false,
	meetingId: null,
	previewEnabled: undefined,
};

function previewKey(ownerId: string, recordingId: string) {
	return `meeting-preview.${ownerId}.${recordingId}`;
}

export function useMeetingLive(
	ownerId: string | null,
	recorder: MeetingRecorderController,
	onSubmitted?: () => void,
	wait?: WaitForRecordingSpace,
) {
	const { api, client, storage, realtime } = useData();
	const query = useDataQueryClient();
	const owner = useRef(ownerId);
	owner.current = ownerId;
	const latest = useRef(recorder);
	latest.current = recorder;
	// Socket delivery can race a cursor response or a pending audio upload.
	const stopping = useRef(new Set<string>());
	const stopCapture = useEffectEvent(async (id: string, recordingId: string) => {
		const device = latest.current;
		if (owner.current !== id || device.busy || stopping.current.has(recordingId)) return;
		const local = device.state.recordings.find((row) => row.id === recordingId && row.ownerId === id);
		if (!local || local.backup || local.transportMode !== "live" || local.state === "ended") return;
		if (device.state.activeId !== recordingId && (device.state.activeId || local.state !== "interrupted")) return;
		stopping.current.add(recordingId);
		try {
			await device.stop(recordingId);
		} finally {
			stopping.current.delete(recordingId);
		}
	});
	const previewClosing = useRef(new Map<string, Promise<unknown>>()).current;
	function chosenPreview(id: string, recordingId: string) {
		// An older recording can still carry a saved choice when it resumes.
		const stored = storage.get(previewKey(id, recordingId));
		return stored === null ? undefined : stored === "1";
	}
	const interruptions = useRef(new Map<string, { endedAt: number; acknowledged: boolean }>());
	const activePass = useRef<{ recordingId: string; controller: AbortController } | null>(null);
	const interruptionOwner = useRef(ownerId);
	useLayoutEffect(() => {
		if (interruptionOwner.current !== ownerId) {
			interruptions.current.clear();
			interruptionOwner.current = ownerId;
		}
		for (const recording of recorder.state.recordings) {
			if (
				recording.ownerId !== ownerId ||
				recording.transportMode !== "live" ||
				recording.state !== "interrupted" ||
				recording.endedAt === null
			)
				continue;
			if (interruptions.current.get(recording.id)?.endedAt !== recording.endedAt) {
				interruptions.current.set(recording.id, { endedAt: recording.endedAt, acknowledged: false });
				// A stalled segment must not delay the interruption checkpoint until the pass timeout.
				if (activePass.current?.recordingId === recording.id) activePass.current.controller.abort();
			}
		}
	}, [ownerId, recorder.state.recordings]);
	const [snapshot, setSnapshot] = useState<{ ownerId: string; recordingId: string; status: MeetingLiveStatus }>();
	const [uploads, setUploads] = useState(() => new Map<string, RecordingUpload>());
	const confirmRecording = useCallback((surface: RecordingConfirmation, meetingIds: readonly string[]) => {
		if (!meetingIds.length) return;
		setUploads((previous) => {
			let next: Map<string, RecordingUpload> | undefined;
			for (const [id, upload] of previous) {
				if (
					upload.ownerId !== owner.current ||
					!upload.meetingId ||
					upload[surface] ||
					!meetingIds.includes(upload.meetingId)
				)
					continue;
				next ??= new Map(previous);
				const confirmed = { ...upload, [surface]: true };
				if (confirmed.state === "submitted" && confirmed.chatConfirmed && confirmed.taskConfirmed) next.delete(id);
				else next.set(id, confirmed);
			}
			return next ?? previous;
		});
	}, []);
	const kick = useRef<(changed?: MeetingRecording[]) => void>(() => {});
	const activeRecord = recorder.state.recordings.find((recording) => recording.id === recorder.state.activeId);
	const activeAudioId = activeRecord?.durationMs ? activeRecord.id : undefined;
	const run = useEffectEvent(
		(
			id: string,
			signal: AbortSignal,
			ids: Map<string, string>,
			retry: Map<string, UploadRetry>,
			inFlight: Set<string>,
			backlogCursor: { after: string | null },
		) => {
			const { ready, state } = latest.current;
			if (owner.current !== id || signal.aborted || !ready || !state.supported) return;
			if (!state.activeId && !state.recordings.length && !inFlight.size) return;
			const now = Date.now();
			const submittedKey = (recordingId: string) => submittedRecordingKey(id, recordingId);
			const waiting = state.recordings.filter(
				(recording) =>
					recording.ownerId === id &&
					recording.conversationId &&
					recording.transportMode &&
					!recording.backup &&
					!inFlight.has(recording.id) &&
					(retry.get(recording.id)?.until ?? 0) <= now &&
					storage.get(submittedKey(recording.id)) !== "1",
			);
			const checkSession = client.captureSession();
			function assertOwner() {
				checkSession();
				if (owner.current !== id) throw new Error("owner_mismatch");
				signal.throwIfAborted();
			}
			function launch(recording: MeetingRecording) {
				inFlight.add(recording.id);
				void syncRecording(recording).finally(() => inFlight.delete(recording.id));
			}
			// Keep one slot for current audio and one for older work. An already-running old
			// recording counts as backlog when capture changes; don't restart it or upload twice.
			const active = waiting.find((recording) => recording.id === state.activeId);
			if (active && inFlight.size < 2) launch(active);
			if (inFlight.size < 2 && !Array.from(inFlight).some((recordingId) => recordingId !== state.activeId)) {
				const backlog = waiting.filter((recording) => recording.id !== state.activeId);
				const previous = backlog.findIndex((recording) => recording.id === backlogCursor.after);
				const next = backlog[previous + 1] ?? backlog[0];
				if (next) {
					backlogCursor.after = next.id;
					launch(next);
				}
			}
			// A retry or in-flight upload can temporarily leave the waiting list empty.
			return state.activeId ||
				inFlight.size ||
				[...retry.values()].some(({ until }) => Number.isFinite(until) && until > now)
				? 1000
				: IDLE_MEETING_MS;

			async function syncRecording(recording: MeetingRecording) {
				const { conversationId } = recording;
				if (!conversationId) return;
				// A stalled transport must not occupy the only backlog slot indefinitely.
				const deadline = new AbortController();
				if (state.activeId === recording.id && recording.transportMode === "live")
					activePass.current = { recordingId: recording.id, controller: deadline };
				const timeout = setTimeout(
					() => deadline.abort(new DOMException("meeting_sync_timeout", "TimeoutError")),
					SYNC_PASS_TIMEOUT_MS,
				);
				const requestSignal = AbortSignal.any([signal, deadline.signal]);
				const current = () =>
					owner.current === id &&
					!signal.aborted &&
					recording.transportMode === "live" &&
					latest.current.state.activeId === recording.id;
				function updateStatus(update: (status: MeetingLiveStatus) => MeetingLiveStatus) {
					if (!current()) return;
					setSnapshot((previous) => {
						if (!current()) return previous;
						const matching = previous?.ownerId === id && previous.recordingId === recording.id ? previous : undefined;
						const status = update(matching?.status ?? EMPTY);
						return matching?.status === status ? matching : { ownerId: id, recordingId: recording.id, status };
					});
				}
				function uploadState(state: RecordingUpload["state"]) {
					if (signal.aborted || owner.current !== id) return;
					const meetingId = ids.get(recording.id);
					setUploads((previous) => {
						const entry = previous.get(recording.id);
						if (entry?.meetingId === meetingId && entry?.ownerId === id && entry.state === state) return previous;
						const next = new Map(previous);
						if (state === "submitted" && entry?.chatConfirmed && entry.taskConfirmed) next.delete(recording.id);
						else next.set(recording.id, { ...entry, ownerId: id, meetingId, state });
						return next;
					});
				}
				try {
					assertOwner();
					const noAudioEnded =
						!recording.segments.length && recording.state !== "recording" && recording.endedAt !== null;
					const localPhotoCount = noAudioEnded ? (await listMeetingPhotos(id, recording.id)).length : 0;
					assertOwner();
					if (!shouldSyncMeeting(recording, Date.now(), localPhotoCount)) {
						if (noAudioEnded) retry.set(recording.id, { until: Date.now() + FIRST_RETRY_MS, delay: 0 });
						return;
					}
					if (noAudioEnded) uploadState("queued");
					const previousRetry = retry.get(recording.id);
					const done = await syncMeetingLive({
						api,
						recording,
						meetingId: ids.get(recording.id),
						localPhotoCount,
						...(recording.transportMode === "live" ? { previewChoice: () => chosenPreview(id, recording.id) } : {}),
						captureState:
							recording.state === "ended"
								? undefined
								: recording.state === "interrupted"
									? "interrupted"
									: state.activeId === recording.id && state.paused
										? "paused"
										: "recording",
						notifyInterruption: interruptions.current.get(recording.id)?.acknowledged === false,
						readAudio: latest.current.readAudio,
						getDeviceState: () =>
							latest.current.ready && latest.current.state.supported && !latest.current.busy
								? latest.current.state
								: undefined,
						awaitPreviewClose: () => previewClosing.get(JSON.stringify([id, recording.id])),
						signal: requestSignal,
						assertOwner,
						drainPhotos: (meetingId) =>
							drainMeetingPhotos(id, recording.id, async (photo) => {
								assertOwner();
								await api.uploadMeetingLivePhoto(meetingId, photo.id, photo.elapsedMs, photo.image, requestSignal, {
									background: true,
								});
							}),
						onProgress: (progress) => {
							ids.set(recording.id, progress.meetingId);
							// A cursor read succeeds even when the next segment is rejected. Keep the
							// saved-local status throughout a retry until the write actually succeeds.
							if (!previousRetry) uploadState("uploading");
							const interrupted = interruptions.current.get(recording.id);
							if (interrupted && progress.captureState === "interrupted") interrupted.acknowledged = true;
							if (progress.stopRequested || (!progress.recording && progress.captureState === "ended"))
								void stopCapture(id, recording.id);
							if (!current()) return;
							const transcript = progress.transcript.trim();
							const text = transcript.split(/\n+/).at(-1) ?? "";
							updateStatus((previous) => ({
								...previous,
								meetingId: progress.meetingId,
								transcript,
								asrErrorCode: progress.errorCode,
								liveSummary: progress.liveSummary,
								liveSummaryState: progress.liveSummaryState,
								previewEnabled:
									typeof progress.previewEnabled === "boolean"
										? (chosenPreview(id, recording.id) ?? progress.previewEnabled)
										: undefined,
								previewServerReady: progress.previewEnabled === true && progress.captureState === "recording",
								previewTransport: progress.previewTransport,
								cloudSpeakersAvailable: progress.cloudSpeakersAvailable === true,
								audioAccepted: progress.nextSegmentIndex > 0,
								caption: text
									? {
											recordingId: recording.id,
											conversationId,
											text,
											isFinal: !progress.recording,
											segmentIndex: progress.committedThroughSegmentIndex,
										}
									: null,
							}));
						},
					});
					assertOwner();
					retry.delete(recording.id);
					if (previousRetry && !done) uploadState("uploading");
					updateStatus((status) =>
						status.offline || status.syncFailed
							? { ...status, offline: false, syncFailed: false, storageFull: false }
							: status,
					);
					if (done) {
						uploadState("submitted");
						storage.set(submittedKey(recording.id), "1");
						storage.remove(previewKey(id, recording.id));
						ids.delete(recording.id);
						interruptions.current.delete(recording.id);
						onSubmitted?.();
						void query.invalidateQueries({ queryKey: ["storage-quota"] });
						void query.invalidateQueries({ queryKey: keys.items.all() });
						void query.invalidateQueries({ queryKey: keys.meetings.all() });
						void query.invalidateQueries({ queryKey: keys.messages.latest(conversationId) });
					}
				} catch (error) {
					if (signal.aborted || owner.current !== id || deadline.signal.reason?.name === "AbortError") return;
					try {
						checkSession();
					} catch {
						return;
					}
					if (wait && isStorageLimitError(error)) {
						retry.set(recording.id, { delay: 0, until: Infinity });
						uploadState("storageFull");
						updateStatus((status) => ({ ...status, offline: false, syncFailed: true, storageFull: true }));
						wait(
							signal,
							() => {
								if (signal.aborted || owner.current !== id) return;
								retry.delete(recording.id);
								kick.current();
							},
							current(),
						);
						return;
					}
					const delay = Math.min(MAX_RETRY_MS, Math.max(FIRST_RETRY_MS, (retry.get(recording.id)?.delay ?? 0) * 2));
					retry.set(recording.id, {
						delay,
						until: error instanceof IncompleteMeetingSeal ? Infinity : Date.now() + delay,
					});
					const offline = error instanceof NetworkError;
					const transient =
						offline ||
						(error instanceof ApiError && (error.status >= 500 || error.status === 408 || error.status === 429)) ||
						(error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError"));
					uploadState(transient ? "queued" : "failed");
					updateStatus((status) => ({ ...status, offline, syncFailed: !offline, storageFull: false }));
				} finally {
					if (activePass.current?.controller === deadline) activePass.current = null;
					clearTimeout(timeout);
				}
			}
		},
	);

	const enabled = recorder.ready && recorder.state.supported;
	useEffect(() => {
		setSnapshot(undefined);
		setUploads(new Map());
		if (!ownerId || !enabled) return;
		const ids = new Map<string, string>();
		const unsubscribe = realtime.subscribeEvents((event) => {
			if (event.type !== "meeting.live.state" || event.captureState !== "ended") return;
			for (const [recordingId, meetingId] of ids) {
				if (meetingId === event.meetingId) void stopCapture(ownerId, recordingId);
			}
		});
		const retry = new Map<string, UploadRetry>();
		const inFlight = new Set<string>();
		const backlogCursor = { after: null as string | null };
		let idle: MeetingRecording[] | undefined;
		const recovery = scheduleTaskRecovery(
			(signal) => {
				const delay = run(ownerId, signal, ids, retry, inFlight, backlogCursor);
				idle = delay === 1000 ? undefined : latest.current.state.recordings;
				return delay;
			},
			() => {
				for (const item of retry.values()) if (Number.isFinite(item.until)) item.until = 0;
			},
			() => Boolean(idle?.length),
		);
		// Fresh history wakes a dormant loop. Never let level samples drive upload cadence.
		kick.current = (changed) => {
			if (!changed || (idle && idle !== changed)) void recovery.wake();
		};
		return () => {
			kick.current = () => {};
			unsubscribe();
			recovery.dispose();
		};
	}, [ownerId, enabled, realtime]);
	useEffect(() => {
		if (ownerId !== owner.current || !recorder.ready || !recorder.state.supported) return;
		// Wake on capture start and again on first audio, only for the current recording.
		if ((activeAudioId ?? recorder.state.activeId) === latest.current.state.activeId) kick.current();
	}, [ownerId, recorder.ready, recorder.state.supported, recorder.state.activeId, activeAudioId]);
	useEffect(() => {
		kick.current(recorder.state.recordings);
	}, [recorder.state.recordings]);
	const active =
		snapshot?.ownerId === ownerId && snapshot?.recordingId === recorder.state.activeId ? snapshot : undefined;
	const live = active?.status ?? EMPTY;
	const wantsPreview = Boolean(
		ownerId &&
			activeRecord?.transportMode === "live" &&
			!recorder.state.paused &&
			chosenPreview(ownerId, activeRecord.id) !== false &&
			(!active || ((live.previewTransport === "stream" || isTauri()) && live.previewEnabled !== false)),
	);
	const preview = useMeetingPreview(
		ownerId,
		activeRecord?.id,
		wantsPreview,
		wantsPreview && live.previewServerReady ? (live.meetingId ?? undefined) : undefined,
		Boolean(recorder.state.paused),
		previewClosing,
		live.previewTransport === "stream",
		activeRecord?.separateSpeakers === true,
	);
	const transcript = preview.sentences.length
		? mergeMeetingPreview(live.transcript, preview.sentences)
		: live.transcript;
	const latestText = transcript.split("\n").at(-1);
	return {
		...live,
		pendingRecordings: {
			recordings: pendingRecordings(ownerId, recorder.state.recordings, uploads, (id) =>
				Boolean(ownerId && storage.get(submittedRecordingKey(ownerId, id)) === "1"),
			),
			confirm: confirmRecording,
		},
		transcript,
		asrErrorCode: preview.error ?? live.asrErrorCode,
		caption:
			activeRecord?.conversationId && latestText && transcript !== live.transcript
				? {
						recordingId: activeRecord.id,
						conversationId: activeRecord.conversationId,
						text: latestText,
						isFinal: false,
						segmentIndex: live.caption?.segmentIndex ?? -1,
					}
				: live.caption,
	};
}

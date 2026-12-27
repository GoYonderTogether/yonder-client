import { useApi } from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { deviceIdentity } from "../features/meetings/meeting-live-scene.ts";
import { readMeetingPreview } from "../lib/meeting-preview.ts";
import {
	readSystemAudio,
	readSystemAudioPreview,
	removeSystemAudioRecording,
	type SystemAudioState,
	startSystemAudio,
	stopSystemAudio,
	systemAudioState,
	systemAudioSupported,
} from "../lib/meeting-recorder.ts";
import { isDesktopExperience } from "../lib/platform.ts";

export interface MeetingSystemAudioController {
	supported: boolean;
	active: boolean;
	busy: boolean;
	audioLevel: number;
	error: string | null;
	toggle: () => Promise<void>;
	finish: () => Promise<void>;
	clearError: () => void;
}

type Session = {
	controller: AbortController;
	meetingId: string;
	finish?: () => Promise<void>;
};

function streamTrack(
	api: ReturnType<typeof useApi>,
	{ meetingId, controller }: Session,
	ownerId: string,
	sourceId: string,
	recordingId: string,
	firstSegmentIndex: number,
) {
	const { signal } = controller;
	const readerId = crypto.randomUUID();
	const closePreview = readMeetingPreview({
		read: () => readSystemAudioPreview(ownerId, recordingId, readerId),
		release: () => readSystemAudioPreview(ownerId, recordingId, readerId, true),
		meetingId: () => meetingId,
		open: (id) => api.openVoiceSocket({ meetingId: id, sourceId }),
		onSentence() {},
		onError() {},
	});

	// A second capture starts a new local file set, but rejoins the same remote source.
	let next = 0;
	async function drain(state: SystemAudioState, active: boolean) {
		if (
			state.recordingId !== recordingId ||
			state.meetingId !== meetingId ||
			state.sourceId !== sourceId ||
			state.active !== active ||
			state.error !== null ||
			!Number.isSafeInteger(firstSegmentIndex + state.segmentCount) ||
			state.segmentCount < next
		)
			return false;
		while (next < state.segmentCount) {
			signal.throwIfAborted();
			const wav = await readSystemAudio(ownerId, recordingId, next);
			signal.throwIfAborted();
			if (!wav.byteLength) return false;
			const index = firstSegmentIndex + next;
			const receipt = await api.uploadLiveMeetingSegment(
				meetingId,
				index,
				new Blob([new Uint8Array(wav)], { type: "audio/wav" }),
				AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
				{ sourceId },
			);
			if (receipt.meetingId !== meetingId || receipt.nextSegmentIndex !== index + 1) return false;
			next++;
		}
		return true;
	}

	let pending: Promise<boolean> | undefined;
	const timer = setInterval(() => {
		if (pending || signal.aborted) return;
		pending = systemAudioState(ownerId)
			.then((state) => drain(state, true))
			.catch(() => false)
			.finally(() => {
				pending = undefined;
			});
	}, 1500);

	async function finish() {
		clearInterval(timer);
		let deadline: ReturnType<typeof setTimeout> | undefined;
		async function settle() {
			const [stopped] = await Promise.all([
				stopSystemAudio(ownerId).catch(() => null),
				closePreview(!signal.aborted, !signal.aborted).catch(() => {}),
				pending,
			]);
			signal.throwIfAborted();
			const saved = stopped && (await drain(stopped, false).catch(() => false));
			signal.throwIfAborted();
			const left = await api.updateLiveMeetingSource(meetingId, sourceId, { leave: true }, signal);
			signal.throwIfAborted();
			const source = left.sources.find((item) => item.id === sourceId);
			if (
				saved &&
				next > 0 &&
				source?.role === "separate_audio" &&
				source.sourceKind === "system_audio" &&
				Number.isFinite(source.leftAt)
			) {
				await removeSystemAudioRecording(ownerId, recordingId);
			}
		}
		// A stalled bridge or network must not block stopping the primary microphone.
		try {
			await Promise.race([
				settle(),
				new Promise<void>((resolve) => {
					deadline = setTimeout(resolve, 15_000);
				}),
			]);
		} catch {
			// Keep the local recording on any uncertain outcome.
		} finally {
			controller.abort();
			clearTimeout(deadline);
		}
	}
	let closing: Promise<void> | undefined;
	return () => (closing ??= finish());
}

export function useMeetingSystemAudio({
	ownerId,
	meetingId,
	conversationId,
	title,
	enabled,
}: {
	ownerId: string | null;
	meetingId: string | undefined;
	conversationId: string | null | undefined;
	title: string;
	enabled: boolean;
}): MeetingSystemAudioController {
	const api = useApi();
	const { t } = useTranslation();
	const [supported, setSupported] = useState(false);
	const [active, setActive] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const session = useRef<Session | null>(null);

	useEffect(() => {
		if (!isDesktopExperience()) return;
		let alive = true;
		void systemAudioSupported()
			.then((ok) => {
				if (alive) setSupported(ok);
			})
			.catch(() => {});
		return () => {
			alive = false;
		};
	}, []);

	const finish = useCallback(async () => {
		const track = session.current;
		if (!track) return;
		if (!track.finish) {
			track.controller.abort();
			return;
		}
		setActive(false);
		setBusy(true);
		await track.finish();
		if (session.current === track) {
			session.current = null;
			setBusy(false);
		}
	}, []);

	useEffect(() => {
		if (!enabled || session.current?.meetingId !== meetingId) void finish();
	}, [enabled, meetingId, finish]);

	useEffect(() => {
		if (!ownerId) return;
		return () => {
			session.current?.controller.abort();
			void finish();
		};
	}, [ownerId, finish]);

	const toggle = useCallback(async () => {
		if (busy) return;
		setError(null);
		if (session.current) return finish();
		if (!enabled || !supported || !ownerId || !meetingId || !conversationId) return;
		setBusy(true);
		const track: Session = { controller: new AbortController(), meetingId };
		session.current = track;
		const { signal } = track.controller;
		let sourceId: string | undefined;
		let started = false;
		try {
			const request = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
			const joined = await api.joinLiveMeetingSource(
				meetingId,
				{
					deviceId: deviceIdentity(),
					deviceName: t("meetingRecorder.systemAudio"),
					role: "separate_audio",
					sourceKind: "system_audio",
					clientAtMs: Date.now(),
				},
				request,
			);
			request.throwIfAborted();
			const created = joined.sources.find((s) => s.id === joined.sourceId);
			if (created?.role !== "separate_audio" || created.sourceKind !== "system_audio" || created.leftAt !== null) {
				throw new Error("system_audio_server_unsupported");
			}
			sourceId = joined.sourceId;
			const progress = await api.liveMeeting(meetingId, request, sourceId);
			request.throwIfAborted();
			const first = progress.nextSegmentIndex;
			if (
				progress.meetingId !== meetingId ||
				!progress.recording ||
				progress.captureState !== "recording" ||
				!Number.isSafeInteger(first) ||
				first < 0
			) {
				throw new Error("system_audio_unavailable");
			}
			const state = await startSystemAudio(
				ownerId,
				meetingId,
				sourceId,
				title || t("meetingRecorder.systemAudio"),
				conversationId,
				first,
			);
			started = state.active;
			if (
				signal.aborted ||
				!state.active ||
				!state.recordingId ||
				state.sourceId !== sourceId ||
				state.meetingId !== meetingId ||
				state.error !== null
			) {
				throw new Error("system_audio_unavailable");
			}
			track.finish = streamTrack(api, track, ownerId, sourceId, state.recordingId, first);
			setActive(true);
		} catch (cause) {
			if (started) await stopSystemAudio(ownerId).catch(() => {});
			if (signal.aborted) return;
			if (sourceId)
				await api
					.updateLiveMeetingSource(
						meetingId,
						sourceId,
						{ leave: true },
						AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
					)
					.catch(() => {});
			if (signal.aborted) return;
			const msg = cause instanceof Error ? cause.message : String(cause);
			if (msg.includes("permission_denied")) setError("systemAudioDenied");
			else if (msg.includes("system_audio_server_unsupported")) setError("systemAudioUnsupported");
			else setError("systemAudioFailed");
		} finally {
			if (!track.finish && session.current === track) session.current = null;
			setBusy(false);
		}
	}, [api, busy, conversationId, enabled, finish, meetingId, ownerId, supported, t, title]);

	return {
		supported,
		active,
		busy,
		audioLevel: 0,
		error,
		toggle,
		finish,
		clearError: () => setError(null),
	};
}

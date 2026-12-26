import { useApi } from "@yonder/ui-data";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { deviceIdentity } from "../features/meetings/meeting-live-scene.ts";
import { readMeetingPreview } from "../lib/meeting-preview.ts";
import {
	readSystemAudio,
	readSystemAudioPreview,
	removeSystemAudioRecording,
	startSystemAudio,
	stopSystemAudio,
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
	const [audioLevel, setAudioLevel] = useState(0);
	const [error, setError] = useState<string | null>(null);
	const session = useRef<{
		ownerId: string;
		meetingId: string;
		sourceId: string;
		recordingId: string;
		nextIndex: number;
		controller: AbortController;
		timer?: ReturnType<typeof setInterval>;
		closePreview?: (finish: boolean, drain?: boolean) => Promise<void>;
		uploading: boolean;
	} | null>(null);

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

	const drainSegments = useCallback(
		async (flushAll = false) => {
			const current = session.current;
			if (!current || current.uploading) return;
			current.uploading = true;
			try {
				while (true) {
					let wav: Uint8Array;
					try {
						wav = await readSystemAudio(current.ownerId, current.recordingId, current.nextIndex);
					} catch {
						break;
					}
					if (!wav.byteLength) break;
					await api.uploadLiveMeetingSegment(
						current.meetingId,
						current.nextIndex,
						new Blob([new Uint8Array(wav)], { type: "audio/wav" }),
						current.controller.signal,
						{ sourceId: current.sourceId },
					);
					current.nextIndex += 1;
					if (!flushAll && current.controller.signal.aborted) break;
				}
			} catch {
				// Retry on next tick or finish drain.
			} finally {
				current.uploading = false;
			}
		},
		[api],
	);

	const finish = useCallback(async () => {
		const current = session.current;
		if (!current) return;
		session.current = null;
		if (current.timer) clearInterval(current.timer);
		setActive(false);
		setAudioLevel(0);
		try {
			await stopSystemAudio(current.ownerId).catch(() => {});
			await current.closePreview?.(true, true).catch(() => {});
			current.uploading = false;
			let allUploaded = true;
			while (true) {
				let wav: Uint8Array;
				try {
					wav = await readSystemAudio(current.ownerId, current.recordingId, current.nextIndex);
				} catch {
					break;
				}
				if (!wav.byteLength) break;
				try {
					await api.uploadLiveMeetingSegment(
						current.meetingId,
						current.nextIndex,
						new Blob([new Uint8Array(wav)], { type: "audio/wav" }),
						AbortSignal.timeout(15_000),
						{ sourceId: current.sourceId },
					);
					current.nextIndex += 1;
				} catch {
					allUploaded = false;
					break;
				}
			}
			await api.updateLiveMeetingSource(current.meetingId, current.sourceId, { leave: true }).catch(() => {});
			if (allUploaded) {
				await removeSystemAudioRecording(current.ownerId, current.recordingId).catch(() => {});
			}
		} finally {
			current.controller.abort();
		}
	}, [api]);

	useEffect(() => {
		if (!enabled && session.current) void finish();
	}, [enabled, finish]);

	useEffect(
		() => () => {
			if (session.current) void finish();
		},
		[finish],
	);

	const toggle = useCallback(async () => {
		if (busy) return;
		setError(null);
		if (session.current) {
			setBusy(true);
			try {
				await finish();
			} finally {
				setBusy(false);
			}
			return;
		}
		if (!supported || !ownerId || !meetingId || !conversationId) return;
		setBusy(true);
		try {
			const joined = await api.joinLiveMeetingSource(meetingId, {
				deviceId: deviceIdentity(),
				deviceName: t("meetingRecorder.systemAudio"),
				role: "separate_audio",
				sourceKind: "system_audio",
				clientAtMs: Date.now(),
			});
			const created = joined.sources.find((s) => s.id === joined.sourceId);
			if (created && created.role !== "separate_audio") {
				throw new Error("system_audio_server_unsupported");
			}
			const state = await startSystemAudio(
				ownerId,
				meetingId,
				joined.sourceId,
				title || t("meetingRecorder.systemAudio"),
				conversationId,
			);
			const recordingId = state.recordingId;
			if (!recordingId) {
				await api.updateLiveMeetingSource(meetingId, joined.sourceId, { leave: true }).catch(() => {});
				throw new Error("system_audio_unavailable");
			}
			const controller = new AbortController();
			const readerId = crypto.randomUUID();
			const closePreview = readMeetingPreview({
				read: () => readSystemAudioPreview(ownerId, recordingId, readerId, false),
				release: () => readSystemAudioPreview(ownerId, recordingId, readerId, true),
				meetingId: () => meetingId,
				open: (id) => api.openVoiceSocket({ meetingId: id, sourceId: joined.sourceId }),
				onSentence() {},
				onError() {},
			});
			const timer = setInterval(() => {
				void drainSegments(false);
			}, 1500);
			session.current = {
				ownerId,
				meetingId,
				sourceId: joined.sourceId,
				recordingId,
				nextIndex: 0,
				controller,
				timer,
				closePreview,
				uploading: false,
			};
			setActive(true);
		} catch (cause) {
			const msg = cause instanceof Error ? cause.message : String(cause);
			if (msg.includes("permission_denied")) setError("systemAudioDenied");
			else if (msg.includes("system_audio_server_unsupported")) setError("systemAudioUnsupported");
			else setError("systemAudioFailed");
		} finally {
			setBusy(false);
		}
	}, [api, busy, conversationId, drainSegments, finish, meetingId, ownerId, supported, t, title]);

	return {
		supported,
		active,
		busy,
		audioLevel,
		error,
		toggle,
		finish,
		clearError: () => setError(null),
	};
}

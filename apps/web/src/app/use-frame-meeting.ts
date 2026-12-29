import type { Conversation } from "@yonder/protocol";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { automaticResume, useResumableMeeting } from "../features/meetings/index.ts";
import { useAppNotice } from "../features/shared/notice.tsx";
import { isTauri } from "../lib/keychain.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { useDeviceLocation } from "./use-device-location.ts";
import { useMeetingBackup } from "./use-meeting-backup.ts";
import { useMeetingLive } from "./use-meeting-live.ts";
import { useMeetingRecorder } from "./use-meeting-recorder.ts";
import { useMeetingUpload } from "./use-meeting-upload.ts";

import type { WaitForRecordingSpace } from "./use-recording-space.ts";
export function useFrameMeeting(ownerId: string | null, wait?: WaitForRecordingSpace) {
	const { t } = useTranslation();
	const notify = useAppNotice();
	const recorder = useMeetingRecorder(ownerId, (error) => {
		notify({ key: `meeting:${error}`, text: t(`meetingRecorder.errors.${error}`), tone: "error" });
	});
	const release = useMeetingUpload(ownerId, recorder, wait);
	const live = useMeetingLive(ownerId, recorder, release, wait);
	const [shortVoiceActive, setShortVoiceActive] = useState(false);
	const backup = useMeetingBackup(ownerId, recorder, shortVoiceActive, wait);
	const primaryRecordings = recorder.state.recordings.filter((recording) => !recording.backup);
	const active = primaryRecordings.find((recording) => recording.id === recorder.state.activeId);
	const locationForSend = useDeviceLocation(
		ownerId,
		recorder.ready && !recorder.state.paused && active?.state === "recording" ? active : undefined,
	);
	const interrupted = useResumableMeeting(primaryRecordings);
	const desktop = isTauri() && isDesktopExperience();
	const previous = useRef<{ ownerId: string | null; recordingId: string | null; paused: boolean }>(null);
	const attempted = useRef<{ ownerId: string; id: string; saved: number } | null>(null);
	useEffect(() => {
		if (!ownerId || !recorder.ready || !recorder.state.supported) return;
		const last = previous.current;
		const { activeId, paused, recordings } = recorder.state;
		previous.current = { ownerId, recordingId: activeId, paused: Boolean(paused) };
		// A successful resume must write new audio before another interruption can
		// trigger recovery. A stale snapshot or a failing microphone cannot loop.
		const prior = attempted.current;
		if (
			prior &&
			prior.ownerId === ownerId &&
			active?.ownerId === ownerId &&
			active.id === prior.id &&
			active.state === "recording" &&
			!paused &&
			active.savedDurationMs > prior.saved
		)
			attempted.current = null;
		if (
			!last &&
			desktop &&
			!activeId &&
			interrupted?.ownerId === ownerId &&
			interrupted.error === "meeting_app_restarting_live"
		) {
			attempted.current = { ownerId, id: interrupted.id, saved: interrupted.savedDurationMs };
			void recorder.recover(interrupted.id);
			return;
		}
		if (last?.ownerId !== ownerId || !last.recordingId || last.recordingId === activeId) return;
		const stopped = recordings.find((recording) => recording.id === last.recordingId);
		if (stopped?.state !== "interrupted" || stopped.backup) return;
		notify({ key: `meeting:${last.recordingId}:interrupted`, text: t("meetingRecorder.interrupted"), tone: "warning" });
		// Unexpected interruptions can only recover a live desktop capture observed under this owner.
		if (!desktop || activeId || last.paused || recorder.busy || interrupted?.id !== last.recordingId) return;
		if (
			interrupted.ownerId !== ownerId ||
			!automaticResume(interrupted) ||
			(attempted.current?.ownerId === ownerId && attempted.current.id === interrupted.id)
		)
			return;
		attempted.current = { ownerId, id: interrupted.id, saved: interrupted.savedDurationMs };
		void recorder.recover(interrupted.id);
	}, [active, desktop, interrupted, ownerId, recorder, notify, t]);

	function start(target: Conversation | undefined) {
		if (recorder.busy || recorder.state.activeId || interrupted) return;
		const reason = shortVoiceActive
			? "microphoneOccupied"
			: recorder.ready && !recorder.state.supported
				? "unsupported"
				: target?.kind !== "direct" || target.visit
					? "targetUnavailable"
					: null;
		if (reason) {
			notify({ key: `meeting:${reason}`, text: t(`meetingRecorder.${reason}`), tone: "warning" });
			return;
		}
		if (!target) return;
		void recorder.start(t("meetingRecorder.defaultTitle"), target.id, true, "live");
	}

	return { recorder, live, active, backup, interrupted, shortVoiceActive, setShortVoiceActive, start, locationForSend };
}

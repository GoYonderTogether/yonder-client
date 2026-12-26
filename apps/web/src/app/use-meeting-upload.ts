import { keys, useData, useDataQueryClient } from "@yonder/ui-data";
import { useEffect, useEffectEvent, useRef } from "react";
import {
	type MeetingRecorderController,
	type MeetingUploadJob,
	meetingUploadReady,
	resumeDeadline,
} from "../features/meetings/index.ts";
import { apiBaseUrl } from "../lib/config.ts";
import { isTauri } from "../lib/keychain.ts";
import { invokeMeetingRecorder } from "../lib/meeting-recorder.ts";
import { isDesktopExperience } from "../lib/platform.ts";
import { uploadMeetingAudio } from "../lib/upload-meeting-audio.ts";
import { useRecordingRelease } from "./use-recording-release.ts";

const RETRY_MS = 30_000;

/** Desktop owns a persistent native queue. Elsewhere, resume saved recordings when the app can run. */
export function useMeetingUpload(ownerId: string | null, recorder: MeetingRecorderController) {
	const { client, api, storage } = useData();
	const release = useRecordingRelease(ownerId, recorder);
	const query = useDataQueryClient();
	const desktop = isTauri() && isDesktopExperience();
	const { ready, state } = recorder;
	const owner = useRef(ownerId);
	owner.current = ownerId;
	const attempts = useRef(new Map<string, number>());
	const submitting = useRef(false);
	const pending = useRef<boolean | undefined>(undefined);
	const wake = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		owner.current = ownerId;
		return () => {
			owner.current = null;
			pending.current = undefined;
			clearTimeout(wake.current);
		};
	}, [ownerId]);

	useEffect(() => {
		if (!desktop || !ready || !state.supported || !ownerId) return;
		let disposed = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let configured: string | null = null;
		let refreshed: string | null = null;
		let previous = "";
		async function observe() {
			try {
				const next = await invokeMeetingRecorder<MeetingUploadJob[]>("get_upload_jobs", { ownerId });
				if (disposed) return;
				if (
					next.some((job) => job.state === "authentication_required") &&
					client.accessToken &&
					refreshed !== client.accessToken
				) {
					refreshed = client.accessToken;
					await client.refreshSession();
				}
				if (disposed) return;
				const token = client.accessToken;
				if (token && token !== configured) {
					await invokeMeetingRecorder("configure_upload", {
						ownerId,
						baseUrl: apiBaseUrl({ shell: true, dev: import.meta.env.DEV }) || window.location.origin,
						accessToken: token,
					});
					configured = token;
				}
				if (disposed) return;
				const signature = JSON.stringify(next.map((job) => [job.meetingId, job.state]));
				if (signature !== previous) {
					previous = signature;
					release(next);
					void query.invalidateQueries({ queryKey: keys.items.all() });
				}
			} catch {
				// The native queue keeps saved audio while its session or network is unavailable.
			}
			if (!disposed) timer = setTimeout(() => void observe(), 1000);
		}
		void observe();
		return () => {
			disposed = true;
			clearTimeout(timer);
		};
	}, [desktop, ownerId, ready, state.supported, client, query, release]);

	const submitSaved = useEffectEvent(async (reconnected: boolean) => {
		if (desktop || !ownerId || !ready || !state.supported) return;
		if (submitting.current) {
			// Coalesce changed snapshots and reconnects. Read the newest owner and records on replay.
			pending.current = pending.current || reconnected;
			return;
		}
		submitting.current = true;
		clearTimeout(wake.current);
		let nextAttempt = Infinity;
		try {
			for (const recording of state.recordings) {
				if (owner.current !== ownerId) break;
				const { id, conversationId } = recording;
				if (recording.ownerId !== ownerId || recording.transportMode || !conversationId) continue;
				if (!meetingUploadReady(recording, Date.now())) {
					nextAttempt = Math.min(nextAttempt, resumeDeadline(recording) ?? Infinity);
					continue;
				}
				const key = `meeting-upload.${ownerId}.${id}`;
				const retryAt = attempts.current.get(key) ?? 0;
				if (retryAt === Infinity || (!reconnected && retryAt > Date.now())) {
					nextAttempt = Math.min(nextAttempt, retryAt);
					continue;
				}
				attempts.current.set(key, Infinity);
				if (storage.get(key) === "submitted") continue;
				function assertOwner() {
					if (owner.current !== ownerId) throw new Error("owner_mismatch");
				}
				try {
					await uploadMeetingAudio(api, recording, conversationId, recorder.readAudio, assertOwner);
					assertOwner();
					storage.set(key, "submitted");
					release();
					void query.invalidateQueries({ queryKey: keys.items.all() });
				} catch {
					const retry = Date.now() + RETRY_MS;
					attempts.current.set(key, retry);
					nextAttempt = Math.min(nextAttempt, retry);
				}
			}
		} finally {
			submitting.current = false;
			// Idle snapshots are stable. Wake only for a retry or the end of a resume window.
			if (pending.current !== undefined && owner.current) {
				const online = pending.current;
				pending.current = undefined;
				void submitSaved(online);
			} else if (owner.current === ownerId && Number.isFinite(nextAttempt)) {
				wake.current = setTimeout(() => void submitSaved(false), Math.max(0, nextAttempt - Date.now()));
			}
		}
	});
	useEffect(() => {
		if (!desktop && ownerId && ready && state.supported && state.recordings.length) void submitSaved(false);
	}, [desktop, ownerId, ready, state.supported, state.recordings]);
	useEffect(() => {
		if (desktop) return;
		const resume = () => void submitSaved(true);
		window.addEventListener("online", resume);
		return () => window.removeEventListener("online", resume);
	}, [desktop]);
	return release;
}

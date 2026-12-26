import type { MeetingRecord } from "@yonder/protocol";
import { useData } from "@yonder/ui-data";
import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import type { MeetingRecorderController, MeetingRecording, MeetingUploadJob } from "../features/meetings/index.ts";
import { submittedRecordingKey } from "../features/meetings/pending-recordings.ts";
import { removeLocalMeetingRecording } from "../lib/meeting-recorder.ts";

/** The remote copy can be losslessly compressed. Compare the complete timeline, not the encoded sizes. */
function retained(local: MeetingRecording, remote: MeetingRecord) {
	return (
		Boolean(remote.id) &&
		remote.status === "completed" &&
		remote.audioRetained === true &&
		remote.sourceState === "ended" &&
		remote.clientRecordingId === local.id &&
		remote.conversationId === local.conversationId &&
		remote.startedAt === local.startedAt &&
		remote.endedAt === local.endedAt &&
		remote.uploadedDurationMs === local.savedDurationMs &&
		remote.durationMs === local.savedDurationMs &&
		local.savedDurationMs > 0 &&
		local.segments.length === remote.segments.length &&
		local.segments.reduce((total, part) => total + part.durationMs, 0) === local.savedDurationMs &&
		local.segments.every((part, index) => {
			const copy = remote.segments[index];
			return (
				part.index === index &&
				copy?.index === index &&
				copy.uploaded === true &&
				part.durationMs > 0 &&
				copy.durationMs === part.durationMs &&
				Number.isSafeInteger(copy.byteLength) &&
				copy.byteLength > 0 &&
				copy.byteLength <= part.byteLength
			);
		})
	);
}

// Run once on upgrade/start, submission or reconnection. Never poll the server on recorder ticks.
export function useRecordingRelease(ownerId: string | null, recorder: MeetingRecorderController) {
	const { api, storage } = useData();
	const nativeJobs = useRef(new Map<string, MeetingUploadJob>());
	const kick = useRef<() => void>(() => {});
	const idle = recorder.ready && recorder.state.supported && !recorder.state.activeId;
	const check = useEffectEvent(async (owner: string, signal: AbortSignal) => {
		const groups = new Map<string, MeetingRecording[]>();
		for (const local of recorder.state.recordings) {
			if (
				local.ownerId !== owner ||
				!local.conversationId ||
				local.backup ||
				local.state !== "ended" ||
				local.endedAt === null ||
				local.error ||
				!local.segments.length
			)
				continue;
			if (local.transportMode) {
				if (storage.get(submittedRecordingKey(owner, local.id)) !== "1") continue;
			} else if (
				!nativeJobs.current.has(local.id) &&
				storage.get(`meeting-upload.${owner}.${local.id}`) !== "submitted"
			)
				continue;
			const list = groups.get(local.conversationId) ?? [];
			list.push(local);
			groups.set(local.conversationId, list);
		}
		let retry = false;
		for (const [conversationId, recordings] of groups) {
			if (signal.aborted) break;
			try {
				const { items } = await api.meetings(conversationId);
				for (const local of recordings) {
					if (signal.aborted) break;
					const matches = items.filter((item) => item.clientRecordingId === local.id);
					const remote = matches[0];
					if (!remote || matches.length !== 1) continue;
					const job = nativeJobs.current.get(local.id);
					if (job && (job.meetingId !== remote.id || job.conversationId !== conversationId)) continue;
					if (remote.status !== "completed") {
						if (remote.status !== "failed" && remote.status !== "unknown") retry = true;
						continue;
					}
					if (!retained(local, remote)) continue;
					const removed = await removeLocalMeetingRecording(owner, local.id).catch(() => false);
					if (!removed) retry = true;
				}
			} catch {
				retry = true;
			}
		}
		return retry;
	});
	useEffect(() => {
		if (ownerId) nativeJobs.current.clear();
	}, [ownerId]);
	useEffect(() => {
		if (!idle || !ownerId) return;
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout>;
		let running = false;
		let again = false;
		const delays = [30_000, 120_000, 600_000];
		let attempt = 0;
		async function run() {
			if (controller.signal.aborted) return;
			running = true;
			const retry = await check(ownerId as string, controller.signal).catch(() => true);
			running = false;
			if (controller.signal.aborted) return;
			if (again) schedule();
			else if (retry && attempt < delays.length) timer = setTimeout(run, delays[attempt++]);
		}
		function schedule() {
			clearTimeout(timer);
			again = running;
			attempt = 0;
			if (!running) timer = setTimeout(run, 1000);
		}
		kick.current = schedule;
		schedule();
		window.addEventListener("online", schedule);
		return () => {
			kick.current = () => {};
			clearTimeout(timer);
			controller.abort();
			window.removeEventListener("online", schedule);
		};
	}, [ownerId, idle]);
	return useCallback((jobs?: MeetingUploadJob[]) => {
		if (jobs)
			nativeJobs.current = new Map(
				jobs.filter((job) => job.state === "submitted").map((job) => [job.recordingId, job]),
			);
		kick.current();
	}, []);
}

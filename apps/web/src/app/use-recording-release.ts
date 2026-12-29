import { isClientRecordingId, MEETING_RECEIPT_BATCH_SIZE, type MeetingReceipt } from "@yonder/api-client";
import { useData } from "@yonder/ui-data";
import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import type { MeetingRecorderController, MeetingRecording, MeetingUploadJob } from "../features/meetings/index.ts";
import { submittedRecordingKey } from "../features/meetings/pending-recordings.ts";
import { removeLocalMeetingRecording } from "../lib/meeting-recorder.ts";

// Never choose one side of an ambiguous receipt or recording ID.
function uniqueBy<T>(rows: T[], key: (row: T) => string) {
	const index = new Map<string, T | null>();
	for (const row of rows) {
		const id = key(row);
		index.set(id, index.has(id) ? null : row);
	}
	return index;
}

/** The remote copy can be losslessly compressed. Compare the complete timeline, not the encoded sizes. */
function retained(local: MeetingRecording, remote: MeetingReceipt) {
	return (
		typeof remote.id === "string" &&
		remote.id.length > 0 &&
		remote.status === "completed" &&
		remote.audioRetained === true &&
		remote.mediaRetention === undefined &&
		remote.sourceState === "ended" &&
		remote.clientRecordingId === local.id &&
		remote.conversationId === local.conversationId &&
		remote.startedAt === local.startedAt &&
		remote.endedAt === local.endedAt &&
		remote.uploadedDurationMs === local.savedDurationMs &&
		remote.durationMs === local.savedDurationMs &&
		local.durationMs === local.savedDurationMs &&
		Number.isSafeInteger(local.startedAt) &&
		Number.isSafeInteger(local.endedAt) &&
		local.endedAt !== null &&
		local.endedAt >= local.startedAt &&
		local.savedDurationMs > 0 &&
		Array.isArray(remote.segments) &&
		local.segments.length === remote.segments.length &&
		local.segments.reduce((total, part) => total + part.durationMs, 0) === local.savedDurationMs &&
		local.segments.every((part, index) => {
			const copy = remote.segments[index];
			return (
				part.index === index &&
				copy?.index === index &&
				copy.uploaded === true &&
				Number.isSafeInteger(part.durationMs) &&
				part.durationMs > 0 &&
				Number.isSafeInteger(part.byteLength) &&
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
	const nativeJobs = useRef(new Map<string, MeetingUploadJob | null>());
	const kick = useRef<() => void>(() => {});
	const idle = recorder.ready && !recorder.busy && recorder.state.supported && !recorder.state.activeId;
	const latest = useEffectEvent((owner: string) => (ownerId === owner && idle ? recorder.state.recordings : null));
	const check = useEffectEvent(async (owner: string, signal: AbortSignal, released: Set<string>) => {
		const submitted = (local: MeetingRecording) => {
			if (
				local.ownerId !== owner ||
				local.backup ||
				local.state !== "ended" ||
				local.endedAt === null ||
				local.error ||
				!local.segments.length ||
				!isClientRecordingId(local.id)
			)
				return false;
			const job = nativeJobs.current.get(local.id);
			if (job === null || (job && (job.state !== "submitted" || job.conversationId !== local.conversationId)))
				return false;
			return local.transportMode
				? storage.get(submittedRecordingKey(owner, local.id)) === "1"
				: !!job || storage.get(`meeting-upload.${owner}.${local.id}`) === "submitted";
		};
		let snapshot = recorder.state.recordings;
		let records = uniqueBy(snapshot, (local) => local.id);
		const groups = new Map<string, string[]>();
		for (const local of records.values()) {
			if (!local?.conversationId || released.has(local.id) || !submitted(local)) continue;
			const list = groups.get(local.conversationId) ?? [];
			list.push(local.id);
			groups.set(local.conversationId, list);
		}
		let retry = false;
		for (const [conversationId, ids] of groups) {
			try {
				for (let offset = 0; offset < ids.length; offset += MEETING_RECEIPT_BATCH_SIZE) {
					if (signal.aborted) return false;
					const batch = ids.slice(offset, offset + MEETING_RECEIPT_BATCH_SIZE);
					const { items } = await api.meetingReceipts(conversationId, batch, signal, "release");
					if (signal.aborted) return false;
					// Older servers return their entire recent list. Check it once, and leave missing audio intact.
					const unfiltered = items.some((row) => !batch.includes(row.clientRecordingId));
					const receipts = uniqueBy(items, (item) => item.clientRecordingId);
					const meetings = uniqueBy(items, (item) => item.id);
					for (const id of unfiltered ? ids.slice(offset) : batch) {
						const remote = receipts.get(id);
						if (!remote || !meetings.get(remote.id)) continue;
						// The owner, recorder or native queue can change while awaiting a batch or a removal.
						const current = latest(owner);
						if (!current || signal.aborted) return false;
						if (snapshot !== current) {
							snapshot = current;
							records = uniqueBy(snapshot, (local) => local.id);
						}
						const local = records.get(id);
						if (local?.conversationId !== conversationId || !submitted(local)) continue;
						const job = nativeJobs.current.get(id);
						if (job && job.meetingId !== remote.id) continue;
						if (remote.status !== "completed") {
							if (remote.status !== "failed" && remote.status !== "unknown") retry = true;
							continue;
						}
						if (!retained(local, remote)) continue;
						if (await removeLocalMeetingRecording(owner, id).catch(() => false)) released.add(id);
						else retry = true;
					}
					if (unfiltered) break;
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
		const released = new Set<string>();
		let timer: ReturnType<typeof setTimeout>;
		let running = false;
		let again = false;
		const delays = [30_000, 120_000, 600_000];
		let attempt = 0;
		async function run() {
			if (controller.signal.aborted) return;
			running = true;
			const retry = await check(ownerId as string, controller.signal, released).catch(() => true);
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
		if (jobs) nativeJobs.current = uniqueBy(jobs, (job) => job.recordingId);
		kick.current();
	}, []);
}

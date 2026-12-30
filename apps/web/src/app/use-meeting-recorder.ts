import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
	type MeetingRecorderController,
	type MeetingRecorderInputs,
	type MeetingRecorderState,
	resumeDeadline,
} from "../features/meetings/index.ts";
import { isForeground, subscribeForeground } from "../lib/foreground.ts";
import { isTauri } from "../lib/keychain.ts";
import { macPermissionStatus, requestMacMicrophone } from "../lib/mac-permissions.ts";
import {
	EMPTY_RECORDER,
	invokeMeetingRecorder,
	meetingRecorderSupported,
	readMeetingAudio,
} from "../lib/meeting-recorder.ts";
import { isRecordingPollObserved, reportRecordingPoll } from "../lib/performance-hours.ts";
import { currentPlatform, isMacDesktopShell } from "../lib/platform.ts";
import { sameSegments } from "../lib/sync-meeting-live.ts";

// The native edge model preparation check runs at most once every 15 seconds.
export const IDLE_MEETING_MS = 15_000;

/** Keep one read in flight. A foreground, reconnect or user action can advance the next read. */
export function observeMeetingState(read: (signal: AbortSignal) => Promise<number>) {
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running = false;
	let again = false;
	async function poll() {
		running = true;
		const delay = await read(controller.signal).catch(() => 1000);
		running = false;
		if (!controller.signal.aborted) timer = setTimeout(poll, again ? 100 : delay);
		again = false;
	}
	function wake() {
		if (running) {
			again = true;
			return;
		}
		clearTimeout(timer);
		timer = setTimeout(poll, 100);
	}
	const unsubscribe = subscribeForeground(() => {
		if (isForeground()) wake();
	});
	window.addEventListener("online", wake);
	void poll();
	return {
		wake,
		dispose() {
			controller.abort();
			clearTimeout(timer);
			unsubscribe();
			window.removeEventListener("online", wake);
		},
	};
}

/** A shell without the plugin answers nothing, which is not a recording. */
function recorderState(value: unknown): MeetingRecorderState {
	const candidate = value as Partial<MeetingRecorderState> | null | undefined;
	return candidate && Array.isArray(candidate.recordings)
		? {
				supported: Boolean(candidate.supported),
				activeId: candidate.activeId ?? null,
				paused: Boolean(candidate.activeId && candidate.paused),
				...(candidate.activeId && candidate.foregroundOnly === true ? { foregroundOnly: true } : {}),
				pauseSupported: Boolean(candidate.pauseSupported),
				inputSelectionSupported: Boolean(candidate.inputSelectionSupported),
				...(candidate.activeId && !candidate.paused
					? {
							inputRecovering: candidate.inputRecovering === true,
							audioSilent: candidate.audioSilent === true,
							inputFallback: candidate.inputFallback === true,
						}
					: {}),
				...(candidate.activeId && typeof candidate.audioLevel === "number" && Number.isFinite(candidate.audioLevel)
					? { audioLevel: Math.max(0, Math.min(1, candidate.audioLevel)) }
					: {}),
				recordings: candidate.recordings,
			}
		: EMPTY_RECORDER;
}

// Native polls return newly allocated objects even while idle. Never serialize the full
// segment history or rerender the app frame just because a polling interval elapsed.
function unchanged(previous: MeetingRecorderState, next: MeetingRecorderState) {
	const { recordings: before, ...oldControls } = previous;
	const { recordings: after, ...controls } = next;
	if (before.length !== after.length || JSON.stringify(oldControls) !== JSON.stringify(controls)) return false;
	return before.every((recording, index) => {
		const candidate = after[index];
		if (recording === candidate) return true;
		if (!candidate) return false;
		const { segments, ...meta } = recording;
		const { segments: parts, ...nextMeta } = candidate;
		return JSON.stringify(meta) === JSON.stringify(nextMeta) && (segments === parts || sameSegments(segments, parts));
	});
}

// Only desktop advertises revisions. Older plugins, mobile and browser always send full lists.
type RecorderReply = MeetingRecorderState & {
	historyRevision?: number;
	activeOnly?: boolean;
	activeDurationMs?: number;
};
type ActiveHistory = {
	version: number;
	revision: number;
	index: number;
	recordings: MeetingRecorderState["recordings"];
};

// Desktop already indexes the active row. On full-list plugins only sample when
// the newest row is active, without searching older recordings for a resumed one.
function activeRow(state: MeetingRecorderState, ownerId: string, index = 0) {
	const row = state.recordings[index];
	if (
		state.supported &&
		!state.paused &&
		state.activeId &&
		row?.id === state.activeId &&
		row.ownerId === ownerId &&
		row.state === "recording" &&
		Array.isArray(row.segments) &&
		Number.isSafeInteger(row.durationMs) &&
		row.durationMs >= 0 &&
		row.durationMs >= row.savedDurationMs
	)
		return row;
}

function pollClock() {
	try {
		if (isForeground()) return performance.now();
	} catch {
		// Timing is optional.
	}
}

function recordPoll(
	start: number,
	end: number | undefined,
	durationMs: number,
	kind: Parameters<typeof reportRecordingPoll>[2],
) {
	if (end === undefined || !Number.isFinite(end - start) || end < start) return;
	try {
		reportRecordingPoll(end - start, durationMs, kind);
	} catch {
		// Diagnostics must not change capture or the next polling interval.
	}
}

const ERROR_CODES = new Set([
	"resume_expired",
	"permission_denied",
	"recording_busy",
	"owner_mismatch",
	"storage_failed",
	"audio_unavailable",
	"input_unavailable",
]);
function errorCode(error: unknown): string {
	const code = (error instanceof Error ? error.message : String(error)).split(":")[0] ?? "";
	if (code === "microphone_denied") return "permission_denied";
	if (code === "notifications_denied" || code === "notifications_disabled") return "notifications_required";
	if (code === "meeting_already_recording") return "recording_busy";
	if (code === "meeting_owner_mismatch" || code === "wrong_owner" || code === "meeting_recorder_wrongOwner")
		return "owner_mismatch";
	if (code === "meeting_microphone_unavailable" || code === "microphone_unavailable") return "audio_unavailable";
	if (code.startsWith("meeting_storage") || code === "meeting_recorder_storageFailed") return "storage_failed";
	return ERROR_CODES.has(code) ? code : "failed";
}

/** Unmounting a view never stops capture. */
export function useMeetingRecorder(
	ownerId: string | null,
	onActionError?: (code: string) => void,
): MeetingRecorderController & { recover: (recordingId: string) => Promise<void> } {
	const [state, setState] = useState<MeetingRecorderState>(EMPTY_RECORDER);
	const [stateOwner, setStateOwner] = useState(ownerId);
	const [ready, setReady] = useState(false);
	const [busy, setBusy] = useState(false);
	const owner = useRef(ownerId);
	const actionVersion = useRef(0);
	const actionPending = useRef(false);
	const wake = useRef<(() => void) | undefined>(undefined);
	owner.current = ownerId;
	const supported = meetingRecorderSupported();
	const pollingRow = useEffectEvent((index?: number) => {
		if (!ownerId || stateOwner !== ownerId || !ready || !state.activeId) return;
		try {
			if (isRecordingPollObserved() && isTauri()) return activeRow(state, ownerId, index);
		} catch {
			// A failed diagnostics check must not suppress a native poll.
		}
	});
	const publish = useEffectEvent((next: MeetingRecorderState) => {
		if (ready && stateOwner === ownerId && unchanged(state, next)) return state.recordings;
		setState(next);
		setStateOwner(ownerId);
		setReady(true);
		return next.recordings;
	});
	const reload = useCallback(async () => {
		if (!supported || !ownerId || owner.current !== ownerId || actionPending.current) return;
		const version = ++actionVersion.current;
		try {
			const next = recorderState(await invokeMeetingRecorder<unknown>("set_owner", { ownerId }));
			if (owner.current !== ownerId || version !== actionVersion.current) return;
			setState(next);
			setStateOwner(ownerId);
			setReady(true);
		} catch {
			// The recorder observer will check again.
		} finally {
			if (version === actionVersion.current) wake.current?.();
		}
	}, [ownerId, supported]);
	useEffect(() => {
		owner.current = ownerId;
		actionVersion.current++;
		actionPending.current = false;
		setState(EMPTY_RECORDER);
		setStateOwner(ownerId);
		setReady(!supported);
		setBusy(false);
		if (!supported || !ownerId) return;
		let first = true;
		let history: ActiveHistory | undefined;
		const observer = observeMeetingState(async (signal) => {
			const version = actionVersion.current;
			const command = first ? "set_owner" : "get_state";
			first = false;
			const previous = history?.version === version ? history : undefined;
			// A failed or stale read must not carry the old revision into the next request.
			history = undefined;
			const sampled = command === "get_state" && !actionPending.current ? pollingRow(previous?.index) : undefined;
			let start: number | undefined;
			let received = false;
			try {
				const current = previous?.recordings[previous.index];
				const knownActive =
					current?.state === "recording" && current.segments.length
						? { id: current.id, segmentCount: current.segments.length, inputId: current.inputId }
						: undefined;
				if (sampled) start = pollClock();
				const reply = await invokeMeetingRecorder<RecorderReply | null>(
					command,
					previous ? { ownerId, historyRevision: previous.revision, ...(knownActive && { knownActive }) } : { ownerId },
				);
				received = true;
				const end = start === undefined ? undefined : pollClock();
				if (signal.aborted || owner.current !== ownerId || version !== actionVersion.current) return 100;
				if (previous && !Array.isArray(reply?.recordings)) return 100;
				const next = recorderState(reply);
				const revision = reply?.historyRevision;
				const durationMs = reply?.activeDurationMs;
				if (reply?.activeOnly || durationMs !== undefined) {
					if (
						!reply?.activeOnly ||
						!previous ||
						revision !== previous.revision ||
						!next.supported ||
						!next.activeId ||
						current?.id !== next.activeId
					)
						return 100;
					let active = next.recordings[0];
					if (durationMs !== undefined) {
						if (
							!knownActive ||
							next.recordings.length ||
							!Number.isSafeInteger(durationMs) ||
							durationMs < current.savedDurationMs
						)
							return 100;
						active = { ...current, durationMs };
					} else if (
						next.recordings.length !== 1 ||
						active?.id !== next.activeId ||
						active.ownerId !== ownerId ||
						!Array.isArray(active.segments)
					)
						return 100;
					next.recordings = previous.recordings.slice();
					next.recordings[previous.index] = active;
					history = previous;
				} else if (next.activeId && revision !== undefined && Number.isSafeInteger(revision) && revision > 0) {
					const index = next.recordings.findIndex((item) => item.id === next.activeId);
					const active = next.recordings[index];
					if (active?.ownerId !== ownerId || !Array.isArray(active.segments)) return 100;
					history = { version, revision, index, recordings: next.recordings };
				}
				const recordings = publish(next);
				if (history) history.recordings = recordings;
				if (start !== undefined && sampled && next.activeId === sampled.id) {
					const row = activeRow(next, ownerId, history?.index);
					if (row)
						recordPoll(
							start,
							end,
							row.durationMs,
							durationMs !== undefined ? "progress" : reply?.activeOnly ? "active" : "full",
						);
				}
				if (next.activeId) return 100;
				// Another tab can write the browser store. A failed native update can resume an interruption.
				if (
					!isTauri() ||
					next.recordings.some((item) => item.state === "recording" || (resumeDeadline(item) ?? 0) > Date.now())
				)
					return 1000;
				return IDLE_MEETING_MS;
			} catch {
				if (
					!received &&
					start !== undefined &&
					sampled &&
					!signal.aborted &&
					owner.current === ownerId &&
					version === actionVersion.current
				)
					recordPoll(start, pollClock(), sampled.durationMs, "error");
				if (!signal.aborted) setReady(true);
				return 1000;
			}
		});
		wake.current = observer.wake;
		return () => {
			owner.current = null;
			wake.current = undefined;
			actionVersion.current++;
			observer.dispose();
		};
	}, [ownerId, supported]);
	const listInputs = useCallback(
		async (recordingId: string) => {
			if (!ownerId || owner.current !== ownerId) throw new Error("owner_mismatch");
			const inputs = await invokeMeetingRecorder<MeetingRecorderInputs>("list_inputs", { ownerId, recordingId });
			if (owner.current !== ownerId) throw new Error("owner_mismatch");
			return inputs;
		},
		[ownerId],
	);
	async function performAction(
		command: "start" | "stop" | "pause" | "resume" | "set_input",
		args: Record<string, unknown>,
		mayRequestPermission = true,
	) {
		if (!supported || !ownerId || owner.current !== ownerId || actionPending.current) return false;
		const version = ++actionVersion.current;
		const isCurrent = () => owner.current === ownerId && actionVersion.current === version;
		actionPending.current = true;
		setBusy(true);
		try {
			const capture = command === "start" || command === "resume";
			if (capture && isTauri() && currentPlatform() === "android") {
				// Android never restarts the microphone without an explicit user action.
				if (!mayRequestPermission) return false;
				let deadline: number | undefined;
				if (command === "resume" && state.activeId !== args.recordingId) {
					const row = state.recordings.find((r) => r.id === args.recordingId && r.ownerId === ownerId);
					deadline = row ? (resumeDeadline(row) ?? 0) : 0;
					if (Date.now() >= deadline) throw new Error("resume_expired");
				}
				const granted = await invokeMeetingRecorder<boolean>("request_microphone", {});
				if (!isCurrent()) return false;
				if (granted !== true) throw new Error("permission_denied");
				if (deadline !== undefined && Date.now() >= deadline) throw new Error("resume_expired");
			} else if (capture && isMacDesktopShell()) {
				const { microphone } = await macPermissionStatus();
				if (!isCurrent()) return false;
				const granted =
					microphone === "granted" ||
					(microphone === "default" && mayRequestPermission && (await requestMacMicrophone()));
				if (!isCurrent()) return false;
				if (!granted) throw new Error("permission_denied");
			}
			const next = recorderState(await invokeMeetingRecorder<unknown>(command, { ownerId, ...args }));
			if (!isCurrent()) return false;
			setState(next);
			return true;
		} catch (cause) {
			if (isCurrent() && command !== "set_input") onActionError?.(errorCode(cause));
			return false;
		} finally {
			if (isCurrent()) {
				actionVersion.current++;
				actionPending.current = false;
				setBusy(false);
				wake.current?.();
			}
		}
	}
	async function action(
		command: "start" | "stop" | "pause" | "resume",
		args: Record<string, unknown>,
		mayRequestPermission = true,
	) {
		await performAction(command, args, mayRequestPermission);
	}
	return {
		state: stateOwner === ownerId ? state : EMPTY_RECORDER,
		ready: stateOwner === ownerId && ready,
		busy: stateOwner === ownerId && busy,
		start: (title, conversationId, separateSpeakers, transportMode, backup) =>
			action("start", {
				title,
				...(conversationId ? { conversationId } : {}),
				...(separateSpeakers ? { separateSpeakers } : {}),
				...(transportMode ? { transportMode } : {}),
				...(backup ? { backup } : {}),
			}),
		stop: (recordingId) => performAction("stop", { recordingId }),
		pause: (recordingId) => action("pause", { recordingId }),
		resume: (recordingId) => action("resume", { recordingId }),
		recover: (recordingId) => action("resume", { recordingId }, false),
		listInputs,
		setInput: (recordingId, inputId) => performAction("set_input", { recordingId, inputId }),
		reload,
		readAudio: async (recordingId, segmentIndex) => {
			if (!ownerId || owner.current !== ownerId) throw new Error("owner_mismatch");
			const bytes = await readMeetingAudio(ownerId, recordingId, segmentIndex);
			if (owner.current !== ownerId) throw new Error("owner_mismatch");
			return bytes;
		},
	};
}

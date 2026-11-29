import {
	MEETING_MAX_DURATION_MS,
	MEETING_MAX_SEGMENTS,
	type MeetingRecorderState,
	type MeetingRecording,
	resumeDeadline,
} from "@yonder/feature-meetings";
import {
	isPhysicalInput,
	listMeetingInputs,
	openMeetingMicrophone,
	startMeetingMicrophone,
	stopMeetingMicrophone,
} from "./browser-meeting-inputs.ts";
import { listBrowserMeetings, readBrowserMeeting, saveBrowserMeeting } from "./browser-meeting-store.ts";
import { MEETING_PART_MS, MEETING_RATE, meetingWav } from "./browser-meeting-wav.ts";

const LOCK = "yonder-meeting-microphone";
const MAX_PART_MS = 5000;
const EMPTY_TAIL_WINDOW_MS = 250;
let owner: string | null = null;
let starting = false;
let active:
	| {
			record: MeetingRecording;
			paused: boolean;
			level(): number;
			duration(): number;
			pause(): Promise<void>;
			resume(): void;
			inputs(): ReturnType<typeof listMeetingInputs>;
			setInput(inputId: string): Promise<void>;
			stop(reason?: string): Promise<void>;
	  }
	| undefined;

export function browserMeetingSupported() {
	return (
		typeof MediaRecorder !== "undefined" &&
		typeof AudioContext !== "undefined" &&
		typeof OfflineAudioContext !== "undefined" &&
		typeof navigator.mediaDevices?.getUserMedia === "function" &&
		Boolean(navigator.locks && globalThis.indexedDB)
	);
}

function requireOwner(requested: unknown): string {
	if (!owner || owner !== requested) throw "owner_mismatch";
	return owner;
}

async function state(requested: string | null): Promise<MeetingRecorderState> {
	const result: MeetingRecorderState = {
		supported: browserMeetingSupported(),
		pauseSupported: true,
		inputSelectionSupported: typeof navigator.mediaDevices?.enumerateDevices === "function",
		activeId: null,
		audioLevel: 0,
		recordings: [],
	};
	if (!requested) return result;
	requireOwner(requested);
	result.recordings = await listBrowserMeetings(requested);
	if (!active && !starting && result.recordings.some((record) => record.state === "recording")) {
		await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
			if (!lock) return;
			for (const record of await listBrowserMeetings(requested)) {
				if (record.state === "recording") {
					await saveBrowserMeeting({
						...record,
						state: "interrupted",
						endedAt: record.savedAt ?? record.startedAt + record.savedDurationMs,
						error: "page_closed",
					});
				}
			}
		});
		result.recordings = await listBrowserMeetings(requested);
	}
	result.recordings.sort((a, b) => b.startedAt - a.startedAt);
	requireOwner(requested);
	if (active?.record.ownerId === requested) {
		result.activeId = active.record.id;
		result.paused = active.paused;
		result.audioLevel = active.level();
		const recording = result.recordings.find((item) => item.id === result.activeId);
		if (recording) recording.durationMs = active.duration();
	}
	result.recordings = result.recordings.filter(
		(record) => record.state !== "recording" || record.id === result.activeId,
	);
	return result;
}

async function capture(record: MeetingRecording, stream: MediaStream, context: AudioContext, release: () => void) {
	const decoder = new OfflineAudioContext(1, 1, MEETING_RATE);
	let source = context.createMediaStreamSource(stream);
	const analyser = context.createAnalyser();
	source.connect(analyser);
	const samples = new Float32Array(analyser.fftSize);
	let recorder: MediaRecorder;
	let writes = Promise.resolve();
	let timer: ReturnType<typeof setTimeout>;
	let failure: string | undefined;
	let finishing: Promise<void> | undefined;
	let partStarted = 0;
	const shortTails = new WeakSet<MediaRecorder>();
	const initialTrack = stream.getAudioTracks()[0];
	if (initialTrack?.readyState !== "live") throw "audio_unavailable";
	let track: MediaStreamTrack = initialTrack;
	let inputId = record.inputId;
	let switching = false;

	async function persist(chunks: Blob[]) {
		if (!chunks.length || failure === "storage_failed") return;
		const decoded = await decoder.decodeAudioData(await new Blob(chunks).arrayBuffer());
		const parts: Uint8Array<ArrayBuffer>[] = [];
		const next = { ...record, ...(inputId ? { inputId } : {}), segments: [...record.segments] };
		const maxFrames = Math.min(
			decoded.length,
			((MEETING_MAX_DURATION_MS - next.savedDurationMs) * MEETING_RATE) / 1000,
		);
		for (let start = 0; start < maxFrames && next.segments.length < MEETING_MAX_SEGMENTS; ) {
			const frames = Math.min((MEETING_RATE * MAX_PART_MS) / 1000, maxFrames - start);
			const durationMs = Math.floor((frames * 1000) / MEETING_RATE);
			if (!durationMs) break;
			const bytes = meetingWav(decoded, start, frames);
			parts.push(bytes);
			next.segments.push({ index: next.segments.length, durationMs, byteLength: bytes.length });
			next.savedDurationMs += durationMs;
			start += frames;
		}
		next.durationMs = next.savedDurationMs;
		next.savedAt = Date.now();
		if (parts.length) {
			await saveBrowserMeeting(next, parts);
			Object.assign(record, next);
		}
		if (next.segments.length >= MEETING_MAX_SEGMENTS || next.savedDurationMs >= MEETING_MAX_DURATION_MS)
			void stop().catch(() => {});
	}

	function interrupt(reason: string) {
		void stop(reason).catch(() => {});
	}
	const ended = () => interrupt("audio_interrupted");
	const inputEnded = () => interrupt(inputId ? "input_disconnected" : "audio_interrupted");
	const pageHidden = () => interrupt("page_closed");
	const suspended = () => interrupt("page_suspended");

	function closePart(part: MediaRecorder, userAction = false, startedAt = partStarted) {
		if (part.state === "inactive") return;
		if (userAction && performance.now() - startedAt < EMPTY_TAIL_WINDOW_MS) shortTails.add(part);
		part.stop();
	}

	function openPart(input = stream) {
		// Each stopped recorder produces a complete container. Timeslice blobs from one
		// continuous MediaRecorder cannot in general be decoded independently.
		const part = new MediaRecorder(input);
		const chunks: Blob[] = [];
		let completed: () => void;
		const stopped = new Promise<void>((resolve) => {
			completed = resolve;
		});
		part.ondataavailable = (event) => {
			if (event.data.size) chunks.push(event.data);
		};
		part.onstop = () => {
			completed();
			if (part === recorder && !finishing && !active?.paused) ended();
		};
		part.onerror = () => {
			if (part === recorder) ended();
		};
		part.start();
		clearTimeout(timer);
		recorder = part;
		partStarted = performance.now();
		writes = writes
			.then(() => stopped)
			.then(() => persist(chunks))
			.catch((cause) => {
				// Immediately after a rollover, Chromium can stop before the new container holds any samples.
				if (
					shortTails.has(part) &&
					record.segments.length &&
					cause instanceof DOMException &&
					cause.name === "EncodingError"
				)
					return;
				failure = cause === "storage_failed" ? "storage_failed" : "audio_interrupted";
				interrupt(failure);
			});
		timer = setTimeout(() => {
			if (performance.now() - partStarted > MEETING_PART_MS + 5000) {
				suspended();
				return;
			}
			try {
				closePart(part);
				openPart();
			} catch {
				ended();
			}
		}, MEETING_PART_MS);
	}

	function watchInput(watch: boolean) {
		if (watch) {
			track?.addEventListener("ended", inputEnded);
			track?.addEventListener("mute", inputEnded);
		} else {
			track?.removeEventListener("ended", inputEnded);
			track?.removeEventListener("mute", inputEnded);
		}
	}

	function stop(reason?: string) {
		if (finishing) return finishing;
		const endedAt = Math.max(record.startedAt, Date.now());
		clearTimeout(timer);
		document.removeEventListener("freeze", suspended);
		window.removeEventListener("pagehide", pageHidden);
		watchInput(false);
		closePart(recorder, !reason);
		stopMeetingMicrophone(stream);
		void context.close().catch(() => {});
		finishing = writes
			.then(() =>
				saveBrowserMeeting({
					...record,
					...(inputId ? { inputId } : {}),
					state: reason || failure || !record.segments.length ? "interrupted" : "ended",
					endedAt,
					error: failure ?? reason ?? (record.segments.length ? null : "audio_unavailable"),
				}),
			)
			.finally(() => {
				active = undefined;
				release();
			});
		return finishing;
	}

	async function setInput(nextId: string) {
		if (finishing || switching) throw "recording_busy";
		if (inputId === nextId) return;
		switching = true;
		let next: Awaited<ReturnType<typeof openMeetingMicrophone>> | undefined;
		let nextSource: MediaStreamAudioSourceNode | undefined;
		try {
			next = await openMeetingMicrophone(nextId);
			requireOwner(record.ownerId);
			if (finishing || !active) throw "recording_busy";
			if (next.track.muted) throw "input_unavailable";
			nextSource = context.createMediaStreamSource(next.stream);
			nextSource.connect(analyser);
			if (active.paused) next.track.enabled = false;
			else {
				const previous = recorder;
				const previousStarted = partStarted;
				// Keep capturing the old source until the new recorder has started successfully.
				openPart(next.stream);
				closePart(previous, true, previousStarted);
			}
			watchInput(false);
			source.disconnect();
			stopMeetingMicrophone(stream);
			({ stream, track } = next);
			source = nextSource;
			inputId = nextId;
			watchInput(true);
		} catch (cause) {
			nextSource?.disconnect();
			if (next) stopMeetingMicrophone(next.stream);
			throw cause;
		} finally {
			switching = false;
		}
	}

	await saveBrowserMeeting(record);
	requireOwner(record.ownerId);
	openPart();
	let resumedAt = performance.now();
	let elapsedBeforePause = record.savedDurationMs;
	active = {
		record,
		paused: false,
		stop,
		inputs: () => listMeetingInputs(inputId),
		setInput,
		async pause() {
			if (!active || active.paused) throw "recording_busy";
			elapsedBeforePause += performance.now() - resumedAt;
			active.paused = true;
			clearTimeout(timer);
			track.enabled = false;
			closePart(recorder, true);
			await writes;
			if (failure) throw failure;
		},
		resume() {
			if (!active?.paused || track.readyState !== "live") throw "audio_unavailable";
			track.enabled = true;
			active.paused = false;
			resumedAt = performance.now();
			openPart();
		},
		duration() {
			return elapsedBeforePause + (active?.paused ? 0 : performance.now() - resumedAt);
		},
		level() {
			if (finishing || active?.paused || context.state !== "running") return 0;
			analyser.getFloatTimeDomainData(samples);
			let peak = 0;
			for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
			return Math.min(1, peak);
		},
	};
	document.addEventListener("freeze", suspended);
	window.addEventListener("pagehide", pageHidden);
	watchInput(true);
	if (track.readyState !== "live" || track.muted) inputEnded();
}

async function start(
	ownerId: string,
	args: Record<string, unknown>,
	resumed?: MeetingRecording,
	requestedId = resumed?.inputId,
) {
	if (active || starting) throw "recording_busy";
	starting = true;
	let context: AudioContext | undefined;
	try {
		context = new AudioContext();
		const audio = context;
		void audio.resume().catch(() => {});
		await new Promise<void>((resolve, reject) => {
			void navigator.locks
				.request(LOCK, { ifAvailable: true }, async (lock) => {
					if (!lock) throw "recording_busy";
					requireOwner(ownerId);
					const { stream, inputId } = await startMeetingMicrophone(requestedId);
					await new Promise<void>((release, fail) => {
						const record: MeetingRecording = resumed ?? {
							id: crypto.randomUUID(),
							ownerId,
							title: String(args.title ?? "")
								.trim()
								.slice(0, 200),
							conversationId: typeof args.conversationId === "string" ? args.conversationId : null,
							...(args.separateSpeakers === true ? { separateSpeakers: true } : {}),
							...(args.transportMode === "live" || args.transportMode === "record"
								? { transportMode: args.transportMode }
								: {}),
							state: "recording",
							startedAt: Date.now(),
							endedAt: null,
							durationMs: 0,
							savedDurationMs: 0,
							sampleRate: MEETING_RATE,
							channels: 1,
							segments: [],
							error: null,
						};
						if (inputId) record.inputId = inputId;
						Promise.resolve()
							.then(() => {
								requireOwner(ownerId);
								return capture(record, stream, audio, release);
							})
							.then(resolve, (cause) => {
								stopMeetingMicrophone(stream);
								fail(cause);
							});
					});
				})
				.catch(reject);
		});
	} catch (cause) {
		void context?.close().catch(() => {});
		throw cause;
	} finally {
		starting = false;
	}
}

/** A page that was closed mid-recording can be continued by a click, while the window is open. */
async function interruptedRecording(ownerId: string, id: string): Promise<MeetingRecording> {
	await state(ownerId);
	const found = (await listBrowserMeetings(ownerId)).find((record) => record.id === id);
	const deadline = found ? resumeDeadline(found) : null;
	if (!found || deadline === null) throw "audio_unavailable";
	if (Date.now() >= deadline) throw "resume_expired";
	return { ...found, state: "recording", endedAt: null, error: null, savedAt: Date.now() };
}

/** Ending an interrupted recording is the user saying it is over: it can be transcribed now. */
async function finalizeInterrupted(ownerId: string, id: string) {
	const found = (await listBrowserMeetings(ownerId)).find((record) => record.id === id);
	if (found?.state !== "interrupted" || !found.segments.length) return;
	await saveBrowserMeeting({ ...found, state: "ended", error: null });
}

export async function browserMeetingCommand(command: string, args: Record<string, unknown>) {
	if (command === "set_owner") {
		const next = typeof args.ownerId === "string" ? args.ownerId : null;
		if (next !== owner) {
			owner = next;
			await active?.stop("owner_changed");
		}
		return await state(next);
	}
	const requested = requireOwner(args.ownerId);
	const recordingId = String(args.recordingId);
	switch (command) {
		case "start":
			await start(requested, args);
			break;
		case "stop":
			if (active?.record.id === args.recordingId && active?.record.ownerId === requested) await active.stop();
			else if (!active) await finalizeInterrupted(requested, recordingId);
			break;
		case "pause":
			if (!active || active.record.id !== args.recordingId || active.record.ownerId !== requested)
				throw "recording_busy";
			await active.pause();
			break;
		case "resume":
			if (!active) {
				await start(requested, {}, await interruptedRecording(requested, recordingId));
				break;
			}
			if (active.record.id !== args.recordingId || active.record.ownerId !== requested) throw "recording_busy";
			active.resume();
			break;
		case "list_inputs": {
			const current = active;
			if (current && (current.record.id !== recordingId || current.record.ownerId !== requested))
				throw "recording_busy";
			if (!current) await interruptedRecording(requested, recordingId);
			const result = await (current ? current.inputs() : listMeetingInputs());
			requireOwner(requested);
			return result;
		}
		case "set_input": {
			if (!isPhysicalInput(args.inputId)) throw "input_unavailable";
			if (!active) {
				await start(requested, {}, await interruptedRecording(requested, recordingId), args.inputId);
				break;
			}
			if (active.record.id !== recordingId || active.record.ownerId !== requested) throw "recording_busy";
			await active.setInput(args.inputId);
			break;
		}
		case "read_audio": {
			const bytes = await readBrowserMeeting(requested, recordingId, Number(args.segmentIndex));
			requireOwner(requested);
			return bytes;
		}
		case "get_state":
			break;
		default:
			throw "failed";
	}
	return await state(requested);
}

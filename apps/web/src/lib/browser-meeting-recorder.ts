import {
	MEETING_MAX_DURATION_MS,
	MEETING_MAX_SEGMENTS,
	type MeetingRecorderState,
	type MeetingRecording,
	resumeDeadline,
} from "../features/meetings/index.ts";
import {
	isPhysicalInput,
	listMeetingInputs,
	openMeetingMicrophone,
	startMeetingMicrophone,
	stopMeetingMicrophone,
} from "./browser-meeting-inputs.ts";
import { openBrowserMeetingPcm } from "./browser-meeting-pcm.ts";
import { browserMeetingPreview, readStoppedBrowserMeetingPreview } from "./browser-meeting-preview.ts";
import {
	listBrowserMeetings,
	readBrowserMeeting,
	removeBrowserMeeting,
	saveBrowserMeeting,
} from "./browser-meeting-store.ts";
import { MEETING_PART_MS, MEETING_RATE, pcm16WavHeader } from "./browser-meeting-wav.ts";

const LOCK = "yonder-meeting-microphone";
const PCM_BYTES_PER_MS = (MEETING_RATE * 2) / 1000;
const PART_BYTES = MEETING_PART_MS * PCM_BYTES_PER_MS;
let owner: string | null = null;
let starting = false;
let active:
	| {
			record: MeetingRecording;
			paused: boolean;
			level(): number;
			readPreview(readerId: string, release: boolean): Promise<Uint8Array>;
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
		typeof AudioContext !== "undefined" &&
		typeof AudioWorkletNode !== "undefined" &&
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
	const initialTrack = stream.getAudioTracks()[0];
	if (initialTrack?.readyState !== "live") throw "audio_unavailable";
	let track: MediaStreamTrack = initialTrack;
	let source = context.createMediaStreamSource(stream);
	const analyser = context.createAnalyser();
	source.connect(analyser);
	const preview = browserMeetingPreview(record, record.transportMode === "live");
	const samples = new Float32Array(analyser.fftSize);
	const pending = new Uint8Array(PART_BYTES);
	const baseDuration = record.savedDurationMs;
	const maximumBytes = (MEETING_MAX_DURATION_MS - baseDuration) * PCM_BYTES_PER_MS;
	let pendingBytes = 0;
	let capturedBytes = 0;
	let reservedSegments = record.segments.length;
	let writes = Promise.resolve();
	let failure: string | undefined;
	let finishing: Promise<void> | undefined;
	let graph: Awaited<ReturnType<typeof openBrowserMeetingPcm>> | undefined;
	let inputId = record.inputId;
	let switching = false;

	function checkpoint() {
		const durationMs = Math.floor(pendingBytes / PCM_BYTES_PER_MS);
		if (!durationMs || reservedSegments >= MEETING_MAX_SEGMENTS || failure) return;
		const header = pcm16WavHeader(pendingBytes);
		const wav = new Uint8Array(header.length + pendingBytes);
		wav.set(header);
		wav.set(pending.subarray(0, pendingBytes), header.length);
		pendingBytes = 0;
		reservedSegments++;
		writes = writes
			.then(async () => {
				if (failure === "storage_failed") return;
				const savedDurationMs = record.savedDurationMs + durationMs;
				const next = {
					...record,
					...(inputId ? { inputId } : {}),
					durationMs: savedDurationMs,
					savedDurationMs,
					savedAt: Date.now(),
					segments: [...record.segments, { index: record.segments.length, durationMs, byteLength: wav.length }],
				};
				await saveBrowserMeeting(next, [wav]);
				Object.assign(record, next);
			})
			.catch(() => {
				failure = "storage_failed";
				interrupt(failure);
			});
	}

	function captured(bytes: ArrayBuffer) {
		const input = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, maximumBytes - capturedBytes));
		let offset = 0;
		while (offset < input.byteLength && reservedSegments < MEETING_MAX_SEGMENTS && !failure) {
			const size = Math.min(input.byteLength - offset, PART_BYTES - pendingBytes);
			const part = input.subarray(offset, offset + size);
			if (record.transportMode === "live") preview.append(part, baseDuration + capturedBytes / PCM_BYTES_PER_MS);
			pending.set(part, pendingBytes);
			pendingBytes += size;
			capturedBytes += size;
			offset += size;
			if (pendingBytes === PART_BYTES) checkpoint();
		}
		if (reservedSegments >= MEETING_MAX_SEGMENTS || capturedBytes >= maximumBytes) void stop().catch(() => {});
	}

	function interrupt(reason: string) {
		void stop(reason).catch(() => {});
	}
	const ended = () => interrupt("audio_interrupted");
	const inputEnded = () => interrupt(inputId ? "input_disconnected" : "audio_interrupted");
	const pageHidden = () => interrupt("page_closed");
	const suspended = () => interrupt("page_suspended");
	const audioState = () => {
		if (context.state !== "running") suspended();
	};

	function watchInput(watch: boolean) {
		if (watch) {
			track.addEventListener("ended", inputEnded);
			track.addEventListener("mute", inputEnded);
		} else {
			track.removeEventListener("ended", inputEnded);
			track.removeEventListener("mute", inputEnded);
		}
	}

	function stop(reason?: string) {
		if (finishing) return finishing;
		const endedAt = Math.max(record.startedAt, Date.now());
		document.removeEventListener("freeze", suspended);
		window.removeEventListener("pagehide", pageHidden);
		context.removeEventListener("statechange", audioState);
		watchInput(false);
		const drained = graph?.flush("flush");
		stopMeetingMicrophone(stream);
		finishing = Promise.resolve(drained)
			.then(async (success) => {
				checkpoint();
				preview.finish();
				await writes;
				const error = failure ?? reason ?? (success && record.segments.length ? null : "audio_interrupted");
				await saveBrowserMeeting({
					...record,
					...(inputId ? { inputId } : {}),
					state: error ? "interrupted" : "ended",
					endedAt,
					error,
				});
			})
			.finally(() => {
				void context.close().catch(() => {});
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
			if (active.paused) next.track.enabled = false;
			nextSource.connect(analyser);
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
	graph = await openBrowserMeetingPcm(context, analyser, captured, ended);
	requireOwner(record.ownerId);
	active = {
		record,
		readPreview: preview.read,
		paused: false,
		stop,
		inputs: () => listMeetingInputs(inputId),
		setInput,
		async pause() {
			if (!active || active.paused || !graph) throw "recording_busy";
			active.paused = true;
			const flushed = await graph.flush("pause");
			track.enabled = false;
			checkpoint();
			await writes;
			if (!flushed) ended();
			if (failure) throw failure;
		},
		resume() {
			if (!active?.paused || track.readyState !== "live" || !graph) throw "audio_unavailable";
			track.enabled = true;
			active.paused = false;
			graph.resume();
		},
		duration: () => baseDuration + Math.floor(capturedBytes / PCM_BYTES_PER_MS),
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
	context.addEventListener("statechange", audioState);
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
		await audio.resume();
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
							...(args.backup ? { backup: args.backup as MeetingRecording["backup"] & object } : {}),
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
		case "remove_local_recording":
			if (active || starting) return false;
			return removeBrowserMeeting(requested, recordingId);
		case "read_audio": {
			const bytes = await readBrowserMeeting(requested, recordingId, Number(args.segmentIndex));
			requireOwner(requested);
			return bytes;
		}
		case "read_preview_audio": {
			const reader = String(args.readerId);
			const release = args.release === true;
			const tail = readStoppedBrowserMeetingPreview(requested, recordingId, reader, release);
			const current = active?.record.id === recordingId && active.record.transportMode === "live" ? active : undefined;
			const bytes = await (tail ?? current?.readPreview(reader, release) ?? new Uint8Array());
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

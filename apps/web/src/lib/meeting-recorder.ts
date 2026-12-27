import type { MeetingRecorderState } from "../features/meetings/index.ts";
import { browserMeetingCommand, browserMeetingSupported } from "./browser-meeting-recorder.ts";
import { isContactWindow } from "./contact-window.ts";
import { isTauri } from "./keychain.ts";

export const EMPTY_RECORDER: MeetingRecorderState = { supported: false, activeId: null, recordings: [] };

export function meetingRecorderSupported(): boolean {
	return isTauri() ? !isContactWindow() : browserMeetingSupported();
}

export async function invokeMeetingRecorder<T>(command: string, args: Record<string, unknown>): Promise<T> {
	if (!isTauri()) return (await browserMeetingCommand(command, args)) as T;
	const { invoke } = await import("@tauri-apps/api/core");
	return invoke<T>(`plugin:meeting-recorder|${command}`, args);
}

export async function resetMeetingRecorder(): Promise<void> {
	if (meetingRecorderSupported()) await invokeMeetingRecorder("set_owner", { ownerId: null });
}

export async function readMeetingAudio(
	ownerId: string,
	recordingId: string,
	segmentIndex: number,
): Promise<Uint8Array> {
	const bytes = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("read_audio", {
		ownerId,
		recordingId,
		segmentIndex,
	});
	return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export async function readMeetingPreviewAudio(
	ownerId: string,
	recordingId: string,
	readerId: string,
	release = false,
): Promise<Uint8Array> {
	const bytes = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("read_preview_audio", {
		ownerId,
		recordingId,
		readerId,
		release,
	});
	return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export async function removeLocalMeetingRecording(ownerId: string, recordingId: string): Promise<boolean> {
	return invokeMeetingRecorder<boolean>("remove_local_recording", { ownerId, recordingId });
}

export interface SystemAudioState {
	supported: boolean;
	active: boolean;
	recordingId: string | null;
	meetingId: string | null;
	sourceId: string | null;
	audioLevel: number;
	durationMs: number;
	segmentCount: number;
	error: string | null;
}

export async function systemAudioSupported(): Promise<boolean> {
	if (!isTauri()) return false;
	return invokeMeetingRecorder<boolean>("system_audio_supported", {});
}

export async function startSystemAudio(
	ownerId: string,
	meetingId: string,
	sourceId: string,
	title: string,
	conversationId: string,
	firstSegmentIndex: number,
): Promise<SystemAudioState> {
	return invokeMeetingRecorder<SystemAudioState>("system_audio_start", {
		ownerId,
		meetingId,
		sourceId,
		title,
		conversationId,
		firstSegmentIndex,
	});
}

export function systemAudioState(ownerId: string): Promise<SystemAudioState> {
	return invokeMeetingRecorder<SystemAudioState>("system_audio_state", { ownerId });
}

export async function stopSystemAudio(ownerId: string): Promise<SystemAudioState> {
	return invokeMeetingRecorder<SystemAudioState>("system_audio_stop", { ownerId });
}

export async function readSystemAudio(ownerId: string, recordingId: string, segmentIndex: number): Promise<Uint8Array> {
	const bytes = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("read_system_audio", {
		ownerId,
		recordingId,
		segmentIndex,
	});
	return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export async function readSystemAudioPreview(
	ownerId: string,
	recordingId: string,
	readerId: string,
	release = false,
): Promise<Uint8Array> {
	const bytes = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>("read_system_preview_audio", {
		ownerId,
		recordingId,
		readerId,
		release,
	});
	return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

export async function removeSystemAudioRecording(ownerId: string, recordingId: string): Promise<boolean> {
	if (!isTauri()) return false;
	return invokeMeetingRecorder<boolean>("remove_system_audio_recording", { ownerId, recordingId });
}

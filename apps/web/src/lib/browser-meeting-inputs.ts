import type { MeetingRecorderInputs } from "../features/meetings/index.ts";

export function isPhysicalInput(id: unknown): id is string {
	return typeof id === "string" && Boolean(id) && id !== "default" && id !== "communications";
}

async function audioInputs() {
	return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audioinput");
}

export async function listMeetingInputs(currentId?: string): Promise<MeetingRecorderInputs> {
	const inputs = (await audioInputs())
		.filter((device) => isPhysicalInput(device.deviceId))
		.map((device) => ({ id: device.deviceId, label: device.label }));
	return { currentId: inputs.some((input) => input.id === currentId) ? (currentId ?? null) : null, inputs };
}

export function stopMeetingMicrophone(stream: MediaStream) {
	for (const track of stream.getTracks()) track.stop();
}

export async function openMeetingMicrophone(inputId?: string) {
	const stream = await navigator.mediaDevices
		.getUserMedia({ audio: { echoCancellation: true, ...(inputId ? { deviceId: { exact: inputId } } : {}) } })
		.catch((cause) => {
			throw cause?.name === "NotAllowedError"
				? "permission_denied"
				: inputId
					? "input_unavailable"
					: "audio_unavailable";
		});
	const track = stream.getAudioTracks()[0];
	if (track?.readyState !== "live" || (inputId && track.getSettings().deviceId !== inputId)) {
		stopMeetingMicrophone(stream);
		throw inputId ? "input_unavailable" : "audio_unavailable";
	}
	return { stream, track };
}

export async function startMeetingMicrophone(inputId?: string) {
	const input = await openMeetingMicrophone(inputId);
	const { deviceId, groupId } = input.track.getSettings();
	if (isPhysicalInput(deviceId)) return { ...input, inputId: deviceId };
	if (!deviceId || typeof navigator.mediaDevices.enumerateDevices !== "function")
		return { ...input, inputId: undefined };
	// Chromium can open a default alias that follows system routing. Match its group to open the actual device.
	const devices = await audioInputs().catch(() => []);
	const group = groupId || devices.find((device) => device.deviceId === deviceId)?.groupId;
	const physical = group && devices.find((device) => device.groupId === group && isPhysicalInput(device.deviceId));
	if (!physical) return { ...input, inputId: undefined };
	stopMeetingMicrophone(input.stream);
	return { ...(await openMeetingMicrophone(physical.deviceId)), inputId: physical.deviceId };
}

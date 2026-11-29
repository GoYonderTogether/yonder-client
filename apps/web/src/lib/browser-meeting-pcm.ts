import { voiceWorklet } from "./voice-input.ts";

export async function openBrowserMeetingPcm(
	context: AudioContext,
	source: AudioNode,
	onFrame: (frame: ArrayBuffer) => void,
	onError: () => void,
) {
	const script = URL.createObjectURL(new Blob([voiceWorklet], { type: "text/javascript" }));
	await context.audioWorklet.addModule(script).finally(() => URL.revokeObjectURL(script));
	const worklet = new AudioWorkletNode(context, "voice-input");
	let flushed: (() => void) | undefined;
	worklet.addEventListener("processorerror", onError);
	worklet.port.onmessage = ({ data }: MessageEvent<ArrayBuffer | "flushed">) => {
		if (data === "flushed") flushed?.();
		else if (data instanceof ArrayBuffer) onFrame(data);
	};
	source.connect(worklet).connect(context.destination);
	return {
		flush(command: "pause" | "flush") {
			return new Promise<boolean>((resolve) => {
				const deadline = setTimeout(() => resolve(false), 200);
				flushed = () => {
					clearTimeout(deadline);
					flushed = undefined;
					resolve(true);
				};
				worklet.port.postMessage(command);
			});
		},
		resume() {
			worklet.port.postMessage("resume");
		},
	};
}

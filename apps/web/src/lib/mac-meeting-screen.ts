import { invokeMeetingRecorder } from "./meeting-recorder.ts";

const nativeScreenTokens = new WeakMap<MediaStream, string>();

export function macScreenToken(stream: MediaStream): string | undefined {
	return nativeScreenTokens.get(stream);
}

// WKWebView can expose getDisplayMedia while refusing to display a picker.
// Only the system picker can grant a new stream, and it never supplies audio.
export async function macMeetingScreen(signal: AbortSignal) {
	const token = crypto.randomUUID();
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context || !canvas.captureStream) throw new Error("screen_unsupported");
	let timer: ReturnType<typeof setTimeout> | undefined;
	let closed = false;
	let stream: MediaStream | undefined;
	function close() {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		window.removeEventListener("pagehide", close);
		signal.removeEventListener("abort", close);
		void invokeMeetingRecorder("screen_close", { token }).catch(() => {});
		for (const track of stream?.getTracks() ?? []) track.stop();
	}
	async function readFrame(command: "screen_open" | "screen_frame") {
		const bytes = await invokeMeetingRecorder<ArrayBuffer | number[] | Uint8Array>(command, { token });
		return bytes instanceof ArrayBuffer ? bytes : Uint8Array.from(bytes).buffer;
	}
	async function draw(frame: ArrayBuffer) {
		const bitmap = await createImageBitmap(new Blob([frame], { type: "image/jpeg" }));
		try {
			if (!canvas.width || !stream) {
				canvas.width = bitmap.width;
				canvas.height = bitmap.height;
			}
			context?.drawImage(bitmap, 0, 0);
		} finally {
			bitmap.close();
		}
	}
	async function poll() {
		if (closed) return;
		try {
			// Do not queue frames while the WebView is busy. An empty reply means
			// the screen is static, so retain the last frame for the recorder.
			const frame = await readFrame("screen_frame");
			if (closed) return;
			if (frame.byteLength) await draw(frame);
			else context?.drawImage(canvas, 0, 0);
			if (!closed) timer = setTimeout(poll, 80);
		} catch {
			if (closed) return;
			// stop() alone does not fire the ended event. Finalize a running clip
			// through the same path as a user stopping sharing in the OS.
			stream?.getVideoTracks()[0]?.dispatchEvent(new Event("ended"));
			close();
		}
	}
	window.addEventListener("pagehide", close);
	signal.addEventListener("abort", close, { once: true });
	try {
		const first = await readFrame("screen_open");
		if (closed) throw new DOMException("", "AbortError");
		await draw(first);
		if (closed) throw new DOMException("", "AbortError");
		stream = canvas.captureStream(12);
		nativeScreenTokens.set(stream, token);
		for (const track of stream.getTracks()) track.addEventListener("ended", close, { once: true });
		timer = setTimeout(poll, 80);
		return stream;
	} catch (error) {
		close();
		throw error;
	}
}

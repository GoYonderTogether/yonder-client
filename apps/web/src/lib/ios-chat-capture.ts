import { isTauri } from "./keychain.ts";

export function isIosChatCaptureSupported() {
	return (
		isTauri() &&
		(/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
			(/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
	);
}

async function bounded<T>(request: Promise<T>, ms = 2000) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			request,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error("capture_timeout")), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** One read at a time. Native drains the remaining buffers on finish, including a short tail. */
export async function startIosChatCapture({
	onFrame,
	onInterrupted,
	signal,
}: {
	onFrame: (data: ArrayBuffer) => void;
	onInterrupted: () => void;
	signal: AbortSignal;
}) {
	if (!isIosChatCaptureSupported()) return;
	const { invoke } = await import("@tauri-apps/api/core");
	signal.throwIfAborted();
	const session = crypto.getRandomValues(new Uint32Array(1))[0];
	const request = (action: "start" | "read" | "finish" | "cancel") =>
		invoke<ArrayBuffer | number[]>("ios_chat_pcm", { session, action });
	const close = () => void request("cancel").catch(() => {});
	let stopped = false;
	let finishing = false;
	let timer: ReturnType<typeof setTimeout>;
	let reading = Promise.resolve();
	let heard = false;
	let lastFrame = performance.now();

	function cancel() {
		if (stopped) return;
		stopped = true;
		clearTimeout(timer);
		signal.removeEventListener("abort", cancel);
		close();
	}
	function deliver(raw: ArrayBuffer | number[]) {
		if (stopped) return;
		// iOS can use the WKWebView postMessage IPC transport instead of fetch.
		const bytes = Array.isArray(raw) ? new Uint8Array(raw).buffer : raw;
		if (!(bytes instanceof ArrayBuffer) || bytes.byteLength % 2) throw new Error("invalid_pcm");
		if (bytes.byteLength) {
			heard = true;
			lastFrame = performance.now();
			onFrame(bytes);
		} else if (performance.now() - lastFrame > 2500) throw new Error("capture_stalled");
	}
	function schedule() {
		timer = setTimeout(
			() => {
				reading = bounded(request("read"))
					.then(deliver)
					.then(() => {
						if (!stopped && !finishing) schedule();
					})
					.catch(() => {
						if (stopped) return;
						cancel();
						onInterrupted();
					});
			},
			heard ? 60 : 20,
		);
	}
	async function finish() {
		if (finishing || stopped) return false;
		finishing = true;
		clearTimeout(timer);
		try {
			// IPC commands can reach the main queue out of order. Wait only for
			// the in-flight read; if it stalls, cancel rather than record past release.
			await bounded(reading, 150);
			if (stopped) return false;
			deliver(await bounded(request("finish")));
			return !stopped;
		} catch {
			cancel();
			return false;
		} finally {
			stopped = true;
			signal.removeEventListener("abort", cancel);
		}
	}
	// Long-pressing the editor can bypass the voice mode permission preflight.
	try {
		await invoke("prepare_chat_microphone");
	} catch (error) {
		if (error === "Command prepare_chat_microphone not found") return;
		throw error;
	}
	signal.throwIfAborted();
	signal.addEventListener("abort", cancel, { once: true });
	const started = request("start");
	try {
		await bounded(started);
		signal.throwIfAborted();
	} catch (error) {
		signal.removeEventListener("abort", cancel);
		if (error === "Command ios_chat_pcm not found" || error === "capture_unavailable") return;
		if (error === "microphone_permission_denied") throw new DOMException("Microphone denied", "NotAllowedError");
		// An abort or a timeout can overtake the start command on its way to the main queue.
		if (!stopped) close();
		void started.then(close, () => {});
		throw error;
	}
	lastFrame = performance.now();
	schedule();
	return { cancel, finish };
}

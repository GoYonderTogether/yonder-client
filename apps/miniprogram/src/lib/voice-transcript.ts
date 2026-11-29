import Taro from "@tarojs/taro";
import { client, newNonce } from "./runtime";

export function openVoiceTranscript(callbacks: {
	ready(): void;
	preview(text: string): void;
	done(text: string): void;
	failed(): void;
}) {
	const sessionId = newNonce();
	const sentences = new Map<number, { text: string; final: boolean }>();
	let task: Taro.SocketTask | undefined;
	let closed = false;
	let ready = false;
	let finishing = false;
	let timer = setTimeout(fail, 10_000);
	const token = client.accessToken;
	const url = `${client.baseUrl.replace(/^http/, "ws")}/v1/audio/transcriptions/realtime?token=${encodeURIComponent(token ?? "")}`;
	const text = () =>
		[...sentences]
			.sort(([left], [right]) => left - right)
			.map(([, sentence]) => sentence.text)
			.join("");
	function close() {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		task?.close({ code: 1000 });
	}
	function fail() {
		if (closed) return;
		close();
		callbacks.failed();
	}
	function send(data: string | ArrayBuffer) {
		if (!closed) task?.send({ data, fail });
	}
	void Promise.resolve()
		.then(() => {
			if (!token) throw new Error("missing session");
			return Taro.connectSocket({ url, header: { Origin: client.baseUrl } });
		})
		.then((socket) => {
			if (closed) {
				socket.close({ code: 1000 });
				return;
			}
			task = socket;
			socket.onOpen(() => send(JSON.stringify({ type: "start", sessionId, format: "pcm", sampleRate: 16000 })));
			socket.onClose(fail);
			socket.onError(fail);
			socket.onMessage(({ data }) => {
				if (closed || typeof data !== "string") return;
				try {
					const message = JSON.parse(data);
					if (message?.type === "error") return fail();
					if (message?.sessionId !== sessionId) return;
					if (message.type === "ready" && !ready) {
						ready = true;
						clearTimeout(timer);
						callbacks.ready();
					} else if (message.type === "done" && finishing) {
						if ([...sentences.values()].some((sentence) => !sentence.final)) return fail();
						close();
						callbacks.done(text().trim());
					} else if (
						ready &&
						message.type === "transcript" &&
						Number.isSafeInteger(message.sentenceId) &&
						typeof message.text === "string" &&
						!sentences.get(message.sentenceId)?.final
					) {
						sentences.set(message.sentenceId, { text: message.text, final: message.final === true });
						callbacks.preview(text());
					}
				} catch {
					fail();
				}
			});
		})
		.catch(fail);
	return {
		frame(data: ArrayBuffer) {
			if (ready && !finishing && data.byteLength) send(data);
		},
		finish() {
			if (closed || !ready || finishing) return;
			finishing = true;
			timer = setTimeout(fail, 5000);
			send(JSON.stringify({ type: "finish" }));
		},
		cancel() {
			if (ready) send(JSON.stringify({ type: "cancel" }));
			close();
		},
	};
}

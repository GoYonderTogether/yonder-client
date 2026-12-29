const SAMPLE_RATE = 16_000;
const STARTUP_MS = 5_000;
export const MEETING_STARTUP_MS = 16_000;
const FINISH_MS = 10_000;
export const MEETING_FINISH_MS = 41_000;
const MAX_BACKLOG_BYTES = (SAMPLE_RATE * 2 * STARTUP_MS) / 1000;

type TranscriptEvent = {
	type?: unknown;
	reason?: unknown;
	sessionId?: unknown;
	sentenceId?: unknown;
	text?: unknown;
	final?: unknown;
	startMs?: unknown;
	endMs?: unknown;
	throughMs?: unknown;
	durableThroughMs?: unknown;
};

export type VoiceSentence = {
	sentenceId: number;
	text: string;
	final: boolean;
	startMs?: number;
	endMs?: number;
};

export type VoiceStreamPosition = {
	startMs?: number;
	throughMs?: number;
	durableThroughMs?: number;
};

/** The recorder retains its audio until a complete transcript is acknowledged. */
export function startVoiceTranscript(
	openSocket: () => WebSocket,
	onText: (text: string) => void,
	options?: {
		startMs: number;
		onSentence: (sentence: VoiceSentence) => void;
		onError?: (reason: string) => void;
		onPosition?: (kind: "ready" | "ack", position: VoiceStreamPosition) => void;
	},
	conversationId?: string,
	gesture?: "hold",
) {
	let resolve: (text: string | undefined) => void = () => {};
	const result = new Promise<string | undefined>((settle) => {
		resolve = settle;
	});
	let resolveReady: (ready: boolean) => void = () => {};
	const readiness = new Promise<boolean>((settle) => {
		resolveReady = settle;
	});
	let socket: WebSocket;
	let sessionId: string;
	try {
		sessionId = crypto.randomUUID();
		socket = openSocket();
	} catch {
		resolve(undefined);
		resolveReady(false);
		return { frame: (_data: ArrayBuffer) => {}, stop: () => {}, finish: () => result, ready: readiness, result };
	}

	let closed = false;
	let ready = false;
	let finishing = false;
	let text = "";
	const pending: ArrayBuffer[] = [];
	let pendingBytes = 0;
	const sentences = new Map<number, { text: string; final: boolean }>();
	let failure: "timeout" | "connection" | undefined;
	function fail(reason: NonNullable<typeof failure>) {
		if (closed) return;
		failure = reason;
		stop();
	}
	let timeout = setTimeout(() => fail("timeout"), options ? MEETING_STARTUP_MS : STARTUP_MS);

	function stop() {
		if (options && !closed && socket.readyState === WebSocket.OPEN) {
			try {
				socket.send(JSON.stringify({ type: "cancel" }));
			} catch {
				/* Closing also cancels the stream. */
			}
		}
		complete(undefined);
	}

	function complete(finalText: string | undefined) {
		if (closed) return;
		closed = true;
		clearTimeout(timeout);
		pending.length = 0;
		sentences.clear();
		socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
		if (socket.readyState < WebSocket.CLOSING) socket.close();
		resolve(finalText);
		resolveReady(false);
	}

	function send(data: string | ArrayBuffer) {
		if (closed) return;
		const size = typeof data === "string" ? data.length : data.byteLength;
		if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount + size > MAX_BACKLOG_BYTES) {
			stop();
			return;
		}
		try {
			socket.send(data);
		} catch {
			stop();
		}
	}

	socket.onopen = () =>
		send(
			JSON.stringify({
				type: "start",
				sessionId,
				format: "pcm",
				sampleRate: SAMPLE_RATE,
				...(!options && gesture === "hold" ? { holdToTalk: true } : {}),
				...(options ? { startMs: options.startMs } : conversationId ? { conversationId } : {}),
			}),
		);
	socket.onclose = socket.onerror = () => fail("connection");
	socket.onmessage = (event) => {
		if (closed) return;
		try {
			const message: TranscriptEvent | null = JSON.parse(event.data);
			if (message?.type === "error") {
				if (message.sessionId !== undefined && message.sessionId !== sessionId) return;
				if (typeof message.reason === "string" && /^[a-z0-9_]{1,80}$/u.test(message.reason))
					options?.onError?.(message.reason);
				stop();
				return;
			}
			if (message?.sessionId !== sessionId) return;
			if (options?.onPosition && (message.type === "ready" || message.type === "ack")) {
				const numeric = (value: unknown): value is number =>
					typeof value === "number" && Number.isFinite(value) && value >= 0;
				options.onPosition(message.type, {
					...(numeric(message.startMs) ? { startMs: message.startMs } : {}),
					...(numeric(message.throughMs) ? { throughMs: message.throughMs } : {}),
					...(numeric(message.durableThroughMs) ? { durableThroughMs: message.durableThroughMs } : {}),
				});
			}
			if (message.type === "ready" && !ready) {
				ready = true;
				resolveReady(true);
				clearTimeout(timeout);
				if (finishing) timeout = setTimeout(() => fail("timeout"), FINISH_MS);
				for (const data of pending) send(data);
				pending.length = 0;
				if (finishing) send(JSON.stringify({ type: "finish" }));
				return;
			}
			if (message.type === "done" && finishing && ready) {
				complete([...sentences.values()].every((sentence) => sentence.final) ? text.trim() : undefined);
				return;
			}
			if (
				!ready ||
				message.type !== "transcript" ||
				typeof message.sentenceId !== "number" ||
				!Number.isSafeInteger(message.sentenceId) ||
				typeof message.text !== "string" ||
				sentences.get(message.sentenceId)?.final
			)
				return;
			sentences.set(message.sentenceId, { text: message.text, final: message.final === true });
			if (options) {
				options.onSentence({
					sentenceId: message.sentenceId,
					text: message.text,
					final: message.final === true,
					...(typeof message.startMs === "number" && Number.isFinite(message.startMs)
						? { startMs: message.startMs }
						: {}),
					...(typeof message.endMs === "number" && Number.isFinite(message.endMs) ? { endMs: message.endMs } : {}),
				});
			} else {
				text = [...sentences]
					.sort(([left], [right]) => left - right)
					.map(([, sentence]) => sentence.text)
					.join("");
				onText(text);
			}
		} catch {
			stop();
		}
	};

	return {
		get failure() {
			return failure;
		},
		frame(data: ArrayBuffer) {
			if (closed || finishing || data.byteLength === 0) return;
			if (ready) {
				send(data);
				return;
			}
			pendingBytes += data.byteLength;
			if (pendingBytes > MAX_BACKLOG_BYTES) stop();
			else pending.push(data);
		},
		finish() {
			if (!finishing && !closed) {
				if (options && !ready) {
					stop();
					return result;
				}
				finishing = true;
				if (ready) {
					clearTimeout(timeout);
					timeout = setTimeout(() => fail("timeout"), options ? MEETING_FINISH_MS : FINISH_MS);
					send(JSON.stringify({ type: "finish" }));
				}
			}
			return result;
		},
		stop,
		ready: readiness,
		result,
	};
}

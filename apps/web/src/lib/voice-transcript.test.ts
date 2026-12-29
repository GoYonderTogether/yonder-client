import { afterEach, expect, test, vi } from "vitest";
import { startVoiceTranscript } from "./voice-transcript.ts";

class TestSocket {
	readyState: number = WebSocket.CONNECTING;
	bufferedAmount = 0;
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: (() => void) | null = null;
	onerror: (() => void) | null = null;
	send = vi.fn<(data: string | ArrayBuffer) => void>();
	close = vi.fn();

	open() {
		this.readyState = WebSocket.OPEN;
		this.onopen?.();
	}

	receive(value: object) {
		this.onmessage?.({ data: JSON.stringify(value) });
	}
}

afterEach(() => vi.useRealTimers());

test("a single socket sends the opening audio, revises partial sentences, and stops on release", () => {
	const socket = new TestSocket();
	const onText = vi.fn();
	const preview = startVoiceTranscript(() => socket as unknown as WebSocket, onText);
	const first = new ArrayBuffer(3200);
	const second = new ArrayBuffer(3200);
	preview.frame(first);
	socket.open();
	const request = socket.send.mock.calls[0]?.[0];
	if (typeof request !== "string") throw new Error("The preview did not start a session");
	const start = JSON.parse(request);
	expect(start).toMatchObject({ type: "start", format: "pcm", sampleRate: 16_000 });
	expect(start).not.toHaveProperty("holdToTalk");
	preview.frame(second);
	expect(socket.send.mock.calls).toEqual([[request]]);
	socket.receive({ type: "ready", sessionId: "other" });
	expect(socket.send.mock.calls).toEqual([[request]]);
	socket.receive({ type: "ready", sessionId: start.sessionId });
	expect(socket.send.mock.calls).toEqual([[request], [first], [second]]);
	const transcript = { type: "transcript", sessionId: start.sessionId };
	socket.receive({ ...transcript, sentenceId: 2, text: "世界" });
	socket.receive({ ...transcript, sentenceId: 1, text: "你" });
	socket.receive({ ...transcript, sentenceId: 1, text: "你好，", final: true });
	socket.receive({ ...transcript, sentenceId: 1, text: "你" });
	expect(onText.mock.calls).toEqual([["世界"], ["你世界"], ["你好，世界"]]);
	const queuedMessage = socket.onmessage;
	preview.stop();
	preview.stop();
	queuedMessage?.({ data: JSON.stringify({ ...transcript, sentenceId: 3, text: "迟到" }) });
	preview.frame(second);
	expect(socket.close).toHaveBeenCalledOnce();
	expect(socket.send).toHaveBeenCalledTimes(3);
	expect(onText).toHaveBeenCalledTimes(3);
});

test("an unavailable preview abandons its audio buffer without surfacing a recording error", () => {
	vi.useFakeTimers();
	const socket = new TestSocket();
	const onText = vi.fn();
	const preview = startVoiceTranscript(() => socket as unknown as WebSocket, onText);
	const first = new ArrayBuffer(3200);
	preview.frame(first);
	vi.advanceTimersByTime(5000);
	expect(socket.close).toHaveBeenCalledOnce();
	socket.open();
	preview.frame(first);
	expect(socket.send).not.toHaveBeenCalled();
	expect(onText).not.toHaveBeenCalled();
	const unavailable = startVoiceTranscript(() => {
		throw new Error("Missing token");
	}, onText);
	expect(() => unavailable.frame(first)).not.toThrow();
});

test("finish flushes startup PCM before sending finish and requires a complete matching result", async () => {
	const socket = new TestSocket();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn());
	const head = new ArrayBuffer(3200);
	const tail = new ArrayBuffer(40);
	stream.frame(head);
	socket.open();
	const start = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
	stream.frame(tail);
	const final = stream.finish();
	expect(stream.finish()).toBe(final);
	socket.receive({ type: "ready", sessionId: start.sessionId });
	expect(socket.send.mock.calls.slice(1)).toEqual([[head], [tail], [JSON.stringify({ type: "finish" })]]);
	const transcript = { type: "transcript", sessionId: start.sessionId, sentenceId: 1 };
	socket.receive({ ...transcript, text: "暂定" });
	socket.receive({ type: "done", sessionId: "other" });
	socket.receive({ ...transcript, text: "最终结果", final: true });
	socket.receive({ type: "done", sessionId: start.sessionId });
	await expect(final).resolves.toBe("最终结果");
	expect(socket.close).toHaveBeenCalledOnce();
});

test("closing a meeting preview still accepts its late final sentence", async () => {
	vi.useFakeTimers();
	const socket = new TestSocket();
	const onSentence = vi.fn();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn(), {
		startMs: 0,
		onSentence,
	});
	socket.open();
	const { sessionId } = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
	socket.receive({ type: "ready", sessionId });
	const final = stream.finish();

	vi.advanceTimersByTime(31_139);
	expect(socket.close).not.toHaveBeenCalled();
	socket.receive({ type: "transcript", sessionId, sentenceId: 1, text: "末句", final: true });
	socket.receive({ type: "done", sessionId });
	await final;
	expect(onSentence).toHaveBeenCalledWith(expect.objectContaining({ text: "末句", final: true }));
	expect(socket.close).toHaveBeenCalledOnce();
});

test.each(["partial", "timeout", "closed"] as const)("finish falls back after a %s result", async (failure) => {
	vi.useFakeTimers();
	const socket = new TestSocket();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn());
	socket.open();
	const { sessionId } = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
	socket.receive({ type: "ready", sessionId });
	socket.receive({ type: "transcript", sessionId, sentenceId: 1, text: "还没有说完" });
	const final = stream.finish();
	if (failure === "partial") socket.receive({ type: "done", sessionId });
	else if (failure === "timeout") vi.advanceTimersByTime(10_000);
	else socket.onclose?.();
	await expect(final).resolves.toBeUndefined();
});

test("recording preview exposes only a reason code on admission failure", async () => {
	const socket = new TestSocket();
	const onError = vi.fn();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn(), {
		startMs: 0,
		onSentence: vi.fn(),
		onError,
	});
	socket.open();
	socket.receive({ type: "error", reason: "background_quota_exhausted", message: "internal diagnostic" });
	expect(onError).toHaveBeenCalledWith("background_quota_exhausted");
	expect(await stream.result).toBeUndefined();
});

test("a short dictation keeps the conversation and has a separate finalization budget after a delayed handshake", async () => {
	vi.useFakeTimers();
	const socket = new TestSocket();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn(), undefined, "chat-id");
	socket.open();
	const start = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
	expect(start.conversationId).toBe("chat-id");
	const frame = new ArrayBuffer(640);
	stream.frame(frame);
	const done = stream.finish();
	vi.advanceTimersByTime(4500);
	socket.receive({ type: "ready", sessionId: start.sessionId });
	vi.advanceTimersByTime(7500);
	expect(socket.send.mock.calls.slice(1)).toEqual([[frame], [JSON.stringify({ type: "finish" })]]);
	socket.receive({ type: "transcript", sessionId: start.sessionId, sentenceId: 1, final: true, text: "不要发布。" });
	socket.receive({ type: "done", sessionId: start.sessionId });
	expect(await done).toBe("不要发布。");
});

test("a slow meeting handshake can complete before the upstream admission deadline", async () => {
	vi.useFakeTimers();
	const socket = new TestSocket();
	const stream = startVoiceTranscript(() => socket as unknown as WebSocket, vi.fn(), {
		startMs: 50,
		onSentence: vi.fn(),
	});
	socket.open();
	const start = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
	vi.advanceTimersByTime(14_500);
	socket.receive({ type: "ready", sessionId: start.sessionId, startMs: 50 });
	expect(await stream.ready).toBe(true);
	stream.stop();
});

test("only press-to-talk identifies the explicit release boundary, including an initial message without a conversation", () => {
	for (const conversationId of [undefined, "cnv_test"]) {
		const socket = new TestSocket();
		const stream = startVoiceTranscript(
			() => socket as unknown as WebSocket,
			vi.fn(),
			undefined,
			conversationId,
			"hold",
		);
		socket.open();
		const start = JSON.parse(socket.send.mock.calls[0]?.[0] as string);
		expect(start.holdToTalk).toBe(true);
		expect(start.conversationId).toBe(conversationId);
		stream.stop();
	}
});

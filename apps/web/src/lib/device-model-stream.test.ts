import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deviceModelStream } from "./device-model-stream.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("sends ordered parts and reports the count the end must carry", async () => {
	let acknowledge!: () => void;
	const held = new Promise<void>((resolve) => {
		acknowledge = resolve;
	});
	const sent: [number, string][] = [];
	const stream = deviceModelStream(async (seq, part) => {
		sent.push([seq, part]);
		if (!seq) await held;
	}, vi.fn());
	stream.push('data: {"choices":[]}\n\n');
	await vi.advanceTimersByTimeAsync(0);
	stream.push('data: {"choices":[{}]}\n\n');
	const finish = stream.finish("data: [DONE]\n\n");
	expect(sent).toEqual([[0, 'data: {"choices":[]}\n\n']]);
	acknowledge();
	expect(await finish).toBe(3);
	expect(sent).toEqual([
		[0, 'data: {"choices":[]}\n\n'],
		[1, 'data: {"choices":[{}]}\n\n'],
		[2, "data: [DONE]\n\n"],
	]);
	expect(stream.count()).toBe(3);
});

test("an unacknowledged or stopped stream never replays a part and never reports success", async () => {
	const fail = vi.fn();
	const post = vi.fn(async () => {
		throw new Error("ambiguous receipt");
	});
	const stream = deviceModelStream(post, fail);
	stream.push("data: {}\n\n");
	expect(await stream.finish()).toBeNull();
	expect(post).toHaveBeenCalledTimes(1);
	expect(fail).toHaveBeenCalledTimes(1);

	const cancelled = deviceModelStream(post, fail);
	cancelled.push("data: {}\n\n");
	cancelled.stop();
	await vi.runAllTimersAsync();
	expect(post).toHaveBeenCalledTimes(1);
	expect(await cancelled.finish()).toBeNull();
});

test("rejects a part that would exceed the server's part or total limit before sending it", async () => {
	const fail = vi.fn();
	const post = vi.fn(async () => {});
	const stream = deviceModelStream(post, fail);
	stream.push("录".repeat(22_000));
	await vi.runAllTimersAsync();
	expect(fail).toHaveBeenCalledTimes(1);
	expect(post).not.toHaveBeenCalled();

	const large = deviceModelStream(post, vi.fn());
	expect(await large.finish("x".repeat(65_537))).toBeNull();
	expect(post).not.toHaveBeenCalled();
});

const delta = 'data: {"type":"response.output_text.delta","delta":"字"}\n\n';
const done = 'data: {"type":"response.completed"}\n\n';
const terminal = "data: [DONE]\n\n";

test.each([2046, 2047, 4096])("a burst of %i events keeps UTF-8, order and a single terminal", async (n) => {
	const sent: string[] = [];
	const stream = deviceModelStream(async (seq, part) => {
		expect(seq).toBe(sent.length);
		expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(65_536);
		expect(part.endsWith("\n\n")).toBe(true);
		sent.push(part);
	}, vi.fn());
	for (let i = 0; i < n; i++) stream.push(delta);
	stream.push(done);
	expect(await stream.finish(terminal)).toBe(sent.length);
	expect(sent.join("")).toBe(delta.repeat(n) + done + terminal);
	expect(sent.at(-1)).toBe(terminal);
	expect(sent.length).toBeLessThan(10);
});

test("first frame leaves immediately and a quiet buffered tail flushes on its own timer", async () => {
	const send = vi.fn(async () => {});
	const stream = deviceModelStream(send, vi.fn());
	stream.push(delta);
	await vi.advanceTimersByTimeAsync(0);
	expect(send).toHaveBeenCalledExactlyOnceWith(0, delta);
	stream.push(delta);
	stream.push(delta);
	await vi.advanceTimersByTimeAsync(63);
	expect(send).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(send).toHaveBeenLastCalledWith(1, delta + delta);
	stream.push(delta);
	stream.stop();
	await vi.runAllTimersAsync();
	expect(send).toHaveBeenCalledTimes(2);
});

test("40ms deltas fit the legacy peer and negotiated streams can exceed 2048 parts", async () => {
	for (const streamIdle of [false, true]) {
		const count = streamIdle ? 4096 : 2047;
		const parts: string[] = [];
		const stream = deviceModelStream(
			async (_, part) => {
				parts.push(part);
			},
			vi.fn(),
			streamIdle,
		);
		for (let i = 0; i < count; i++) {
			stream.push(delta);
			await vi.advanceTimersByTimeAsync(40);
		}
		stream.push(done);
		expect(await stream.finish(terminal)).toBe(parts.length);
		expect(parts.length > 2048).toBe(streamIdle);
		expect(parts.join("")).toBe(delta.repeat(count) + done + terminal);
	}
});

test("a queued legacy terminal cannot bypass the send-time part count", async () => {
	const send = vi.fn(async () => {});
	const fail = vi.fn();
	const stream = deviceModelStream(send, fail);
	for (let i = 0; i < 2048; i++) {
		stream.push(delta);
		vi.advanceTimersByTime(64);
	}
	expect(await stream.finish(terminal)).toBeNull();
	expect(send).toHaveBeenCalledTimes(2048);
	expect(fail).toHaveBeenCalledExactlyOnceWith("part_count");
	expect(stream.count()).toBe(2048);
});

test("negotiation leaves byte ceilings intact, including the final frame", async () => {
	for (const extra of [0, 1]) {
		const fail = vi.fn();
		const stream = deviceModelStream(async () => {}, fail, true);
		for (let i = 0; i < 31; i++) stream.push("x".repeat(65_536));
		stream.push("x".repeat(65_536 - terminal.length + extra));
		expect(await stream.finish(terminal)).toBe(extra ? null : 33);
		if (extra) expect(fail).toHaveBeenCalledExactlyOnceWith("total_bytes");
		else expect(fail).not.toHaveBeenCalled();
	}
});

test("cancellation while a part is in flight never claims a terminal or emits a late failure", async () => {
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const send = vi.fn(async () => held);
	const fail = vi.fn();
	const stream = deviceModelStream(send, fail);
	stream.push(delta);
	await vi.advanceTimersByTimeAsync(0);
	const finishing = stream.finish(terminal);
	stream.stop();
	release();
	expect(await finishing).toBeNull();
	expect(send).toHaveBeenCalledTimes(1);
	expect(fail).not.toHaveBeenCalled();
});

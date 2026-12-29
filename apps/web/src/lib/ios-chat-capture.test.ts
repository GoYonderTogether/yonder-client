import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startIosChatCapture } from "./ios-chat-capture.ts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./keychain.ts", () => ({ isTauri: () => true }));

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { resolve, promise };
}

const options = () => ({
	onFrame: vi.fn(),
	onInterrupted: vi.fn(),
	signal: new AbortController().signal,
});

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("navigator", { userAgent: "iPhone" });
	invoke.mockReset().mockResolvedValue([]);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

test("finish waits for the outstanding read, then delivers the short tail in order", async () => {
	const opts = options();
	const active = await startIosChatCapture(opts);
	const pending = deferred<number[]>();
	const tail = new Uint8Array([3, 4]).buffer;
	invoke.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(tail);
	await vi.advanceTimersByTimeAsync(20);
	const finished = active?.finish();
	expect(invoke.mock.lastCall?.[1]?.action).toBe("read");
	pending.resolve([1, 2]);
	await expect(finished).resolves.toBe(true);
	expect(opts.onFrame.mock.calls).toEqual([[new Uint8Array([1, 2]).buffer], [tail]]);
	active?.cancel();
	await vi.advanceTimersByTimeAsync(3000);
	const actions = invoke.mock.calls.slice(1);
	expect(actions.map(([, args]) => args.action)).toEqual(["start", "read", "finish"]);
	expect(new Set(actions.map(([, args]) => args.session)).size).toBe(1);
	expect(opts.onInterrupted).not.toHaveBeenCalled();
});

test("cancel before the microphone permission prompt returns never starts recording", async () => {
	const controller = new AbortController();
	invoke.mockImplementationOnce(() => controller.abort());
	await expect(startIosChatCapture({ ...options(), signal: controller.signal })).rejects.toMatchObject({
		name: "AbortError",
	});
	expect(invoke).toHaveBeenCalledTimes(1);
});

test("cancel also releases a late native start", async () => {
	const controller = new AbortController();
	const start = deferred<number[]>();
	const entered = deferred<void>();
	invoke.mockResolvedValueOnce(null).mockImplementationOnce(() => {
		entered.resolve();
		return start.promise;
	});
	const pending = startIosChatCapture({ ...options(), signal: controller.signal });
	await entered.promise;
	controller.abort();
	start.resolve([]);
	await expect(pending).rejects.toMatchObject({ name: "AbortError" });
	expect(invoke.mock.lastCall?.[1]?.action).toBe("cancel");
	expect(vi.getTimerCount()).toBe(0);
});

test.each(["Command ios_chat_pcm not found", "capture_unavailable"])(
	"Web fallback before capture only: %s",
	async (error) => {
		invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(error);
		expect(await startIosChatCapture(options())).toBeUndefined();
	},
);

test("denied microphone does not fall back to another prompt", async () => {
	invoke.mockResolvedValueOnce(null).mockRejectedValueOnce("microphone_permission_denied");
	await expect(startIosChatCapture(options())).rejects.toMatchObject({ name: "NotAllowedError" });
});

test("a stalled read cannot keep the microphone alive after release", async () => {
	const opts = options();
	const active = await startIosChatCapture(opts);
	const pending = deferred<number[]>();
	invoke.mockReturnValueOnce(pending.promise);
	await vi.advanceTimersByTimeAsync(20);
	const finished = active?.finish();
	await vi.advanceTimersByTimeAsync(151);
	await expect(finished).resolves.toBe(false);
	expect(invoke.mock.lastCall?.[1]?.action).toBe("cancel");
	pending.resolve([3, 4]);
	await vi.runAllTimersAsync();
	expect(opts.onFrame).not.toHaveBeenCalled();
});

test("a failed read interrupts once and releases the native session", async () => {
	const opts = options();
	const active = await startIosChatCapture(opts);
	invoke.mockRejectedValueOnce("capture_interrupted");
	await vi.advanceTimersByTimeAsync(21);
	expect(opts.onInterrupted).toHaveBeenCalledOnce();
	expect(invoke.mock.lastCall?.[1]?.action).toBe("cancel");
	await expect(active?.finish()).resolves.toBe(false);
});

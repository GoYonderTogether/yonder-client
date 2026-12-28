import type { LocationPolicy, LocationSample } from "@yonder/api-client";
import { afterEach, expect, test, vi } from "vitest";
import { deviceLocationSession, type Fix } from "./device-location.ts";

const policy: LocationPolicy = {
	current: true,
	connectionId: "one",
	connectionRevision: 1,
	recording: false,
	history: false,
	revision: 2,
};
const sample = (): Fix => ({ latitude: 1, longitude: 2, horizontalAccuracyMeters: 10, acquiredAtMs: Date.now() });

function setup(options: Partial<LocationPolicy> = {}) {
	vi.useFakeTimers();
	const api = {
		deviceLocationPolicy: vi.fn(async () => ({ ...policy, ...options })),
		submitDeviceLocations: vi.fn(async (_device: string, _revision: number, rows: LocationSample[]) => ({
			accepted: rows.length,
		})),
	};
	const exchange = vi.fn(async (_lease: string, mode: string) => ({ samples: mode === "stop" ? [] : [sample()] }));
	const session = deviceLocationSession(api, "phone", exchange, () => true);
	return { session, api, exchange };
}
afterEach(() => vi.useRealTimers());

test("a current location connector never authorizes background history or recording", async () => {
	const { session, api, exchange } = setup();
	session.update({ id: "record", elapsed: 0, at: Date.now() });
	await vi.advanceTimersByTimeAsync(300_001);
	expect(api.deviceLocationPolicy).toHaveBeenCalledTimes(2);
	expect(exchange).not.toHaveBeenCalled();
	expect(api.submitDeviceLocations).not.toHaveBeenCalled();
	session.close();
});

test("recording pauses stop native collection and resume uses audio time, excluding the gap", async () => {
	const { session, api, exchange } = setup({ recording: true });
	session.update({ id: "record", at: Date.now(), elapsed: 700 });
	await vi.advanceTimersByTimeAsync(10_000);
	session.update(null);
	await vi.advanceTimersByTimeAsync(80_000);
	expect(exchange.mock.calls.map(([, mode]) => mode)).toEqual(["recording", "recording", "stop"]);
	session.update({ id: "record", at: Date.now(), elapsed: 10_700 });
	await vi.advanceTimersByTimeAsync(10_000);
	expect(api.submitDeviceLocations.mock.calls.map(([, , batch]) => batch[0]?.recordingOffsetMs)).toEqual([
		700, 10700, 10700, 20700,
	]);
	expect(api.submitDeviceLocations).toHaveBeenLastCalledWith(
		"phone",
		2,
		[{ ...sample(), source: "recording", recordingId: "record", recordingOffsetMs: 20700 }],
		expect.any(AbortSignal),
	);
	session.close();
});

test("retry transient failures only under the same grant; a revision change discards buffered locations", async () => {
	const { session, api, exchange } = setup({ history: true });
	api.submitDeviceLocations.mockRejectedValueOnce(new Error("offline"));
	session.refresh();
	await vi.advanceTimersByTimeAsync(30_000);
	expect(api.submitDeviceLocations.mock.calls[1]?.[2]).toHaveLength(2);
	api.submitDeviceLocations.mockRejectedValueOnce(new Error("offline"));
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	api.deviceLocationPolicy.mockResolvedValue({ ...policy, revision: 3 });
	await vi.advanceTimersByTimeAsync(30_000);
	expect(exchange.mock.calls.at(-1)?.[1]).toBe("stop");
	expect(api.submitDeviceLocations).toHaveBeenCalledTimes(3);
	session.close();
});

test("reject cached or malformed positions and ignore an account change while sampling", async () => {
	const { session, api, exchange } = setup({ history: true });
	exchange.mockResolvedValueOnce({
		samples: [
			{ ...sample(), acquiredAtMs: Date.now() - 1 },
			{ ...sample(), latitude: 100 },
		],
	});
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	let deliver!: (value: { samples: Fix[] }) => void;
	exchange.mockReturnValueOnce(
		new Promise((resolve) => {
			deliver = resolve;
		}),
	);
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	session.close();
	deliver({ samples: [sample()] });
	await vi.advanceTimersByTimeAsync(60_000);
	expect(api.submitDeviceLocations).not.toHaveBeenCalled();
});

test("deleted recording points do not poison history batches; stale revisions discard unacknowledged data", async () => {
	const { session, api, exchange } = setup({ recording: true, history: true });
	api.submitDeviceLocations.mockResolvedValueOnce({ accepted: 0 });
	session.update({ id: "deleted", elapsed: 1, at: Date.now() });
	await vi.advanceTimersByTimeAsync(0);
	session.update(null);
	await vi.advanceTimersByTimeAsync(0);
	expect(api.submitDeviceLocations.mock.calls[1]?.[2]).toEqual([{ ...sample(), source: "history" }]);
	api.submitDeviceLocations.mockRejectedValueOnce({ status: 409 });
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	expect(exchange.mock.calls.at(-1)?.[1]).toBe("stop");
	api.deviceLocationPolicy.mockResolvedValue({ ...policy, history: true, revision: 3 });
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	expect(api.submitDeviceLocations.mock.calls.at(-1)?.[2]).toHaveLength(1);
	session.close();
});

test.each([86_399_999, 86_400_000, 86_400_001])(
	"recording-only retries after stopping respect the 24-hour cutoff at %i ms",
	async (age) => {
		const { session, api } = setup({ recording: true });
		api.submitDeviceLocations.mockRejectedValue(new Error("offline"));
		const start = Date.now();
		session.update({ id: "record", at: start, elapsed: 0 });
		await vi.advanceTimersByTimeAsync(0);
		session.update(null);
		await vi.advanceTimersByTimeAsync(0);
		expect(api.submitDeviceLocations).toHaveBeenCalledTimes(2);
		vi.setSystemTime(start + age);
		session.refresh();
		await vi.advanceTimersByTimeAsync(0);
		expect(api.submitDeviceLocations).toHaveBeenCalledTimes(age < 86_400_000 ? 3 : 2);
		session.close();
	},
);

test("a delayed grant check crossing the cutoff keeps only the newer recorded fix", async () => {
	const { session, api } = setup({ recording: true });
	api.submitDeviceLocations.mockRejectedValue(new Error("offline"));
	const start = Date.now();
	session.update({ id: "record", at: start, elapsed: 0 });
	await vi.advanceTimersByTimeAsync(10_000);
	session.update(null);
	await vi.advanceTimersByTimeAsync(0);
	vi.setSystemTime(start + 86_399_999);
	api.deviceLocationPolicy.mockImplementationOnce(async () => {
		vi.setSystemTime(start + 86_400_001);
		return { ...policy, recording: true };
	});
	session.refresh();
	await vi.advanceTimersByTimeAsync(0);
	expect(api.submitDeviceLocations.mock.calls.at(-1)?.[2].map((point) => point.acquiredAtMs)).toEqual([start + 10_000]);
	session.close();
});

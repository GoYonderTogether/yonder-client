// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
	beginProductAction,
	captureProductEvent,
	consentStatus,
	endProductSession,
	productEvent,
	startProductSession,
	updateConsent,
	watchProductConsent,
} from "./product-events.ts";

const request = vi.fn();
const client = { request };
afterEach(() => {
	endProductSession(client);
	request.mockReset();
	vi.unstubAllGlobals();
});

test("no events before confirmed consent, no backfilled login or stale completion and no arbitrary text", async () => {
	request
		.mockResolvedValueOnce({ enabled: false })
		.mockResolvedValueOnce({ enabled: true, epoch: "first" })
		.mockResolvedValue({ ok: true });
	startProductSession(client, false, true);
	const delayed = beginProductAction("recording_stop");
	await Promise.resolve();
	expect(consentStatus()).toBe("off");
	expect(request).toHaveBeenCalledTimes(1);
	await updateConsent(true);
	delayed("success");
	productEvent("private value" as never, "success");
	productEvent("photo_choose", "private value" as never);
	expect(request).toHaveBeenCalledTimes(2);
	const ack = beginProductAction("photo_retry");
	ack("success");
	expect(request.mock.calls.slice(2).map(([path, options]) => [path, options.body])).toEqual(
		["started", "success"].map((result, index) => [
			"/v1/product-events",
			{
				epoch: "first",
				action: "photo_retry",
				result,
				session: expect.any(String),
				seq: index + 1,
				device: "web",
				network: "unknown",
			},
		]),
	);
	expect(request.mock.calls[2]?.[1].body.session).toBe(request.mock.calls[3]?.[1].body.session);
});

test("an opted-in fresh sign-in is distinct from restoration and late actions cannot move accounts", async () => {
	request.mockResolvedValue({ enabled: true, epoch: "first" });
	startProductSession(client, false, true);
	await Promise.resolve();
	expect(request.mock.calls[1]?.[1].body).toMatchObject({ action: "login", result: "success", seq: 1 });
	const saved = request.mock.calls[1]?.[1];
	const ack = captureProductEvent("message_ack");
	const stop = beginProductAction("recording_stop");
	endProductSession(client);
	expect(saved.signal.aborted).toBe(true);
	startProductSession(client, false, false);
	await Promise.resolve();
	ack("success");
	stop("failed");
	expect(request).toHaveBeenCalledTimes(4);
	productEvent("message_queue", "success");
	expect(request.mock.calls[4]?.[1].body.session).not.toBe(saved.body.session);
	expect(request.mock.calls[4]?.[1].body.seq).toBe(1);
});

test("revocation stops immediately, stale consent replies and remote refusal fail closed", async () => {
	let resolve: (value: unknown) => void = () => {};
	request
		.mockReturnValueOnce(
			new Promise((done) => {
				resolve = done;
			}),
		)
		.mockResolvedValueOnce({ enabled: false });
	startProductSession(client, true, true);
	startProductSession(client, true, false);
	await Promise.resolve();
	resolve({ enabled: true, epoch: "first" });
	await Promise.resolve();
	expect(consentStatus()).toBe("off");
	request.mockResolvedValueOnce({ enabled: true, epoch: "first" }).mockRejectedValueOnce({ status: 403 });
	await updateConsent(true);
	productEvent("device_grant", "started");
	await Promise.resolve();
	expect(consentStatus()).toBe("off");
	productEvent("device_grant", "success");
	expect(request).toHaveBeenCalledTimes(4);
	request.mockResolvedValueOnce({ enabled: true, epoch: "first" }).mockRejectedValueOnce(new Error("offline"));
	await updateConsent(true);
	const complete = beginProductAction("recording_settle");
	await Promise.resolve();
	request.mockRejectedValueOnce(new Error("offline"));
	const pending = updateConsent(false);
	complete("success");
	await pending;
	expect(request).toHaveBeenLastCalledWith(
		"/v1/product-events/consent",
		expect.objectContaining({ method: "PUT", body: { enabled: false } }),
	);
	expect(consentStatus()).toBe("failed");
	productEvent("message_queue", "success");
	expect(request).toHaveBeenCalledTimes(7);
});

test.each([
	["iPhone", "iphone"],
	["iPad", "tablet"],
	["Android Mobile", "android"],
	["Windows NT", "windows"],
	["Macintosh", "mac"],
	["Linux", "web"],
])("native %s yields coarse device only", async (userAgent, device) => {
	vi.stubGlobal("navigator", { userAgent, connection: { effectiveType: "2g" } });
	request.mockResolvedValue({ enabled: true, epoch: "first" });
	startProductSession(client, true, true);
	await Promise.resolve();
	expect(request.mock.calls[1]?.[1].body).toMatchObject({ device, network: "weak" });
});

test("enabled without an epoch never sends actions", async () => {
	request.mockResolvedValue({ enabled: true });
	startProductSession(client, false, true);
	await Promise.resolve();
	productEvent("message_ack", "success");
	expect(consentStatus()).toBe("unavailable");
	expect(request).toHaveBeenCalledTimes(1);
});

test("a remote change updates the switch, same epoch preserves actions and reconnect cannot replay old ones", async () => {
	let notify = () => {};
	let open = () => {};
	const stop = watchProductConsent(client, {
		status: "open",
		subscribe(listener) {
			open = listener;
			return () => {
				open = () => {};
			};
		},
		subscribeEvents(listener) {
			notify = () => listener({ type: "devices.changed", eventId: "event", at: "now" });
			return () => {
				notify = () => {};
			};
		},
	});
	try {
		request.mockResolvedValue({ enabled: false });
		startProductSession(client, false, false);
		await Promise.resolve();
		request.mockResolvedValue({ enabled: true, epoch: "first" });
		notify();
		await Promise.resolve();
		expect(consentStatus()).toBe("on");
		const finish = beginProductAction("photo_choose");
		const first = request.mock.calls.at(-1)?.[1].body;
		notify();
		await Promise.resolve();
		finish("success");
		expect(request.mock.calls.at(-1)?.[1].body).toMatchObject({
			epoch: "first",
			session: first.session,
			seq: 2,
			result: "success",
		});
		const old = captureProductEvent("message_ack");
		request.mockResolvedValue({ enabled: true, epoch: "next" });
		open();
		await Promise.resolve();
		const before = request.mock.calls.length;
		old("success");
		expect(request).toHaveBeenCalledTimes(before);
		productEvent("photo_retry", "success");
		expect(request.mock.calls.at(-1)?.[1].body).toMatchObject({ epoch: "next", seq: 1 });
		request.mockResolvedValue({ enabled: false });
		notify();
		await Promise.resolve();
		expect(consentStatus()).toBe("off");
	} finally {
		stop();
	}
});

test("notifications while saving are reconciled once after PUT, not lost or allowed to abort it", async () => {
	let finish!: (reply: unknown) => void;
	request
		.mockResolvedValueOnce({ enabled: false })
		.mockReturnValueOnce(
			new Promise((resolve) => {
				finish = resolve;
			}),
		)
		.mockResolvedValueOnce({ enabled: false });
	startProductSession(client, false, false);
	await Promise.resolve();
	const saving = updateConsent(true);
	await updateConsent();
	await updateConsent();
	expect(request.mock.calls[1]?.[1].signal.aborted).toBe(false);
	expect(consentStatus()).toBe("saving");
	finish({ enabled: true, epoch: "first" });
	await saving;
	expect(request).toHaveBeenCalledTimes(3);
	expect(consentStatus()).toBe("off");
});

test("a late failure from the old epoch cannot switch off a new grant", async () => {
	let reject!: (error: unknown) => void;
	request
		.mockResolvedValueOnce({ enabled: true, epoch: "first" })
		.mockReturnValueOnce(
			new Promise((_, fail) => {
				reject = fail;
			}),
		)
		.mockResolvedValueOnce({ enabled: true, epoch: "next" });
	startProductSession(client, false, false);
	await Promise.resolve();
	const old = beginProductAction("recording_stop");
	await updateConsent();
	expect(request.mock.calls[1]?.[1].signal.aborted).toBe(true);
	reject({ status: 403 });
	await Promise.resolve();
	expect(consentStatus()).toBe("on");
	old("success");
	expect(request).toHaveBeenCalledTimes(3);
});

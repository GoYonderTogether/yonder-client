// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { ApiClient } from "@yonder/api-client";
import type { ClientEvent, DeviceDiagnosticsUpdatePolicy, ServerEvent } from "@yonder/protocol";
import { createMemoryStorage, type RealtimeConnection } from "@yonder/ui-data";
import { createElement } from "react";
import { expect, test, vi } from "vitest";
import {
	DIAGNOSTICS_PREFERENCE_CHANGED,
	deviceDiagnosticsEnabled,
	setDeviceDiagnosticsEnabled,
} from "./device-diagnostics-preference.ts";
import { attachDeviceDiagnostics, DeviceDiagnosticsRuntime } from "./device-diagnostics-runtime.tsx";
import { reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";
import { createPerformanceHours, isRecordingPollObserved, reportRecordingPoll } from "./performance-hours.ts";

test("browser and secondary contact windows never mount the native diagnostics hooks", () => {
	const props = { personId: "person", appVersion: "1.0" };
	const page = render(createElement(DeviceDiagnosticsRuntime, { ...props, platform: "web" }));
	expect(page.container).toBeEmptyDOMElement();
	const previous = location.href;
	try {
		vi.stubGlobal("__TAURI_INTERNALS__", {});
		history.replaceState(null, "", "/contacts/add");
		page.rerender(createElement(DeviceDiagnosticsRuntime, { ...props, platform: "macos" }));
		expect(page.container).toBeEmptyDOMElement();
	} finally {
		history.replaceState(null, "", previous);
		vi.unstubAllGlobals();
	}
});

test("checks developer access and local opt-in on the realtime wire", async () => {
	let rights = false;
	let enabled = false;
	const client = new ApiClient({
		baseUrl: "https://example.invalid",
		clientKind: "shell",
		appVersion: "1.0",
		tokens: { getAccessToken: () => "test-token", setAccessToken() {} },
		fetch: async (_url, options) => {
			expect(new Headers(options.headers).get("Authorization")).toBe("Bearer test-token");
			return Response.json({ enabled: rights });
		},
	});
	const send = vi.fn<(frame: ClientEvent) => boolean>(() => true);
	let link: RealtimeConnection["status"] = "open";
	let linkChanged = () => {};
	let receive!: (event: ServerEvent) => void;
	const update = vi.fn(async (_policy: string, isCurrent: () => boolean, _isAuthorized: () => Promise<boolean>) => {
		expect(isCurrent()).toBe(false);
		return { state: "requested" as const };
	});
	const stop = attachDeviceDiagnostics({
		client,
		realtime: {
			get status() {
				return link;
			},
			send,
			subscribe: (listener) => {
				linkChanged = listener;
				return () => {};
			},
			subscribeEvents: (listener) => {
				receive = listener;
				return () => {};
			},
		},
		enabled: () => enabled,
		status: () => ({ platform: "macos", appVersion: "1.0" }),
		update,
	});
	try {
		const request = (
			action: "status" | "logs" | "update",
			requestId: string,
			policy?: DeviceDiagnosticsUpdatePolicy,
			expiresAt = Date.now() + 15_000,
		) => {
			receive({
				type: "device_diagnostics.request",
				requestId,
				action,
				eventId: requestId,
				at: new Date().toISOString(),
				expiresAt,
				...(policy ? { policy } : {}),
			});
		};
		const ready = (value: boolean) => ({ type: "device_diagnostics.ready", enabled: value });
		const changed = () => window.dispatchEvent(new Event(DIAGNOSTICS_PREFERENCE_CHANGED));
		const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
		expect(send).toHaveBeenLastCalledWith(ready(false));
		enabled = true;
		changed();
		await flush();
		expect(send).toHaveBeenLastCalledWith(ready(false));

		rights = true;
		changed();
		await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(ready(true)));
		request("status", "status-1");
		await vi.waitFor(() =>
			expect(send).toHaveBeenLastCalledWith({
				type: "device_diagnostics.result",
				requestId: "status-1",
				ok: true,
				result: {
					platform: "macos",
					appVersion: "1.0",
					pointerQueueMs: { samples: 0, ge16: 0, ge50: 0, ge100: 0, ge250: 0 },
				},
			}),
		);
		reportDeviceDiagnostic("connector_call_failed", "permission_denied");
		link = "reconnecting";
		linkChanged();
		link = "open";
		linkChanged();
		await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(ready(true)));
		request("logs", "logs-1");
		await vi.waitFor(() =>
			expect(send).toHaveBeenLastCalledWith({
				type: "device_diagnostics.result",
				requestId: "logs-1",
				ok: true,
				result: {
					events: [
						{ at: expect.any(String), action: "status", outcome: "ok" },
						{ at: expect.any(String), signal: "connector_call_failed", code: "permission_denied" },
						{ at: expect.any(String), signal: "realtime_reconnecting" },
						{ at: expect.any(String), signal: "realtime_recovered" },
					],
				},
			}),
		);

		for (let index = 0; index < 64; index++)
			reportDeviceDiagnostic("connector_poll_failed", "non-enum fixture details");
		request("logs", "logs-2");
		await vi.waitFor(() =>
			expect(send).toHaveBeenLastCalledWith({
				type: "device_diagnostics.result",
				requestId: "logs-2",
				ok: true,
				result: {
					events: Array.from({ length: 64 }, () => ({ at: expect.any(String), signal: "connector_poll_failed" })),
				},
			}),
		);

		rights = false;
		request("update", "update-1");
		await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(ready(false)));
		expect(update).not.toHaveBeenCalled();

		rights = true;
		changed();
		await vi.waitFor(() => expect(send).toHaveBeenLastCalledWith(ready(true)));
		request("update", "expired", "after_idle", Date.now() - 1);
		request("update", "update-2", "install_now");
		await vi.waitFor(() =>
			expect(update).toHaveBeenCalledExactlyOnceWith(
				"install_now",
				expect.any(Function),
				expect.any(Function),
				expect.any(Function),
			),
		);
		const accepted = update.mock.calls[0]?.[1];
		expect(accepted?.()).toBe(true);
		enabled = false;
		changed();
		request("update", "update-3");
		await flush();
		expect(send).toHaveBeenLastCalledWith(ready(false));
		expect(update).toHaveBeenCalledTimes(1);
		expect(accepted?.()).toBe(false);
	} finally {
		stop();
	}
});

test("opt-in is saved only for the current account and installation", () => {
	const storage = createMemoryStorage();
	const read = (id: string) => deviceDiagnosticsEnabled(storage, id);
	const write = (id: string, enabled: boolean) => setDeviceDiagnosticsEnabled(storage, id, enabled);
	expect(write("owner-a", true)).toBe(false);

	storage.set("installation-id", "device-a");
	expect(write("owner-a", true)).toBe(true);
	expect(read("owner-b")).toBe(false);

	storage.set("installation-id", "device-b");
	expect(read("owner-a")).toBe(false);

	storage.set("installation-id", "device-a");
	expect(read("owner-a")).toBe(true);
	expect(write("owner-a", false)).toBe(false);
	expect(read("owner-a")).toBe(false);
});

test("only trusted foreground presses in the current authorized connection contribute to status", async () => {
	let enabled = true;
	let offline = false;
	const store = createMemoryStorage();
	store.set("installation-id", "abc");
	let rights = false;
	let status: RealtimeConnection["status"] = "open";
	let refresh!: () => void;
	let receive!: (event: ServerEvent) => void;
	const send = vi.fn<(frame: ClientEvent) => boolean>(() => true);
	const client = new ApiClient({
		baseUrl: "https://example.invalid",
		clientKind: "shell",
		appVersion: "1.0",
		tokens: { getAccessToken: () => "test-token", setAccessToken() {} },
		fetch: async () => {
			if (offline) throw new Error("offline");
			return Response.json({ enabled: rights });
		},
	});
	const add = vi.spyOn(window, "addEventListener");
	const remove = vi.spyOn(window, "removeEventListener");
	const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
	const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
	const listen = () => add.mock.calls.filter(([type]) => type === "pointerdown");
	const listenerCount = () => listen().length - remove.mock.calls.filter(([type]) => type === "pointerdown").length;
	const stop = attachDeviceDiagnostics({
		client,
		realtime: {
			get status() {
				return status;
			},
			send,
			subscribe: (handler) => {
				refresh = handler;
				return () => {};
			},
			subscribeEvents: (handler) => {
				receive = handler;
				return () => {};
			},
		},
		enabled: () => enabled,
		mobile: true,
		history: createPerformanceHours(store, "person", "1.0"),
		status: () => ({ platform: "macos", appVersion: "1.0" }),
		update: async () => ({ state: "unsupported" }),
	});
	const request = async (requestId: string) => {
		receive({
			type: "device_diagnostics.request",
			requestId,
			action: "status",
			eventId: requestId,
			at: new Date().toISOString(),
			expiresAt: Date.now() + 15_000,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
	};
	const changed = async () => {
		window.dispatchEvent(new Event(DIAGNOSTICS_PREFERENCE_CHANGED));
		await new Promise((resolve) => setTimeout(resolve, 0));
	};
	const empty = { samples: 0, ge16: 0, ge50: 0, ge100: 0, ge250: 0 };
	const counts = (pointerQueueMs: typeof empty, performanceHours: unknown[] = []) =>
		expect(send).toHaveBeenLastCalledWith(
			expect.objectContaining({ result: { platform: "macos", appVersion: "1.0", pointerQueueMs, performanceHours } }),
		);
	try {
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(listenerCount()).toBe(0);
		expect(isRecordingPollObserved()).toBe(false);
		rights = true;
		await changed();
		expect(listenerCount()).toBe(1);
		const [, handler, options] = listen()[0] ?? [];
		expect(options).toEqual({ capture: true, passive: true });
		if (typeof handler !== "function") throw new Error("missing pointer listener");
		clock.mockReturnValue(2000);
		const press = (delay: number, trusted = true) =>
			handler.call(window, { isTrusted: trusted, timeStamp: 2000 - delay } as PointerEvent);
		press(300, false);
		press(-10);
		press(Number.NaN);
		press(1100);
		visibility.mockReturnValue("hidden");
		press(300);
		visibility.mockReturnValue("visible");
		focus.mockReturnValue(false);
		press(300);
		focus.mockReturnValue(true);
		const sent = send.mock.calls.length;
		for (const delay of [0, 15.99, 16, 49.99, 50, 99.99, 100, 249.99, 250]) press(delay);
		expect(send).toHaveBeenCalledTimes(sent);
		reportRecordingPoll(30, 12, "active");
		const hours = [expect.objectContaining({ pointer: [9, 7, 5, 3, 1], active: 1 })];
		await request("first");
		counts({ samples: 9, ge16: 7, ge50: 5, ge100: 3, ge250: 1 }, hours);
		status = "reconnecting";
		refresh();
		expect(listenerCount()).toBe(0);
		status = "open";
		refresh();
		refresh();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(listenerCount()).toBe(1);
		await request("reconnected");
		counts(empty, hours);
		visibility.mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		expect(isRecordingPollObserved()).toBe(false);
		reportRecordingPoll(30, 0, "active");
		offline = true;
		visibility.mockReturnValue("visible");
		document.dispatchEvent(new Event("visibilitychange"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(isRecordingPollObserved()).toBe(false);
		offline = false;
		await changed();
		await request("resumed");
		counts(empty, hours);
		press(0);
		rights = false;
		await request("revoked");
		expect(send).toHaveBeenLastCalledWith({ type: "device_diagnostics.ready", enabled: false });
		expect(listenerCount()).toBe(0);
		rights = true;
		await changed();
		await request("allowed");
		counts(empty);
		press(0);
		enabled = false;
		await changed();
		expect(listenerCount()).toBe(0);
		enabled = true;
		await changed();
		await request("new-opt-in");
		counts(empty);
	} finally {
		stop();
		const remaining = listenerCount();
		vi.restoreAllMocks();
		expect(remaining).toBe(0);
	}
});

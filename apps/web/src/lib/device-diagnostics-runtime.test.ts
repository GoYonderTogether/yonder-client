// @vitest-environment jsdom
import { ApiClient } from "@yonder/api-client";
import type { ClientEvent, DeviceDiagnosticsUpdatePolicy, ServerEvent } from "@yonder/protocol";
import { createMemoryStorage, type RealtimeConnection } from "@yonder/ui-data";
import { expect, test, vi } from "vitest";
import {
	DIAGNOSTICS_PREFERENCE_CHANGED,
	deviceDiagnosticsEnabled,
	setDeviceDiagnosticsEnabled,
} from "./device-diagnostics-preference.ts";
import { attachDeviceDiagnostics } from "./device-diagnostics-runtime.tsx";
import { reportDeviceDiagnostic } from "./device-diagnostics-signals.ts";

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
				result: { platform: "macos", appVersion: "1.0" },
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

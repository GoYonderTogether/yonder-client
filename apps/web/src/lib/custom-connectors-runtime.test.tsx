// @vitest-environment jsdom
import { render } from "@testing-library/react";
import type { ConnectorInstance, CustomCallRequest } from "@yonder/protocol";
import { afterEach, describe, expect, test, vi } from "vitest";
import { subscribeDeviceDiagnostics } from "./device-diagnostics-signals.ts";

/**
 * The bridge between the socket and the device's native commands. The native invoke and the socket
 * are mocked here; the pure helpers below are imported from the real module, so what the runtime
 * sends is what the shell would receive.
 */

const native = vi.hoisted(() => ({
	context: { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" },
	invoke: vi.fn(),
	connections: [] as ConnectorInstance[],
	status: "open" as string,
	events: [] as ((event: unknown) => void)[],
	statuses: [] as (() => void)[],
	listeners: new Map<string, (payload: unknown) => void>(),
	send: vi.fn(() => true),
}));

type Row = Pick<ConnectorInstance, "id" | "deviceId" | "revision" | "connectorId">;

const realtime = {
	get status() {
		return native.status;
	},
	send: native.send,
	subscribe: (listener: () => void) => {
		native.statuses.push(listener);
		return () => {
			const index = native.statuses.indexOf(listener);
			if (index >= 0) native.statuses.splice(index, 1);
		};
	},
	subscribeEvents: (listener: (event: unknown) => void) => {
		native.events.push(listener);
		return () => {
			const index = native.events.indexOf(listener);
			if (index >= 0) native.events.splice(index, 1);
		};
	},
};

vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ realtime }),
	useConnectors: () => ({ data: { items: native.connections } }),
}));
vi.mock("./local-files.ts", () => ({
	invokeLocalFiles: native.invoke,
	useLocalFilesContext: () => native.context,
}));
vi.mock("@tauri-apps/api/event", () => ({
	listen: async (name: string, listener: (event: { payload: unknown }) => void) => {
		// The real `listen` callback receives `{ payload }`; the mock keeps the same shape.
		native.listeners.set(name, (payload) => listener({ payload }));
		return () => native.listeners.delete(name);
	},
}));

import {
	CustomConnectorsRuntime,
	customCallEligible,
	customResultMessage,
	newBatchId,
	pollIntervals,
	refusalCode,
} from "./custom-connectors-runtime.tsx";

const connection = (overrides: Partial<Row> = {}): ConnectorInstance =>
	({
		id: "con_c",
		deviceId: "dev_a",
		revision: 3,
		connectorId: "custom:notes",
		scope: "device",
		capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
		deviceName: "Mac",
		name: "notes",
		status: "online",
		currentDevice: true,
		createdAt: "2026-11-28T00:00:00.000Z",
		...overrides,
	}) as ConnectorInstance;

const call = (overrides: Partial<CustomCallRequest> = {}): CustomCallRequest => ({
	callId: "ccc_1",
	connectionId: "con_c",
	revision: 3,
	tool: "lookup",
	args: { q: "x" },
	expiresAt: new Date(Date.now() + 60_000).toISOString(),
	...overrides,
});

afterEach(() => {
	native.context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
	native.invoke.mockReset();
	native.send.mockClear();
	native.connections = [];
	native.status = "open";
	native.events = [];
	native.statuses = [];
	native.listeners.clear();
});

describe("eligibility", () => {
	test("a call is eligible only for a custom connection of this device at its revision", () => {
		const rows = [connection()];
		expect(customCallEligible(call(), rows, "dev_a")).toBe(true);
		expect(customCallEligible(call({ revision: 2 }), rows, "dev_a")).toBe(false);
		expect(customCallEligible(call(), rows, "dev_other")).toBe(false);
		expect(customCallEligible(call({ connectionId: "con_missing" }), rows, "dev_a")).toBe(false);
		// A built-in connector's id never reaches a package's entry.
		expect(customCallEligible(call(), [connection({ connectorId: "local-files" })], "dev_a")).toBe(false);
	});
	test("an expired call is refused before the shell sees it", () => {
		const expired = call({ expiresAt: new Date(Date.now() - 1_000).toISOString() });
		expect(customCallEligible(expired, [connection()], "dev_a")).toBe(false);
		expect(customCallEligible(call({ expiresAt: "not-a-date" }), [connection()], "dev_a")).toBe(false);
	});
});

describe("wire messages", () => {
	test("a result carries the value, never the package's entry hash or slug", () => {
		expect(customResultMessage("ccc_1", { ok: true, result: { text: "hi" } })).toEqual({
			type: "connector.custom.result",
			callId: "ccc_1",
			ok: true,
			result: { text: "hi" },
		});
		expect(customResultMessage("ccc_1", { ok: false, error: "needs_reauth" })).toEqual({
			type: "connector.custom.result",
			callId: "ccc_1",
			ok: false,
			error: "needs_reauth",
		});
	});
	test("a native refusal keeps its code and anything else becomes a fixed generic one", () => {
		expect(refusalCode(new Error("needs_reauth"))).toBe("needs_reauth");
		expect(refusalCode(new Error("bad output: /Users/zoran/secret"))).toBe("operation_failed");
		expect(refusalCode("")).toBe("operation_failed");
		expect(refusalCode(42)).toBe("operation_failed");
	});
	test("a batch id is bounded and made of the connection id plus a short salt", () => {
		const id = newBatchId("con_c", 1_700_000_000_000);
		expect(id.startsWith("con_c-")).toBe(true);
		expect(id.length).toBeLessThan(80);
		expect(id).toMatch(/^[a-z0-9_-]+$/);
	});
	test("the poll plan reads the shell's own interval answer", () => {
		expect(
			pollIntervals({
				installed: [
					{ connectionId: "con_c", revision: 3, everySeconds: 60 },
					{ connectionId: "con_d", revision: 1, everySeconds: null },
				],
				blocked: [],
			}),
		).toEqual(
			new Map<string, number | null>([
				["con_c", 60],
				["con_d", null],
			]),
		);
	});
});

describe("runtime", () => {
	test.each([
		[{ error: "invalid_record_preset" }, "read_failed"],
		[{ error: "invalid_record_cursor" }, "read_failed"],
		[{ error: "poll_failed" }, "read_failed"],
		[{ error: "entry_unavailable" }, "unavailable"],
		[{ blocked: "needs_reauth" }, "permission_denied"],
		[{ error: "timeout" }, "timeout"],
		[{ error: "private_name" }, "operation_failed"],
		[{ error: "/users/private/raw message" }, "operation_failed"],
		[new Error("permission_denied"), "permission_denied"],
		[new Error("private_name"), "operation_failed"],
		[{ emitted: null }, null],
		[{ emitted: "sent" }, null],
	] as const)("only fixed poll diagnostics leave the shell for %j", async (result, code) => {
		vi.useFakeTimers();
		const events: unknown[] = [];
		const stop = subscribeDeviceDiagnostics((event) => events.push(event));
		native.connections = [connection()];
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll")
				return { installed: [{ connectionId: "con_c", revision: 3, everySeconds: 60 }], blocked: [] };
			if (result instanceof Error) throw result;
			return result;
		});
		const view = render(<CustomConnectorsRuntime />);
		try {
			await vi.advanceTimersByTimeAsync(61_000);
			expect(events).toEqual(code ? [{ signal: "connector_poll_failed", code }] : []);
			if (code) {
				expect(native.send.mock.calls).toEqual([
					[
						{
							type: "connector.event",
							batchId: expect.any(String),
							connectionId: "con_c",
							revision: 3,
							pollOutcome: "failed",
							events: [],
						},
					],
				]);
			}
		} finally {
			view.unmount();
			stop();
			vi.useRealTimers();
		}
	});

	test("a poll due offline resumes on reconnect and reports an entry failure", async () => {
		vi.useFakeTimers();
		native.connections = [connection()];
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll")
				return { installed: [{ connectionId: "con_c", revision: 3, everySeconds: 60 }], blocked: [] };
			if (command === "custom_connector_collect") return { error: "invalid_result" };
		});
		const view = render(<CustomConnectorsRuntime />);
		try {
			await vi.advanceTimersByTimeAsync(1000);
			native.status = "closed";
			native.statuses[0]?.();
			await vi.advanceTimersByTimeAsync(60000);
			expect(native.invoke).not.toHaveBeenCalledWith("custom_connector_collect", expect.anything());
			native.status = "open";
			native.statuses[0]?.();
			await vi.advanceTimersByTimeAsync(60000);
			expect(native.invoke).toHaveBeenCalledWith("custom_connector_collect", expect.anything());
			expect(native.send).toHaveBeenCalledTimes(1);
			expect(native.send).toHaveBeenCalledWith(
				expect.objectContaining({ type: "connector.event", connectionId: "con_c", pollOutcome: "failed", events: [] }),
			);
		} finally {
			view.unmount();
			vi.useRealTimers();
		}
	});
	test.each([
		["quiet", {}],
		["quiet", { sourceSyncedAt: 1764330800, historyPending: false }],
		["quiet", { sourceFailedAt: 1764330801, historyPending: true }],
		["failed", {}],
	] as const)("reports a %s poll without inventing an event or advancing the cursor", async (pollOutcome, receipt) => {
		vi.useFakeTimers();
		native.connections = [connection()];
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll")
				return { installed: [{ connectionId: "con_c", revision: 3, everySeconds: 60 }], blocked: [] };
			if (command === "custom_connector_collect" && pollOutcome === "failed") throw new Error("device unavailable");
			return { emitted: null, ...receipt, privateDetail: "must stay local" };
		});
		const view = render(<CustomConnectorsRuntime />);
		try {
			await vi.advanceTimersByTimeAsync(61000);
			expect(native.send).toHaveBeenCalledWith(
				expect.objectContaining({
					type: "connector.event",
					connectionId: "con_c",
					revision: 3,
					pollOutcome,
					...receipt,
					events: [],
				}),
			);
			expect(native.send).not.toHaveBeenCalledWith(expect.objectContaining({ privateDetail: expect.anything() }));
		} finally {
			view.unmount();
			vi.useRealTimers();
		}
	});
	test("an accepted call reaches the shell once and its answer is sent once", async () => {
		native.connections = [connection()];
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll")
				return { installed: [{ connectionId: "con_c", revision: 3, everySeconds: 60 }], blocked: [] };
			if (command === "custom_connector_execute") return { ok: true, result: { text: "hello" } };
			return undefined;
		});
		const { unmount } = render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		expect(native.invoke).toHaveBeenCalledWith(
			"custom_connector_poll",
			expect.objectContaining({
				connections: [{ connectorId: "custom:notes", connectionId: "con_c", revision: 3 }],
			}),
		);
		native.events[0]?.({ type: "connector.custom.call", call: call(), eventId: "e1", at: "" });
		await vi.waitFor(() =>
			expect(native.send).toHaveBeenCalledWith({
				type: "connector.custom.result",
				callId: "ccc_1",
				ok: true,
				result: { text: "hello" },
			}),
		);
		expect(native.send).toHaveBeenCalledTimes(1);
		unmount();
	});

	test("reconnect forwards the native hash attestation", async () => {
		native.connections = [connection()];
		native.status = "closed";
		const ready = {
			type: "connector.custom.ready",
			connectionId: "con_c",
			slug: "notes",
			revision: 3,
			entrySha256: "a".repeat(64),
		};
		native.invoke.mockResolvedValue({ installed: [], blocked: [], ready: [ready] });
		render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		expect(native.send).not.toHaveBeenCalled();
		native.status = "open";
		native.statuses[0]?.();
		await vi.waitFor(() => expect(native.send).toHaveBeenCalledWith(ready));
	});

	test("a call for another device or an expired one is answered permission_denied and never runs", async () => {
		native.connections = [connection()];
		native.invoke.mockResolvedValue({ installed: [], blocked: [] });
		render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		native.events[0]?.({ type: "connector.custom.call", call: call({ revision: 2 }), eventId: "e1", at: "" });
		await vi.waitFor(() =>
			expect(native.send).toHaveBeenCalledWith({
				type: "connector.custom.result",
				callId: "ccc_1",
				ok: false,
				error: "permission_denied",
			}),
		);
		expect(native.invoke.mock.calls.filter(([name]) => name === "custom_connector_execute")).toHaveLength(0);
	});

	test("a native throw becomes a fixed refusal code, never its own message", async () => {
		native.connections = [connection()];
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll") return { installed: [], blocked: [] };
			throw new Error("/Users/zoran/Library/secret: needs_reauth");
		});
		render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		native.events[0]?.({ type: "connector.custom.call", call: call(), eventId: "e1", at: "" });
		await vi.waitFor(() =>
			expect(native.send).toHaveBeenCalledWith({
				type: "connector.custom.result",
				callId: "ccc_1",
				ok: false,
				error: "operation_failed",
			}),
		);
	});

	test("an ack tells the shell, and a polled batch goes on the socket as it arrived", async () => {
		native.connections = [connection()];
		native.invoke.mockResolvedValue({ installed: [], blocked: [] });
		render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		native.events[0]?.({ type: "connector.event.ack", connectionId: "con_c", batchId: "b-1", eventId: "e", at: "" });
		await vi.waitFor(() =>
			expect(native.invoke).toHaveBeenCalledWith(
				"custom_connector_ack",
				expect.objectContaining({ connectionId: "con_c", batchId: "b-1" }),
			),
		);
		const batch = {
			type: "connector.event",
			connectionId: "con_c",
			revision: 3,
			batchId: "b-2",
			events: [{ sourceId: "n1" }],
		};
		native.listeners.get("custom-connector-event")?.(batch);
		await vi.waitFor(() => expect(native.send).toHaveBeenCalledWith(batch));
	});

	test("history pages continue only after the exact batch commits, then resume normal polling", async () => {
		vi.useFakeTimers();
		native.connections = [connection()];
		const collect = vi.fn();
		let committed = false;
		native.invoke.mockImplementation(async (command: string) => {
			if (command === "custom_connector_poll")
				return { installed: [{ connectionId: "con_c", revision: 3, everySeconds: 60 }], blocked: [] };
			if (command === "custom_connector_collect") return collect();
			if (command === "custom_connector_ack") return committed;
		});
		const view = render(<CustomConnectorsRuntime />);
		try {
			await vi.advanceTimersByTimeAsync(60000);
			expect(collect).toHaveBeenCalledTimes(1);
			const batch = {
				type: "connector.record",
				connectionId: "con_c",
				revision: 3,
				batchId: "con_c-1",
				sourceSyncedAt: 1764330800,
				historyPending: true,
				events: [{ sourceId: "n1", body: "short", record: { kind: "text", text: "长".repeat(3000) } }],
			};
			native.listeners.get("custom-connector-event")?.({ ...batch, truncated: true });
			expect(native.send).toHaveBeenCalledWith(batch);
			const ack = { type: "connector.event.ack", connectionId: "con_c", batchId: "con_c-1" };
			native.events[0]?.(ack);
			await vi.advanceTimersByTimeAsync(2000);
			committed = true;
			native.events[0]?.({ ...ack, batchId: "con_c-other" });
			await vi.advanceTimersByTimeAsync(2000);
			expect(collect).toHaveBeenCalledTimes(1);
			native.events[0]?.(ack);
			await vi.advanceTimersByTimeAsync(250);
			expect(collect).toHaveBeenCalledTimes(2);
			native.listeners.get("custom-connector-event")?.({ ...batch, batchId: "con_c-2" });
			native.events[0]?.({ ...ack, batchId: "con_c-2" });
			await vi.advanceTimersByTimeAsync(59999);
			expect(collect).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(collect).toHaveBeenCalledTimes(3);
			// A source that never runs out cannot trigger an unbounded rapid loop.
			for (let i = 0; i < 128; i++) {
				const batchId = `con_c-history-${i}`;
				native.listeners.get("custom-connector-event")?.({ ...batch, batchId, truncated: true });
				native.events[0]?.({ ...ack, batchId });
				await vi.advanceTimersByTimeAsync(250);
			}
			expect(collect).toHaveBeenCalledTimes(130);
			await vi.advanceTimersByTimeAsync(59750);
			expect(collect).toHaveBeenCalledTimes(131);
		} finally {
			view.unmount();
			vi.useRealTimers();
		}
	});

	test("a ready report the device wrote after confirmation goes to the socket", async () => {
		native.connections = [connection()];
		native.invoke.mockResolvedValue({ installed: [], blocked: [] });
		render(<CustomConnectorsRuntime />);
		await vi.waitFor(() => expect(native.listeners.size).toBe(2));
		const ready = {
			type: "connector.custom.ready",
			connectionId: "con_c",
			slug: "notes",
			entrySha256: "a".repeat(64),
			revision: 3,
		};
		native.listeners.get("custom-connector-ready")?.(ready);
		await vi.waitFor(() => expect(native.send).toHaveBeenCalledWith(ready));
	});

	test("a device without a session context runs nothing", async () => {
		native.context = { ownerId: "", deviceId: "", sessionId: "" };
		native.invoke.mockResolvedValue({ installed: [], blocked: [] });
		render(<CustomConnectorsRuntime />);
		expect(native.invoke).not.toHaveBeenCalled();
	});
});

test("local custom poll targets follow revisions and removal, not list identity", () => {
	native.invoke.mockResolvedValue({ installed: [], blocked: [] });
	native.connections = [connection()];
	const view = render(<CustomConnectorsRuntime />);
	try {
		native.connections = [connection()];
		view.rerender(<CustomConnectorsRuntime />);
		expect(native.invoke).toHaveBeenCalledTimes(1);
		native.connections = [connection({ revision: 4 })];
		view.rerender(<CustomConnectorsRuntime />);
		expect(native.invoke).toHaveBeenNthCalledWith(2, "custom_connector_poll", {
			context: native.context,
			connections: [{ connectionId: "con_c", revision: 4, connectorId: "custom:notes" }],
		});
		native.connections = [connection({ revision: 4, deviceId: "other" })];
		view.rerender(<CustomConnectorsRuntime />);
		expect(native.invoke).toHaveBeenNthCalledWith(3, "custom_connector_poll", {
			context: native.context,
			connections: [],
		});
		native.connections = [];
		view.rerender(<CustomConnectorsRuntime />);
		expect(native.invoke).toHaveBeenCalledTimes(3);
	} finally {
		view.unmount();
	}
});

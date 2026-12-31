// @vitest-environment jsdom
import { render, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { notifyDeviceModelEndpointsChanged } from "./device-model-native.ts";
import { DeviceModelRuntime } from "./device-model-runtime.tsx";
import { DeviceModelWireRuntime } from "./device-model-wire-runtime.tsx";

const fixture = vi.hoisted(() => ({
	context: { ownerId: "owner", deviceId: "device", sessionId: "session" },
	endpointId: "6adb6e15-c7e3-4234-8e3b-3eede765d836",
	protocol: "openai-responses",
	send: vi.fn(),
	dispose: vi.fn(),
	invoke: vi.fn(),
	sync: vi.fn(),
	refetch: vi.fn(),
	receive: (_event: unknown) => {},
}));
vi.mock("./chatgpt-provider-native.ts", () => ({ useChatGptProvider: () => undefined }));
vi.mock("./local-files.ts", () => ({ useLocalFilesContext: () => fixture.context }));
vi.mock("./device-work.ts", () => ({ beginDeviceWork: () => vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
	invoke: fixture.invoke,
	Channel: class {
		constructor(public emit: (frame: unknown) => void) {}
	},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@yonder/ui-data", () => ({
	useProviders: () => ({
		data: { items: [{ endpointId: fixture.endpointId, deviceId: "device", protocol: fixture.protocol }] },
		refetch: fixture.refetch,
	}),
	useData: () => data,
}));
const data = {
	client: { request: vi.fn(async () => ({})) },
	api: { syncDeviceProviders: fixture.sync },
	realtime: {
		status: "open",
		send: fixture.send,
		subscribe: () => () => {},
		subscribeEvents: (cb: typeof fixture.receive) => {
			fixture.receive = cb;
			return fixture.dispose;
		},
	},
};

test("file and subscription announcements replace together; malformed reads never erase either source", async () => {
	const file = { endpointId: "file", name: "Local", models: [{ id: "one" }] };
	const grant = {
		endpointId: fixture.endpointId,
		revision: 2,
		name: "ChatGPT 1",
		protocol: "openai-responses",
		models: [{ id: "same" }],
	};
	let corrupt = false;
	let revoked = false;
	let attempts = 0;
	fixture.invoke.mockImplementation(async (name: string) => {
		if (name === "local_model_status")
			return { endpoints: corrupt ? [] : [file], lastError: corrupt ? "bad file" : null, lastSyncedAt: "loaded" };
		if (name === "device_model_subscriptions") {
			attempts++;
			return revoked ? [] : [grant];
		}
		if (name === "device_model_ready") return [];
	});
	const { unmount } = render(<DeviceModelRuntime />);
	await waitFor(() =>
		expect(fixture.sync).toHaveBeenCalledExactlyOnceWith({ deviceId: "device", endpoints: [file, grant] }),
	);
	revoked = true;
	corrupt = true;
	notifyDeviceModelEndpointsChanged();
	await waitFor(() => expect(attempts).toBeGreaterThan(1));
	expect(fixture.sync).toHaveBeenCalledTimes(1);
	corrupt = false;
	notifyDeviceModelEndpointsChanged();
	await waitFor(() => expect(fixture.sync).toHaveBeenLastCalledWith({ deviceId: "device", endpoints: [file] }));
	unmount();
});

test("Responses IPC is strictly shaped, streams before completion, and cancels by native request ID", async () => {
	const { context, endpointId } = fixture;
	const protocol = "openai-responses";
	const body = { model: "same", stream: true, store: false, input: [] };
	const endpoint = { endpointId, revision: 2, protocol, label: "ChatGPT 1" };
	const data = 'data: {"type":"response.output_text.delta","delta":"hello"}\n\n';
	const completed = 'data: {"type":"response.completed"}\n\n';
	let finish = () => {};
	fixture.invoke.mockClear().mockImplementation(async (name: string, args) => {
		if (name === "device_model_ready") return [endpoint];
		if (name === "device_model_execute") {
			args.channel.emit({ type: "data", data });
			await new Promise<void>((resolve) => {
				finish = resolve;
			});
			args.channel.emit({ type: "data", data: completed });
			args.channel.emit({ type: "done" });
			return {};
		}
	});
	fixture.send.mockClear();
	const { unmount } = render(<DeviceModelRuntime />);
	await waitFor(() =>
		expect(fixture.send).toHaveBeenCalledWith({ type: "provider.relay.ready", endpoints: [endpoint] }),
	);
	const expiresAt = new Date(Date.now() + 90000).toISOString();
	const event = {
		type: "provider.relay.request",
		mode: "device-local",
		eventId: "event",
		relayId: "request",
		operation: "chat",
		endpointId,
		revision: 2,
		protocol,
		expiresAt,
		body,
	};
	fixture.receive(event);
	await waitFor(() =>
		expect(fixture.send).toHaveBeenCalledWith(
			expect.objectContaining({ type: "provider.relay.chunk", part: data, seq: 0 }),
		),
	);
	expect(fixture.invoke).toHaveBeenCalledWith("device_model_execute", {
		context,
		channel: expect.anything(),
		request: {
			requestId: "request",
			operation: "chat",
			endpointId,
			revision: 2,
			protocol,
			expiresAtMs: Date.parse(expiresAt),
			body,
		},
	});
	finish();
	await waitFor(() =>
		expect(fixture.send).toHaveBeenCalledWith(expect.objectContaining({ type: "provider.relay.end", nextSeq: 3 })),
	);
	expect(fixture.send.mock.calls.map(([m]) => m.type)).toEqual([
		"provider.relay.ready",
		"provider.relay.head",
		"provider.relay.chunk",
		"provider.relay.chunk",
		"provider.relay.chunk",
		"provider.relay.end",
	]);
	fixture.receive({ ...event, relayId: "cancel-me" });
	await waitFor(() =>
		expect(fixture.send).toHaveBeenCalledWith(
			expect.objectContaining({ type: "provider.relay.chunk", relayId: "cancel-me" }),
		),
	);
	fixture.receive({ type: "provider.relay.cancel", mode: "device-local", relayId: "cancel-me" });
	await waitFor(() =>
		expect(fixture.invoke).toHaveBeenCalledWith("device_model_cancel", { context, requestId: "cancel-me" }),
	);
	finish();
	unmount();
});

test("equivalent bindings keep the subscription and a protocol switch replaces it once", async () => {
	fixture.invoke.mockImplementation(async (name: string) => (name === "device_model_ready" ? [] : undefined));
	fixture.dispose.mockClear();
	fixture.send.mockClear();
	const view = render(<DeviceModelRuntime />);
	try {
		await waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(1));
		view.rerender(<DeviceModelRuntime />);
		expect(fixture.dispose).not.toHaveBeenCalled();
		fixture.protocol = "anthropic-messages";
		view.rerender(<DeviceModelRuntime />);
		expect(fixture.dispose).toHaveBeenCalledTimes(1);
		await waitFor(() => expect(fixture.send).toHaveBeenCalledTimes(2));
	} finally {
		view.unmount();
		fixture.protocol = "openai-responses";
	}
	expect(fixture.dispose).toHaveBeenCalledTimes(2);
});

test.each([undefined, 1_048_576, 1_048_577, 16_777_216, 16_777_217, "16777216"])(
	"both ready events relay only a supported native request limit (%s)",
	async (maxRequestBytes) => {
		const endpoint = { endpointId: fixture.endpointId, revision: 2, protocol: fixture.protocol, label: "Local" };
		fixture.invoke.mockImplementation(async (name: string) =>
			name === "device_model_ready" ? [{ ...endpoint, maxRequestBytes }] : [],
		);
		fixture.send.mockClear();
		const { unmount } = render(
			<>
				<DeviceModelRuntime />
				<DeviceModelWireRuntime />
			</>,
		);
		const endpoints = [
			maxRequestBytes === 1_048_576 || maxRequestBytes === 16_777_216 ? { ...endpoint, maxRequestBytes } : endpoint,
		];
		await waitFor(() => {
			expect(fixture.send).toHaveBeenCalledWith({ type: "provider.relay.ready", endpoints });
			expect(fixture.send).toHaveBeenCalledWith({ type: "device_model.ready", endpoints });
		});
		unmount();
	},
);

test.each(["provider.relay", "device_model"])(
	"%s caps legacy clock skew before native IPC, rejects expired and out-of-bounds deadlines",
	async (wire) => {
		const { endpointId, protocol } = fixture;
		const endpoint = { endpointId, revision: 2, protocol, label: "Local" };
		const body = { model: "gpt-6.3-astra", stream: true, store: false, input: [] };
		const isLocal = wire === "provider.relay";
		fixture.send.mockClear();
		fixture.invoke.mockClear().mockImplementation(async (name: string, args) => {
			if (name === "device_model_ready") return [endpoint];
			if (name === "device_model_execute") {
				args.channel.emit({ type: "done" });
				return {};
			}
		});
		const { unmount } = render(isLocal ? <DeviceModelRuntime /> : <DeviceModelWireRuntime />);
		await waitFor(() => expect(fixture.send).toHaveBeenCalledWith({ type: `${wire}.ready`, endpoints: [endpoint] }));
		const now = Date.now();
		const clock = vi.spyOn(Date, "now").mockReturnValue(now);
		try {
			const issue = (id: string, offset: number) =>
				fixture.receive({
					type: `${wire}.request`,
					...(isLocal ? { mode: "device-local", relayId: id, protocol } : { requestId: id }),
					operation: "chat",
					endpointId,
					revision: 2,
					expiresAt: new Date(now + offset).toISOString(),
					body,
				});
			issue("old", 120_125);
			issue("current", 119_125);
			issue("expired", -1);
			issue("too-far", 125_001);
			const executed = () =>
				fixture.invoke.mock.calls.filter(([name]) => name === "device_model_execute").map(([, args]) => args.request);
			await waitFor(() => expect(executed()).toHaveLength(2));
			expect(executed()).toMatchObject([
				{ requestId: "old", expiresAtMs: now + 120_000 },
				{ requestId: "current", expiresAtMs: now + 119_125 },
			]);
		} finally {
			clock.mockRestore();
			unmount();
		}
	},
);

test.each(["provider.relay", "device_model"])(
	"%s accepts twelve in-flight native requests and reports saturation without dropping the thirteenth",
	async (wire) => {
		const { endpointId, protocol } = fixture;
		const endpoint = { endpointId, revision: 2, protocol, label: "Local" };
		const local = wire === "provider.relay";
		let release!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		fixture.send.mockClear();
		data.client.request.mockClear();
		fixture.invoke.mockClear().mockImplementation(async (name: string, args) => {
			if (name === "device_model_ready") return [endpoint];
			if (name === "device_model_execute") {
				await held;
				args.channel.emit({ type: "done" });
				return { models: ["local"] };
			}
		});
		const view = render(local ? <DeviceModelRuntime /> : <DeviceModelWireRuntime />);
		try {
			await waitFor(() => expect(fixture.send).toHaveBeenCalledWith({ type: `${wire}.ready`, endpoints: [endpoint] }));
			for (let i = 0; i < 13; i++) {
				const id = `parallel-${i}`;
				fixture.receive({
					type: `${wire}.request`,
					...(local ? { mode: "device-local", relayId: id, protocol } : { requestId: id }),
					operation: "discover",
					endpointId,
					revision: 2,
					expiresAt: new Date(Date.now() + 90_000).toISOString(),
				});
			}
			await waitFor(() =>
				expect(fixture.invoke.mock.calls.filter(([name]) => name === "device_model_execute")).toHaveLength(12),
			);
			if (local)
				expect(fixture.send).toHaveBeenCalledWith(
					expect.objectContaining({ relayId: "parallel-12", error: "rate_limited" }),
				);
			else
				expect(data.client.request).toHaveBeenCalledWith(
					expect.stringContaining("parallel-12/result"),
					expect.objectContaining({ body: { error: "rate_limited" } }),
				);
		} finally {
			view.unmount();
			release();
		}
	},
);

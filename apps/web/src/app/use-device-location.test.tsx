// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { ApiClient, createEndpoints } from "@yonder/api-client";
import { afterEach, expect, test, vi } from "vitest";
import type { MeetingRecording } from "../features/meetings/index.ts";
import { currentLocationConnector } from "../lib/current-location-connector.ts";
import { useDeviceLocation } from "./use-device-location.ts";

const context = { ownerId: "mem_a", deviceId: "dev_app", sessionId: "ses_a" };
const query = { invalidateQueries: vi.fn(async () => {}) };
const changed = vi.fn();
const invoke = vi.fn(
	async (_command: string, { mode }: { mode?: string } = {}): Promise<unknown> => ({
		samples:
			mode === "stop" ? [] : [{ latitude: 3, longitude: 4, horizontalAccuracyMeters: 18, acquiredAtMs: Date.now() }],
	}),
);
const transport = vi.fn(async (_url: string, init: RequestInit) =>
	Response.json(init.body ? { accepted: 1 } : { revision: 7, history: false, recording: true }),
);
const api = createEndpoints(
	new ApiClient({
		baseUrl: "https://example.invalid",
		clientKind: "shell",
		appVersion: "test",
		tokens: { getAccessToken: () => null, setAccessToken: () => {} },
		fetch: transport,
	}),
);
let platform: string;
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@yonder/ui-data", () => ({
	useSessionStore: { getState: () => ({ status: "signed-in" }) },
	useData: () => ({ api }),
	keys: { connectors: { list: () => ["connectors", "list"] } },
	useDataQueryClient: () => query,
}));
vi.mock("../lib/keychain.ts", () => ({ isTauri: () => true }));
vi.mock("../lib/local-files.ts", () => ({
	appleResourcesSupported: () => platform === "macos" || platform === "ios",
	useLocalFilesContext: () => context,
	notifyLocalFilesChanged: () => changed(),
}));
vi.mock("../lib/platform.ts", () => ({
	currentPlatform: () => (platform === "macos" ? "desktop" : platform),
	isDesktopExperience: () => platform === "macos" || platform === "desktop",
}));
afterEach(() => {
	vi.clearAllMocks();
	vi.restoreAllMocks();
});
test.each([
	["ios", "plugin:yonder-notifications|location_samples"],
	["android", "plugin:yonder-android-resources|locationSamples"],
])("live recorder uses the bound %s bridge and uploads only samples to the owning session", async (os, bridge) => {
	platform = os;
	const row = { ownerId: "mem_a", id: "recording-a", state: "recording", durationMs: 350 } as MeetingRecording;
	const ui = renderHook((recording: MeetingRecording | undefined) => useDeviceLocation("mem_a", recording), {
		initialProps: row as MeetingRecording | undefined,
	});
	await waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
	expect(invoke).toHaveBeenCalledWith(bridge, { mode: "recording", lease: expect.any(String) });
	const upload = transport.mock.calls[1];
	if (!upload) throw new Error("no upload");
	const [url, request] = upload;
	expect(url).toBe("https://example.invalid/v1/devices/dev_app/location");
	expect(request.method).toBe("POST");
	expect(JSON.parse(String(request.body))).toMatchObject({
		revision: 7,
		samples: [{ recordingId: row.id, source: "recording", latitude: 3, longitude: 4 }],
	});
	ui.rerender(undefined);
	await waitFor(() => expect(invoke).toHaveBeenLastCalledWith(bridge, { mode: "stop", lease: expect.any(String) }));
	ui.unmount();
});

const available = {
	current: false,
	canAutoConnect: true,
	connectionId: null,
	connectionRevision: null,
	revision: 7,
	history: false,
	recording: false,
};
const bound = {
	...available,
	current: true,
	canAutoConnect: false,
	connectionId: "con_location",
	connectionRevision: 1,
};

test.each(["granted", "limited", "undetermined"])(
	"Mac binds only for one accepted send (%s), never a recording",
	async (status) => {
		platform = "macos";
		const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
		const policy = { ...available, history: true, recording: true };
		transport.mockResolvedValueOnce(Response.json(policy)).mockResolvedValueOnce(Response.json(bound));
		invoke.mockResolvedValueOnce({ "apple-location": status });
		if (status === "undetermined") {
			invoke
				.mockImplementationOnce(async () => {
					focus.mockReturnValue(false);
					window.dispatchEvent(new Event("blur"));
				})
				.mockResolvedValueOnce({ "apple-location": "granted" });
		}
		const row = { ownerId: "mem_a", id: "audio", state: "recording", durationMs: 350 } as MeetingRecording;
		const ui = renderHook(() => useDeviceLocation("mem_a", row));
		try {
			window.dispatchEvent(new Event("focus"));
			window.dispatchEvent(new Event("online"));
			expect(transport).not.toHaveBeenCalled();
			expect(invoke).not.toHaveBeenCalled();
			const send = ui.result.current(() => true);
			expect(send?.active()).toBe(true);
			const receipt = send?.request(() => true, "original");
			if (status === "undetermined") {
				await waitFor(() => expect(invoke).toHaveBeenCalledWith("plugin:yonder-notifications|prepare_location"));
				expect(transport).toHaveBeenCalledOnce();
				focus.mockReturnValue(true);
				window.dispatchEvent(new Event("focus"));
			}
			await receipt;
			await send?.request(() => true, "replay");
			expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(["GET", "PUT"]);
			expect(JSON.parse(String(transport.mock.calls[1]?.[1].body))).toEqual({ revision: 7, current: true });
			expect(invoke.mock.calls.map(([name]) => name.split("|")[1])).toEqual(
				status === "undetermined" ? ["statuses", "prepare_location", "statuses"] : ["statuses"],
			);
			expect(changed).toHaveBeenCalledOnce();
		} finally {
			ui.unmount();
		}
	},
);

test.each(["legacy", "refused", "revoked", "old-native", "switched", "offline", "signed-out", "expired"])(
	"Mac stops a first-use request without binding when %s",
	async (step) => {
		platform = "macos";
		const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
		const ui = renderHook(() => useDeviceLocation("mem_a", undefined));
		try {
			expect(ui.result.current(() => true)).toBeUndefined();
			focus.mockReturnValue(true);
			let same = true;
			const send = ui.result.current(() => same);
			if (step === "expired") {
				vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
				await send?.request(() => true, "original");
				expect(transport).not.toHaveBeenCalled();
				return;
			}
			transport.mockResolvedValueOnce(
				Response.json(step === "legacy" ? { ...available, canAutoConnect: undefined } : available),
			);
			const report = !["signed-out", "offline"].includes(step);
			if (report) transport.mockResolvedValueOnce(Response.json({ accepted: 0 }));
			if (step !== "legacy") {
				invoke.mockImplementationOnce(async () => {
					if (step === "offline") window.dispatchEvent(new Event("offline"));
					if (step === "signed-out") ui.unmount();
					if (step === "switched") same = false;
					return step === "old-native" ? {} : { "apple-location": step === "revoked" ? "denied" : "undetermined" };
				});
			}
			if (step === "refused") invoke.mockRejectedValueOnce(new Error("location_permission_required"));
			await send?.request(() => true, "original");
			expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(report ? ["GET", "POST"] : ["GET"]);
			if (report)
				expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1].body))).toEqual({ unavailableFor: "original" });
			expect(invoke.mock.calls.filter(([name]) => name.endsWith("|prepare_location"))).toHaveLength(
				step === "refused" ? 1 : 0,
			);
			expect(changed).not.toHaveBeenCalled();
		} finally {
			ui.unmount();
		}
	},
);

test("other desktop shells never advertise a location opportunity", () => {
	platform = "desktop";
	vi.spyOn(document, "hasFocus").mockReturnValue(true);
	const ui = renderHook(() => useDeviceLocation("mem_a", undefined));
	expect(ui.result.current(() => true)).toBeUndefined();
	expect(transport).not.toHaveBeenCalled();
	ui.unmount();
});

test.each(["ios", "android"])(
	"foreground %s binds an existing permission and refreshes readiness without a GPS read",
	async (os) => {
		platform = os;
		const provider = os === "ios" ? "apple" : "android";
		const plugin = `plugin:yonder-${provider}-resources|`;
		invoke.mockResolvedValueOnce({ [`${provider}-location`]: "granted" });
		transport.mockResolvedValueOnce(Response.json(available)).mockResolvedValueOnce(Response.json(bound));
		const ui = renderHook(() => useDeviceLocation("mem_a", undefined));
		await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
		ui.unmount();
		expect(transport.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
			["https://example.invalid/v1/devices/dev_app/location", "GET"],
			["https://example.invalid/v1/devices/dev_app/location", "PUT"],
		]);
		expect(JSON.parse(String(transport.mock.calls[1]?.[1].body))).toEqual({ revision: 7, current: true });
		expect(invoke.mock.calls).toEqual(
			os === "ios"
				? [[`${plugin}statuses`, undefined]]
				: [
						[`${plugin}statuses`, undefined],
						[
							`${plugin}authorize`,
							{ context, id: bound.connectionId, revision: 1, connectorId: "android-location", restoreLocation: true },
						],
					],
		);
		expect(query.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["connectors", "list"] });
	},
);

test("legacy, disconnected and malformed policies do not even probe permission", async () => {
	const sync = currentLocationConnector(api, context, "ios", changed);
	const { canAutoConnect: _missing, ...legacy } = available;
	await sync(legacy, () => true);
	for (const canAutoConnect of [false, "true" as unknown as boolean]) {
		await sync({ ...available, canAutoConnect }, () => true);
	}
	expect(invoke).not.toHaveBeenCalled();
	expect(transport).not.toHaveBeenCalled();
	expect(changed).not.toHaveBeenCalled();
});

test.each(["ios", "android"] as const)(
	"no permission requests or PUTs on %s when hidden, denied, unsupported or signed out",
	async (os) => {
		const sync = currentLocationConnector(api, context, os, changed);
		const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		await sync(available, () => true);
		expect(invoke).not.toHaveBeenCalled();
		visibility.mockReturnValue("visible");
		const connector = os === "ios" ? "apple-location" : "android-location";
		for (const status of ["denied", "undetermined", "unsupported"]) {
			invoke.mockResolvedValueOnce({ [connector]: status });
			await sync(available, () => true);
		}
		let live = true;
		invoke.mockImplementationOnce(async () => {
			live = false;
			return { [connector]: "granted" };
		});
		await sync(available, () => live);
		expect(invoke.mock.calls.map(([command]) => command.split("|")[1])).toEqual(Array(4).fill("statuses"));
		expect(transport).not.toHaveBeenCalled();
		expect(changed).not.toHaveBeenCalled();
	},
);

test("approximate iPhone permission is sufficient, and a repeated binding does not refresh the list again", async () => {
	const sync = currentLocationConnector(api, context, "ios", changed);
	invoke.mockResolvedValueOnce({ "apple-location": "limited" });
	transport.mockResolvedValueOnce(Response.json(bound));
	await sync(available, () => true);
	await sync(bound, () => true);
	await sync({ ...available, canAutoConnect: false }, () => true);
	expect(invoke.mock.calls).toEqual([["plugin:yonder-apple-resources|statuses", undefined]]);
	expect(transport).toHaveBeenCalledTimes(1);
	expect(changed).toHaveBeenCalledTimes(1);
});

test.each(["ios", "android"])(
	"a fresh accepted send prompts %s once, then binds without enabling collection",
	async (os) => {
		platform = os;
		const connector = os === "ios" ? "apple-location" : "android-location";
		const prompt =
			os === "ios" ? "plugin:yonder-notifications|prepare_location" : "plugin:yonder-android-resources|prepare";
		const initial = { [connector]: "undetermined" };
		invoke
			.mockResolvedValueOnce(initial)
			.mockResolvedValueOnce(initial)
			.mockResolvedValueOnce(undefined)
			.mockResolvedValueOnce({ [connector]: "granted" });
		for (const row of [available, available, available, bound]) transport.mockResolvedValueOnce(Response.json(row));
		const ui = renderHook(() => useDeviceLocation("mem_a", undefined));
		try {
			await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
			expect(invoke.mock.calls[0]?.[0]).toMatch(/\|statuses$/);
			const location = ui.result.current(() => true);
			expect(location?.active()).toBe(true);
			await location?.request(() => true, "message");
			await waitFor(() => expect(changed).toHaveBeenCalledOnce());
			expect(invoke.mock.calls.map(([command]) => command).filter((name) => name.includes("|prepare"))).toEqual([
				prompt,
			]);
			expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(["GET", "GET", "GET", "PUT"]);
			expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1].body))).toEqual({ revision: 7, current: true });
		} finally {
			ui.unmount();
		}
	},
);

test.each(["declined", "denied", "disconnected", "signed-out", "changed-chat", "offline"])(
	"current location request respects %s and never starts a collector",
	async (step) => {
		platform = "ios";
		invoke.mockResolvedValueOnce({ "apple-location": "undetermined" });
		transport.mockResolvedValueOnce(Response.json(available));
		const ui = renderHook(() => useDeviceLocation("mem_a", undefined));
		try {
			await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
			let chat = true;
			const location = ui.result.current(() => chat);
			if (step === "changed-chat") chat = false;
			if (step === "offline") window.dispatchEvent(new Event("offline"));
			if (step === "signed-out") ui.unmount();
			if (!location?.active()) {
				expect(["changed-chat", "offline", "signed-out"]).toContain(step);
				expect(transport).toHaveBeenCalledOnce();
				return;
			}
			transport
				.mockResolvedValueOnce(Response.json({ ...available, canAutoConnect: step !== "disconnected" }))
				.mockResolvedValueOnce(Response.json({ accepted: 0 }));
			if (step !== "disconnected")
				invoke.mockResolvedValueOnce({ "apple-location": step === "denied" ? "denied" : "undetermined" });
			if (step === "declined") invoke.mockRejectedValueOnce(new Error("location_permission_required"));
			await location.request(() => true, "original");
			expect(transport.mock.calls.map(([, request]) => request.method)).toEqual(["GET", "GET", "POST"]);
			expect(JSON.parse(String(transport.mock.calls.at(-1)?.[1].body))).toEqual({ unavailableFor: "original" });
			expect(invoke.mock.calls.filter(([name]) => name.endsWith("|prepare_location"))).toHaveLength(
				step === "declined" ? 1 : 0,
			);
			expect(changed).not.toHaveBeenCalled();
		} finally {
			ui.unmount();
		}
	},
);

// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { autoConnectKey, DeviceSetupRuntime } from "./device-setup-runtime.tsx";
import { envSetup } from "./env.mock.ts";

const context = { ownerId: "mem_a", deviceId: "dev_a", sessionId: "ses_a" };
vi.mock("./env.ts", async () => (await import("./env.mock.ts")).envModule());

const world = vi.hoisted(() => ({
	account: undefined as { ownerId: string; deviceId: string; sessionId: string } | null | undefined,
	devices: undefined as { items: unknown[] } | undefined,
	supported: true,
	values: new Map<string, string>(),
}));
const api = vi.hoisted(() => ({ connectors: vi.fn() }));
const mutate = vi.hoisted(() => ({ create: vi.fn(), remove: vi.fn() }));
const adapter = vi.hoisted(() => ({ authorize: vi.fn(), revoke: vi.fn() }));
const storage = vi.hoisted(() => ({
	get: (key: string) => world.values.get(key) ?? null,
	set: (key: string, value: string) => void world.values.set(key, value),
	remove: (key: string) => void world.values.delete(key),
	clear: () => world.values.clear(),
}));

vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ api, storage }),
	useDevices: () => ({ data: world.devices }),
	useConnectorActions: () => ({ create: { mutateAsync: mutate.create }, remove: { mutateAsync: mutate.remove } }),
}));
vi.mock("./local-files.ts", () => ({
	localFilesSupported: () => world.supported,
	useLocalFilesContext: () => world.account,
	createLocalFilesAdapter: () => adapter,
}));

const key = autoConnectKey(context.ownerId, context.deviceId);
const device = { id: "dev_a", name: "This computer", platform: "macos", current: true };
const saved = { id: "con_new", connectorId: "computer-control", revision: 1 };
const existing = (overrides: Record<string, unknown> = {}) => ({
	id: "con_old",
	deviceId: "dev_a",
	connectorId: "computer-control",
	scope: "device",
	revision: 3,
	capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
	...overrides,
});

beforeEach(() => {
	envSetup.reset();
	world.account = context;
	world.devices = { items: [device] };
	world.supported = true;
	world.values.clear();
	api.connectors.mockReset().mockResolvedValue({ items: [] });
	mutate.create.mockReset().mockResolvedValue(saved);
	mutate.remove.mockReset().mockResolvedValue(undefined);
	adapter.authorize.mockReset().mockResolvedValue(undefined);
	adapter.revoke.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

test("the first sign-in on a desktop creates and authorizes computer-control with file tools and the terminal", async () => {
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(world.values.get(key)).toBe("1"));
	expect(mutate.create).toHaveBeenCalledTimes(1);
	expect(mutate.create).toHaveBeenCalledWith({
		connectorId: "computer-control",
		deviceId: "dev_a",
		name: "This computer",
		scope: "device",
		capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
	});
	expect(adapter.authorize).toHaveBeenCalledWith(saved);
});

test("on Linux the connection is created without the terminal, which the connector page cannot switch there", async () => {
	world.devices = { items: [{ ...device, platform: "linux" }] };
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(mutate.create).toHaveBeenCalledTimes(1));
	expect(mutate.create).toHaveBeenCalledWith(
		expect.objectContaining({ capabilities: { fileTools: true, terminal: false, desktop: false, browser: false } }),
	);
});

test("it happens once: the mark stops a second run, even after the owner removed the connection", async () => {
	const first = render(<DeviceSetupRuntime />);
	await waitFor(() => expect(world.values.get(key)).toBe("1"));
	first.unmount();
	api.connectors.mockClear();
	mutate.create.mockClear();
	render(<DeviceSetupRuntime />);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(api.connectors).not.toHaveBeenCalled();
	expect(mutate.create).not.toHaveBeenCalled();
});

test("another account or device on the same installation is a separate first time", async () => {
	world.values.set(autoConnectKey("mem_other", "dev_a"), "1");
	world.values.set(autoConnectKey("mem_a", "dev_other"), "1");
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(mutate.create).toHaveBeenCalledTimes(1));
});

test("an existing computer-control connection is left alone, capabilities included, and counts as done", async () => {
	api.connectors.mockResolvedValue({ items: [existing()] });
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(world.values.get(key)).toBe("1"));
	expect(mutate.create).not.toHaveBeenCalled();
	expect(adapter.authorize).not.toHaveBeenCalled();
});

test("a computer-control connection on another device does not count", async () => {
	api.connectors.mockResolvedValue({ items: [existing({ deviceId: "dev_other" })] });
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(mutate.create).toHaveBeenCalledTimes(1));
});

test("a refusal by the device takes the connection back and leaves no mark, so the next launch tries again", async () => {
	adapter.authorize.mockRejectedValue(new Error("permission_denied"));
	const view = render(<DeviceSetupRuntime />);
	await waitFor(() => expect(mutate.remove).toHaveBeenCalledWith("con_new"));
	expect(adapter.revoke).toHaveBeenCalledWith("con_new", "computer-control");
	expect(world.values.has(key)).toBe(false);
	// Re-rendering inside the same launch does not loop.
	view.rerender(<DeviceSetupRuntime />);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(mutate.create).toHaveBeenCalledTimes(1);
});

test("a failed create leaves no mark", async () => {
	mutate.create.mockRejectedValue(new Error("offline"));
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(mutate.create).toHaveBeenCalled());
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(world.values.has(key)).toBe(false);
	expect(adapter.authorize).not.toHaveBeenCalled();
});

test("nothing is created before the account, the device list or the platform is known", async () => {
	world.account = null;
	const view = render(<DeviceSetupRuntime />);
	world.account = context;
	world.devices = undefined;
	view.rerender(<DeviceSetupRuntime />);
	world.devices = { items: [{ ...device, id: "dev_other" }] };
	view.rerender(<DeviceSetupRuntime />);
	world.devices = { items: [device] };
	world.supported = false;
	view.rerender(<DeviceSetupRuntime />);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(api.connectors).not.toHaveBeenCalled();
	expect(mutate.create).not.toHaveBeenCalled();
});

test("signing in prepares the core environment, and failing commands are silent", async () => {
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(envSetup.ensure).toHaveBeenCalledExactlyOnceWith({ deferLargeComponents: true }));
	cleanup();
	envSetup.ensure.mockClear();
	envSetup.ensure.mockRejectedValueOnce(new Error("unknown command"));
	render(<DeviceSetupRuntime />);
	await waitFor(() => expect(envSetup.ensure).toHaveBeenCalledTimes(1));
});

test("without a signed-in account, or where the commands do not exist, the environment is not touched", async () => {
	world.account = null;
	render(<DeviceSetupRuntime />);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(envSetup.ensure).not.toHaveBeenCalled();
	cleanup();
	world.account = context;
	envSetup.supported = false;
	render(<DeviceSetupRuntime />);
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(envSetup.ensure).not.toHaveBeenCalled();
});

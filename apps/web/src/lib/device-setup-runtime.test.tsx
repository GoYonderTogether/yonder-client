// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DeviceSetupRuntime } from "./device-setup-runtime.tsx";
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

test.each(["macos", "windows", "linux"])(
	"first and repeat sign-in on %s never create, change or remove grants",
	async (platform) => {
		world.devices = { items: [{ ...device, platform }] };
		const first = render(<DeviceSetupRuntime />);
		await waitFor(() => expect(envSetup.ensure).toHaveBeenCalledOnce());
		first.unmount();
		api.connectors.mockResolvedValue({ items: [existing()] });
		world.account = { ...context, sessionId: "ses_b" };
		render(<DeviceSetupRuntime />);
		await waitFor(() => expect(envSetup.ensure).toHaveBeenCalledTimes(2));
		expect(api.connectors).not.toHaveBeenCalled();
		expect(mutate.create).not.toHaveBeenCalled();
		expect(mutate.remove).not.toHaveBeenCalled();
		expect(adapter.authorize).not.toHaveBeenCalled();
		expect(adapter.revoke).not.toHaveBeenCalled();
		expect(world.values.size).toBe(0);
	},
);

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

// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const ready = {
	selected: "builtin",
	cliStatus: "ready",
	daemonRunning: true,
	daemonCompatible: true,
	profiles: [{ engine: "chrome", id: "work", label: "Work" }],
};
const grant = {
	...base,
	id: "con_b",
	connectorId: "computer-control" as const,
	capabilities: { fileTools: true, terminal: true, browser: true, desktop: false },
};

test("a switch that is off does not inspect or claim access to any local browser", () => {
	invoke.mockReset().mockResolvedValue(ready);
	state.instances = [{ ...grant, capabilities: { ...grant.capabilities, browser: false } }];
	show(adapter());
	expect(screen.getByRole("switch", { name: /Browser control/ })).not.toBeChecked();
	expect(screen.queryByRole("button", { name: "Chrome" })).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});

test("an online device waits for its browser grant before reading profiles", async () => {
	invoke.mockReset().mockResolvedValue(ready);
	state.instances = [base, { ...grant, status: "offline" }];
	const native = adapter();
	const rerender = show(native);
	expect(screen.getByRole("switch", { name: /Browser control.*Waiting for authorization/ })).toBeVisible();
	expect(invoke).not.toHaveBeenCalled();
	state.instances = [base, grant];
	rerender(native);
	expect(await screen.findByRole("button", { name: "Chrome" })).toBeVisible();
	expect(screen.queryByText("Waiting for authorization…")).toBeNull();
	expect(invoke.mock.calls.map(([command]) => command)).toEqual(["task_browser_engines"]);
});

test("a remote browser grant does not inspect or change this device's browser", () => {
	invoke.mockReset().mockResolvedValue(ready);
	state.devices = [{ ...firstDevice, current: false }];
	state.instances = [{ ...grant, currentDevice: false }];
	show(adapter());
	expect(screen.getByRole("switch", { name: /Browser control/ })).toBeChecked();
	expect(screen.queryByRole("button", { name: "Chrome" })).toBeNull();
	expect(invoke).not.toHaveBeenCalled();
});

test("a disconnected profile is not restored by another engine with the same id", async () => {
	invoke.mockReset().mockResolvedValue({ ...ready, selected: "edge", browserId: "work" });
	state.instances = [grant];
	show(adapter());
	expect(await screen.findByText(/selected Edge profile is disconnected/)).toBeVisible();
	expect(invoke.mock.calls.every(([command]) => command === "task_browser_engines")).toBe(true);
	fireEvent.click(screen.getByRole("button", { name: "Use the built-in browser" }));
	await waitFor(() => expect(invoke).toHaveBeenCalledWith("task_browser_select_engine", { engine: "builtin" }));
});

test("a stopped service requires an explicit connection before opening any profile", async () => {
	invoke.mockReset().mockResolvedValue({ ...ready, daemonRunning: false, daemonCompatible: null });
	state.instances = [grant];
	show(adapter());
	fireEvent.click(await screen.findByRole("button", { name: "Chrome" }));
	const dialog = await screen.findByRole("dialog");
	const connect = await within(dialog).findByRole("button", { name: "Connect BrowserSkill" });
	expect(within(dialog).queryByRole("combobox")).toBeNull();
	expect(invoke.mock.calls.every(([command]) => command === "task_browser_engines")).toBe(true);
	invoke.mockResolvedValue(ready);
	fireEvent.click(connect);
	expect(await within(dialog).findByRole("combobox")).toBeVisible();
	expect(invoke).toHaveBeenCalledWith("task_browser_connect", { engine: "chrome", openStore: false });
});

test("an incompatible service never offers stale profiles or an extension reinstall", async () => {
	invoke.mockReset().mockResolvedValue({ ...ready, daemonVersion: "0.7.1", daemonCompatible: false });
	state.instances = [grant];
	show(adapter());
	expect(await screen.findByText(/running BrowserSkill service .*0.7.1.* incompatible/)).toBeVisible();
	expect(screen.queryByRole("button", { name: "Chrome" })).toBeNull();
	expect(screen.queryByText(/extension store/i)).toBeNull();
	invoke.mockResolvedValue(ready);
	fireEvent.click(screen.getByRole("button", { name: "Refresh connection" }));
	fireEvent.click(await screen.findByRole("button", { name: "Chrome" }));
	const dialog = await screen.findByRole("dialog", { name: "Use Chrome for task browsing" });
	expect(await within(dialog).findByRole("radio", { name: "Private window" })).toBeChecked();
	fireEvent.click(within(dialog).getByRole("button", { name: "Use Chrome for task browsing" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith("task_browser_select_engine", {
			engine: "chrome",
			browserId: "work",
			privateMode: true,
		}),
	);
	expect(state.create).not.toHaveBeenCalled();
	expect(state.update).not.toHaveBeenCalled();
});

test("browser setup rechecks the service when opening the task chooser", async () => {
	invoke
		.mockReset()
		.mockResolvedValueOnce(ready)
		.mockResolvedValue({ ...ready, daemonVersion: "0.7.1", daemonCompatible: false });
	state.instances = [grant];
	show(adapter());
	fireEvent.click(await screen.findByRole("button", { name: "Chrome" }));
	const dialog = await screen.findByRole("dialog");
	expect(await within(dialog).findByText(/running BrowserSkill service .*0.7.1.* incompatible/)).toBeVisible();
	expect(within(dialog).queryByRole("combobox")).toBeNull();
	expect(within(dialog).queryByRole("button", { name: /extension store/i })).toBeNull();
	expect(invoke.mock.calls.every(([command]) => command === "task_browser_engines")).toBe(true);
});

test.each([
	["missing", /desktop tools are missing/],
	["incompatible", /installed BrowserSkill desktop tools are incompatible/],
] as const)("reports %s desktop tools without offering an installer", async (cliStatus, message) => {
	invoke.mockReset().mockResolvedValue({ ...ready, cliStatus });
	state.instances = [grant];
	show(adapter());
	expect(await screen.findByText(message)).toBeVisible();
	expect(screen.queryByRole("button", { name: /install|Chrome|Edge/i })).toBeNull();
	expect(invoke.mock.calls.every(([command]) => command === "task_browser_engines")).toBe(true);
});

test("the browser row grants the browser capability through its own switch", async () => {
	const native = adapter();
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).getByRole("switch", { name: /Browser control/ })).toBeVisible();
	const row = await within(dialog).findByRole("switch", { name: /Browser control/ });
	await waitFor(() => expect(row).toBeEnabled());
	fireEvent.click(row);
	await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
	expect(state.create).toHaveBeenCalledWith(
		expect.objectContaining({
			connectorId: "computer-control",
			capabilities: { fileTools: false, terminal: false, browser: true, desktop: false },
		}),
	);
});

test("turning browser control off keeps the same grant's file tools and terminal", async () => {
	state.instances = [base, grant];
	invoke.mockReset().mockResolvedValue(ready);
	const native = adapter();
	state.update.mockResolvedValue({
		...base,
		id: "con_b",
		connectorId: "computer-control",
		revision: 2,
		capabilities: { fileTools: true, terminal: true, browser: false, desktop: false },
	});
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).getByRole("switch", { name: /Browser control/ })).toBeVisible();
	fireEvent.click(within(dialog).getByRole("switch", { name: /Browser control/ }));
	await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
	expect(state.update).toHaveBeenCalledWith({
		id: "con_b",
		expectedRevision: 1,
		capabilities: { fileTools: true, terminal: true, browser: false, desktop: false },
	});
	expect(state.remove).not.toHaveBeenCalled();
});

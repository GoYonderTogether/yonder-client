// @vitest-environment jsdom

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { expect, test, vi } from "vitest";
import { adapter, base, both, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

test("file access and three independent controls are visible directly on the device with no master switch", () => {
	show(adapter());
	const region = within(screen.getByRole("region", { name: "Windows PC" }));
	expect(region.getAllByRole("switch")).toHaveLength(3);
	for (const name of ["Terminal", "Desktop control", "Browser control"])
		expect(region.getByRole("switch", { name: new RegExp(name) })).not.toBeChecked();
	expect(screen.queryByText(/Computer access/)).toBeNull();
	expect(state.create).not.toHaveBeenCalled();
});

test("read access does not grant file modification or another capability", async () => {
	const native = adapter();
	show(native);
	fireEvent.change(screen.getByRole("combobox"), { target: { value: "read" } });
	await waitFor(() => expect(native.authorize).toHaveBeenCalledOnce());
	expect(state.create).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({
			connectorId: "local-files",
			scope: "device",
			capabilities: { fileTools: false, terminal: false, desktop: false, browser: false },
		}),
	);
});

test("view and modify grants read before write", async () => {
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).getByRole("combobox", { name: "Computer files" })).toBeVisible();
	fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "write" } });
	await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
	expect(state.create.mock.calls[0]?.[0].connectorId).toBe("local-files");
	expect(state.create).toHaveBeenCalledWith(
		expect.objectContaining({
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
		}),
	);
});

test.each([false, true])("changing file tools from %s preserves the three other capabilities", async (fileTools) => {
	const grant: ConnectorInstance = {
		...base,
		id: "con_b",
		connectorId: "computer-control",
		capabilities: { fileTools, terminal: true, desktop: true, browser: true },
	};
	const capabilities = { ...grant.capabilities, fileTools: !fileTools };
	state.instances = [base, grant];
	state.update.mockResolvedValue({ ...grant, capabilities, revision: 2 });
	const native = adapter();
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const files = within(dialog).getByRole("combobox", { name: "Computer files" });
	expect(files).toHaveValue(fileTools ? "write" : "read");
	fireEvent.change(files, { target: { value: fileTools ? "read" : "write" } });
	await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: grant.id, expectedRevision: 1, capabilities }));
	expect(state.create).not.toHaveBeenCalled();
	expect(state.remove).not.toHaveBeenCalled();
	expect(native.authorize).toHaveBeenCalledWith(expect.objectContaining({ capabilities }));
});

test("turning off file access revokes locally and removes every grant", async () => {
	state.instances = both;
	const native = adapter();
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "off" } });
	await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(2));
	expect(native.revoke).toHaveBeenCalledWith("con_a", "local-files");
	expect(native.revoke).toHaveBeenCalledWith("con_b", "computer-control");
});

test("the terminal is granted by its own switch", async () => {
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const terminal = within(dialog).getByRole("switch", { name: /Terminal/ });
	await waitFor(() => expect(terminal).toBeEnabled());
	fireEvent.click(terminal);
	await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
	expect(state.create).toHaveBeenCalledWith(
		expect.objectContaining({
			connectorId: "computer-control",
			capabilities: { fileTools: false, terminal: true, desktop: false, browser: false },
		}),
	);
	// The row states the consequence in full, in front of the switch.
	expect(
		within(dialog).getByText("Run any command as your system user, including deleting files and using the network."),
	).toBeVisible();
});

test("turning the terminal off keeps the same grant's file tools", async () => {
	state.instances = [
		base,
		{
			...base,
			id: "con_b",
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
		},
	];
	const native = adapter();
	state.update.mockResolvedValue({
		...base,
		id: "con_b",
		connectorId: "computer-control",
		revision: 2,
		capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
	});
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	fireEvent.click(within(dialog).getByRole("switch", { name: /Terminal/ }));
	await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
	expect(state.update).toHaveBeenCalledWith({
		id: "con_b",
		expectedRevision: 1,
		capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
	});
	// Removing the grant would revoke the file tools too; the capability change is what is written.
	expect(state.remove).not.toHaveBeenCalled();
	// The device stores the changed grant again, so its local library matches the server.
	expect(native.authorize).toHaveBeenCalledWith(
		expect.objectContaining({ capabilities: { fileTools: true, terminal: false, desktop: false, browser: false } }),
	);
});

test("turning off a duplicated capability removes only that capability across grants", async () => {
	state.instances = [
		{
			...(both[1] as ConnectorInstance),
			capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
		},
		{
			...(both[1] as ConnectorInstance),
			id: "terminal_only",
			capabilities: { fileTools: false, terminal: true, desktop: false, browser: false },
		},
	];
	state.update.mockResolvedValue({ ...both[1], revision: 2 });
	show(adapter());
	fireEvent.click(screen.getByRole("switch", { name: /Terminal/ }));
	await waitFor(() => expect(state.remove).toHaveBeenCalledExactlyOnceWith("terminal_only"));
	expect(state.update).toHaveBeenCalledExactlyOnceWith({
		id: "con_b",
		expectedRevision: 1,
		capabilities: { fileTools: true, terminal: false, desktop: false, browser: false },
	});
});

test("a device platform without the terminal never shows the row", () => {
	state.devices = [{ ...firstDevice, platform: "linux" }];
	state.catalog = (["local-files", "computer-control"] as const).map((id) => ({
		id,
		name: id,
		description: id,
		kind: "device" as const,
		platforms: ["windows", "linux"] as ("windows" | "linux")[],
	}));
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).queryByRole("switch", { name: /Terminal/ })).toBeNull();
});

test("desktop control is granted by its own switch", async () => {
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const desktop = within(dialog).getByRole("switch", { name: /Desktop control/ });
	await waitFor(() => expect(desktop).toBeEnabled());
	fireEvent.click(desktop);
	await waitFor(() => expect(state.create).toHaveBeenCalledOnce());
	expect(state.create).toHaveBeenCalledWith(
		expect.objectContaining({
			connectorId: "computer-control",
			capabilities: { fileTools: false, terminal: false, desktop: true, browser: false },
		}),
	);
	// The row states the consequence in full, in front of the switch.
	expect(within(dialog).getByText("View the screen and control the mouse and keyboard.")).toBeVisible();
});

test("only this Mac shows Screen Recording and refreshes it after opening settings", async () => {
	const mac = { ...firstDevice, name: "This Mac", platform: "macos" as const };
	state.devices = [mac, { ...mac, id: "dev_other", name: "Other Mac", current: false }];
	state.catalog = (["local-files", "computer-control"] as const).map((id) => ({
		id,
		name: id,
		description: id,
		kind: "device",
		platforms: ["macos"],
	}));
	const status = vi
		.fn<() => Promise<"off" | "granted">>()
		.mockRejectedValueOnce(new Error("probe"))
		.mockResolvedValueOnce("off")
		.mockResolvedValue("granted");
	const openSettings = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
	const stop = vi.fn();
	let focus = () => {};
	const rerender = show({
		...adapter(),
		screenRecording: {
			status,
			openSettings,
			subscribeFocus(change) {
				focus = change;
				return stop;
			},
		},
	});
	const dialog = screen.getByRole("region", { name: "This Mac" });
	const retry = await within(dialog).findByRole("button", { name: /Screen Recording.*Try again/i });
	fireEvent.click(retry);
	const settings = await within(dialog).findByRole("button", { name: /Screen Recording.*Open System Settings/ });
	expect(settings).toHaveTextContent("Off for Yonder");
	expect(openSettings).not.toHaveBeenCalled();
	fireEvent.click(settings);
	expect(openSettings).toHaveBeenCalledOnce();
	expect(state.create).not.toHaveBeenCalled();
	expect(state.update).not.toHaveBeenCalled();
	await act(async () => focus());
	expect(within(dialog).getByText("Allowed")).toBeVisible();
	expect(
		within(dialog).queryByRole("button", { name: /Screen Recording.*Open System Settings/ }),
	).not.toBeInTheDocument();
	expect(within(screen.getByRole("region", { name: "Other Mac" })).queryByText("Screen Recording")).toBeNull();
	rerender(adapter());
	expect(stop).toHaveBeenCalledOnce();
});

test("turning desktop control off keeps the same grant's file tools and terminal", async () => {
	state.instances = [
		base,
		{
			...base,
			id: "con_b",
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: true, desktop: true, browser: false },
		},
	];
	const native = adapter();
	state.update.mockResolvedValue({
		...base,
		id: "con_b",
		connectorId: "computer-control",
		revision: 2,
		capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
	});
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	fireEvent.click(within(dialog).getByRole("switch", { name: /Desktop control/ }));
	await waitFor(() => expect(state.update).toHaveBeenCalledOnce());
	expect(state.update).toHaveBeenCalledWith({
		id: "con_b",
		expectedRevision: 1,
		capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
	});
	expect(state.remove).not.toHaveBeenCalled();
});

test("a folder-only grant remains visible without silently expanding to all files", () => {
	state.instances = [{ ...base, scope: "folder" }];
	show(adapter());
	expect(screen.getByRole("combobox")).toHaveValue("off");
	expect(screen.getByText(/Only the previously selected folder/)).toBeVisible();
	expect(state.create).not.toHaveBeenCalled();
});

test("desktop control never shows on a platform without a desktop backend", () => {
	state.devices = [{ ...firstDevice, platform: "linux" }];
	state.catalog = (["local-files", "computer-control"] as const).map((id) => ({
		id,
		name: id,
		description: id,
		kind: "device" as const,
		platforms: ["windows", "linux"] as ("windows" | "linux")[],
	}));
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).queryByRole("switch", { name: /Desktop control/ })).toBeNull();
});

test("an offline device says so once in its heading and greys its card", () => {
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = both.map((item) => ({ ...item, status: "offline" as const, currentDevice: false }));
	show(adapter());
	expect(within(screen.getByRole("region", { name: "Windows PC" })).getByText(/Offline/)).toBeVisible();
	expect(screen.getByRole("switch", { name: /Terminal/ })).toBeDisabled();
});

test("web and unsupported devices get no section", () => {
	state.devices = [
		{ ...firstDevice, id: "web", name: "Browser", platform: "web" },
		{ ...firstDevice, id: "phone", name: "iPhone", platform: "ios", current: false },
		firstDevice,
	];
	show(adapter());
	expect(screen.getAllByRole("region")).toHaveLength(1);
	expect(within(screen.getByRole("navigation", { name: "Device" })).getAllByRole("button")).toHaveLength(2);
});

test.each([
	["macos", true, false],
	["ios", false, false],
	["ios", true, true],
] as const)("alarms on the current %s device with native support %s", (platform, supported, visible) => {
	state.devices = [{ ...firstDevice, platform }];
	state.catalog = (["apple-alarms", "apple-alarms-write"] as const).map((id) => ({
		id,
		name: id,
		description: id,
		kind: "device",
		platforms: ["ios"],
	}));
	show({ ...adapter(), supports: () => supported });
	const cards = screen.queryAllByRole("button", { name: /Yonder alarms/i });
	expect(cards.length > 0).toBe(visible);
});

test("shows the empty state when no signed-in device can connect", () => {
	state.devices = [{ ...firstDevice, id: "phone", name: "iPhone", platform: "ios" }];
	show();
	expect(screen.queryByRole("navigation", { name: "Device" })).toBeNull();
	expect(screen.getByText("No connectors available")).toBeVisible();
});

const secondDevice: DeviceSummary = { ...firstDevice, id: "dev_b", name: "Office PC", current: false };
const secondGrants: ConnectorInstance[] = both.map((item) => ({
	...item,
	id: `${item.id}_b`,
	deviceId: "dev_b",
	deviceName: "Office PC",
	currentDevice: false,
}));

test("batch connection performs no writes until the owner has made a choice and confirmed", () => {
	show(adapter());
	fireEvent.click(screen.getByRole("button", { name: "Connect in bulk" }));
	expect(screen.getAllByRole("checkbox")).toHaveLength(3);
	for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
	expect(screen.getByRole("button", { name: /Allow selected/ })).toBeDisabled();
	expect(state.create).not.toHaveBeenCalled();
});

test("an offline device shows a dropped-connection mark and a retry on the device", () => {
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = both.map((item) => ({ ...item, status: "offline" as const, currentDevice: false }));
	show(adapter());
	expect(screen.getByRole("combobox")).toHaveValue("write");
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
	expect(state.refetch).toHaveBeenCalled();
});

test("closing one device leaves the other device's grants alone", async () => {
	state.devices = [{ ...firstDevice }, secondDevice];
	state.instances = [...both, ...secondGrants];
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "off" } });
	await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(2));
	expect(state.remove).not.toHaveBeenCalledWith("con_a_b");
	expect(state.remove).not.toHaveBeenCalledWith("con_b_b");
});

test("remote grants can be revoked without touching a local grant or allowing more", async () => {
	state.devices = [{ ...firstDevice }, secondDevice];
	state.instances = [...both, ...secondGrants];
	const native = adapter();
	show(native);
	const other = within(screen.getByRole("region", { name: "Office PC" }));
	expect(other.getByRole("switch", { name: /Terminal/ })).toBeDisabled();
	fireEvent.change(other.getByRole("combobox"), { target: { value: "off" } });
	await waitFor(() => expect(state.remove.mock.calls).toEqual([["con_b_b"], ["con_a_b"]]));
	expect(native.revoke).not.toHaveBeenCalled();
});

test("try it names the device when two are ready", () => {
	const tried = vi.fn();
	state.devices = [{ ...firstDevice }, secondDevice];
	state.instances = [...both, ...secondGrants];
	show(adapter(), tried);
	const dialog = screen.getByRole("region", { name: "Office PC" });
	fireEvent.click(within(dialog).getByRole("button", { name: /Try it/ }));
	expect(tried).toHaveBeenCalledOnce();
	expect(tried.mock.calls[0]?.[0]).toContain("Office PC");
});

test("try it is disabled with a reason when no connected device is online", () => {
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = both.map((item) => ({ ...item, status: "offline" as const, currentDevice: false }));
	show(adapter(), vi.fn());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	expect(within(dialog).getByRole("button", { name: "Try it" })).toBeDisabled();
	expect(within(dialog).getByText(/No connected device is online/)).toBeVisible();
});

test("a persisted Voice Memos grant can restore OS access without being recreated", async () => {
	state.devices = [{ ...firstDevice, platform: "macos", name: "Mac" }];
	state.catalog = [
		{
			id: "apple-voice-memos",
			name: "Apple Voice Memos",
			description: "Voice Memos",
			kind: "device",
			platforms: ["macos"],
		},
	];
	state.instances = [{ ...base, connectorId: "apple-voice-memos", deviceName: "Mac", status: "offline" }];
	const native = {
		...adapter(),
		prepare: vi.fn().mockResolvedValue(undefined),
		supports: () => true,
		permissionStatus: () => "undetermined" as const,
	};
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Connected · Not ready · Apple Voice Memos" }));
	fireEvent.click(screen.getByRole("button", { name: "Check access" }));
	await waitFor(() => expect(native.prepare).toHaveBeenCalledWith("apple-voice-memos"));
	expect(native.authorize).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(state.remove).not.toHaveBeenCalled();
});

test("a device-bound deep link focuses only that device without granting access", async () => {
	const native = adapter();
	state.devices.push({ ...firstDevice, id: "second", name: "Another PC", current: false });
	show(native, undefined, "computer-control", firstDevice.id);
	const dialog = await screen.findByRole("region", { name: "Windows PC" });
	expect(dialog).toHaveFocus();
	expect(within(dialog).getByRole("combobox", { name: "Computer files" })).toBeVisible();
	expect(screen.queryByRole("region", { name: "Another PC" })).toBeNull();
	expect(native.authorize).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(state.remove).not.toHaveBeenCalled();
});

test("missing target never opens the panel on another computer", () => {
	show(adapter(), undefined, "computer-control", "different");
	expect(screen.queryByRole("dialog")).toBeNull();
});

test("trial describes just the enabled terminal and does not request execution", () => {
	const tried = vi.fn();
	state.instances = [
		{
			...base,
			connectorId: "computer-control",
			capabilities: { fileTools: false, terminal: true, desktop: false, browser: false },
		},
	];
	show(adapter(), tried);
	fireEvent.click(screen.getByRole("button", { name: "Try it" }));
	expect(tried).toHaveBeenCalledExactlyOnceWith(
		"Explain only what these enabled capabilities on “Windows PC” allow: Terminal. Do not perform any actions.",
	);
});

test("device management lists this device first and falls back when a device disappears", () => {
	state.devices = [secondDevice, firstDevice];
	state.mail = true;
	const rerender = show();
	const nav = within(screen.getByRole("navigation", { name: "Device" }));
	expect(nav.getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Windows PC", "Office PC"]);
	fireEvent.keyDown(nav.getByRole("button", { name: "All" }), { key: "End" });
	expect(nav.getByRole("button", { name: "Office PC", pressed: true })).toHaveFocus();
	expect(screen.getAllByRole("region")).toEqual([screen.getByRole("region", { name: "Office PC" })]);
	state.devices = [firstDevice];
	rerender(undefined);
	expect(nav.getByRole("button", { name: "All", pressed: true })).toBeVisible();
	expect(screen.getAllByRole("region")).toHaveLength(1);
	expect(state.create).not.toHaveBeenCalled();
});
test("same-name devices stay distinct by id when a shortcut targets the second device", () => {
	state.devices = [firstDevice, { ...secondDevice, remark: firstDevice.name }];
	show(undefined, undefined, "local-files", secondDevice.id);
	expect(screen.getByRole("button", { name: "Windows PC · 2", pressed: true })).toBeVisible();
	expect(screen.getByRole("region")).toHaveAttribute("id", "connector-device-dev_b");
	fireEvent.click(screen.getByRole("button", { name: "Windows PC · 1" }));
	expect(screen.getByRole("region")).toHaveAttribute("id", "connector-device-dev_a");
});

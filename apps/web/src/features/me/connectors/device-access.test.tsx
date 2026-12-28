// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, both, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

function bulk() {
	fireEvent.click(screen.getByRole("button", { name: "Connect in bulk" }));
	fireEvent.click(screen.getByRole("button", { name: "Select all" }));
	return within(screen.getByRole("dialog", { name: "Authorize in bulk" }));
}

function phones() {
	state.devices = [
		{ ...firstDevice, current: false, id: "mac", platform: "macos", name: "Mac" },
		{ ...firstDevice, current: false, id: "other", platform: "ios", name: "Old" },
		{ ...firstDevice, platform: "ios", name: "iPhone" },
	];
	state.catalog = [{ id: "apple-photos", name: "", description: "", platforms: ["macos", "ios"], kind: "device" }];
	return { ...adapter(), supports: () => true, prepare: vi.fn().mockResolvedValue("granted") };
}

test("bulk review grants nothing until confirmed and submits only checked controls in one revision", async () => {
	show(adapter());
	const dialog = bulk();
	const terminal = dialog.getByRole("checkbox", { name: "Terminal" });
	expect(terminal).toBeChecked();
	expect(dialog.getByText(/turned off/)).toHaveTextContent("Computer control");
	expect(dialog.getByText(/turned off/)).toHaveTextContent("write");
	fireEvent.click(dialog.getByRole("button", { name: "Clear all" }));
	expect(terminal).not.toBeChecked();
	fireEvent.click(dialog.getByRole("button", { name: "Select all" }));
	expect(terminal).toBeChecked();
	expect(terminal).toHaveAccessibleDescription(/.+/);
	const description = document.getElementById(terminal.getAttribute("aria-describedby") ?? "");
	if (!description) throw new Error("Missing terminal description");
	fireEvent.click(description);
	expect(terminal).not.toBeChecked();
	expect(state.create).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (3)" }));
	await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
	expect(state.create).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining({
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: false, desktop: true, browser: true },
		}),
	);
});

test("bulk review retains existing scopes and leaves unchecked capabilities off", async () => {
	state.instances = both;
	state.update.mockResolvedValue({ ...both[1], revision: 2 });
	show(adapter());
	const dialog = bulk();
	expect(dialog.getAllByRole("checkbox")).toHaveLength(3);
	fireEvent.click(dialog.getByRole("button", { name: "Clear all" }));
	fireEvent.click(dialog.getByRole("checkbox", { name: "Terminal" }));
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (1)" }));
	await waitFor(() =>
		expect(state.update).toHaveBeenCalledWith({
			id: "con_b",
			expectedRevision: 1,
			capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
		}),
	);
	expect(state.create).not.toHaveBeenCalled();
});

test("current phone precedes same-platform and other devices; custom grants stay outside bulk authorization", () => {
	const native = phones();
	state.instances = [{ ...base, connectorId: "custom:notes", name: "Message archive", status: "offline" }];
	show(native);
	expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["iPhone", "Old", "Mac"]);
	expect(screen.getByText("Message archive")).toBeVisible();
	expect(screen.getByText(/authorization request in chat on iPhone/)).toBeVisible();
	expect(bulk().getAllByRole("checkbox")).toHaveLength(1);
});

test("a denied permission goes to system settings instead of a new prompt", async () => {
	const native = phones();
	const openPermissionSettings = vi.fn().mockResolvedValue(undefined);
	state.instances = [{ ...base, connectorId: "apple-photos", status: "offline" }];
	show({ ...native, permissionStatus: () => "denied", openPermissionSettings });
	expect(screen.queryByRole("button", { name: "Connect in bulk" })).toBeNull();
	fireEvent.click(
		within(screen.getByRole("region", { name: "iPhone" })).getByRole("button", {
			name: "Connected · Not ready · Apple Photos",
		}),
	);
	fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
	expect(openPermissionSettings).toHaveBeenCalledWith("apple-photos");
	expect(native.prepare).not.toHaveBeenCalled();
});

test("bulk review skips a denied source and never enables contact writes under limited system access", async () => {
	const native = phones();
	state.catalog.push(
		{ id: "apple-contacts", name: "", description: "", platforms: ["ios"], kind: "device" },
		{ id: "apple-contacts-write", name: "", description: "", platforms: ["ios"], kind: "device" },
	);
	native.prepare.mockResolvedValue("limited");
	show({ ...native, permissionStatus: (id) => (id === "apple-photos" ? "denied" : "undetermined") });
	const dialog = bulk();
	expect(dialog.getAllByRole("checkbox")).toHaveLength(2);
	expect(native.prepare).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (2)" }));
	expect(await dialog.findByRole("alert")).toBeVisible();
	expect(native.prepare.mock.calls).toEqual([["apple-contacts"]]);
	expect(state.create.mock.calls.map(([body]) => body.connectorId)).toEqual(["apple-contacts"]);
});

test("closing all selected permissions before confirmation leaves OS and account untouched", () => {
	const native = phones();
	show(native);
	const dialog = bulk();
	expect(dialog.getByRole("checkbox")).toBeChecked();
	fireEvent.click(dialog.getByRole("button", { name: /^close$/i }));
	expect(native.prepare).not.toHaveBeenCalled();
	expect(native.authorize).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(state.update).not.toHaveBeenCalled();
});

test("when one grant fails, retry submits only the failure before the cache refreshes", async () => {
	const native = adapter();
	state.create.mockRejectedValueOnce(new Error("offline"));
	show(native);
	const dialog = bulk();
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (4)" }));
	expect(await dialog.findByRole("alert")).toHaveTextContent("Read files");
	expect(state.create).toHaveBeenCalledOnce();
	expect(dialog.getByRole("radio", { name: "View and modify" })).toBeChecked();
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (4)" }));
	await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(2));
	expect(state.create.mock.calls.map(([body]) => body.connectorId)).toEqual([
		"local-files",
		"local-files",
		"computer-control",
	]);
});

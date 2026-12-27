// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { deviceStatus } from "./connector-status.ts";
import { adapter, base, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

function panel(permission: "undetermined" | "unavailable", saved: boolean) {
	const device = { ...firstDevice, platform: "ios" as const, name: "iPhone" };
	state.devices = [device];
	state.catalog = [
		{ id: "apple-files", kind: "device", platforms: ["ios"], name: "Files folder", description: "Files" },
	];
	state.instances = saved ? [{ ...base, status: "offline", connectorId: "apple-files", deviceName: "iPhone" }] : [];
	const native = {
		...adapter(),
		supports: () => true,
		permissionStatus: () => permission,
		prepare: vi.fn().mockResolvedValue("granted"),
	};
	show(native, undefined, "apple-files", device.id);
	return { device, native, dialog: within(screen.getByRole("dialog")) };
}

test("discloses persistence and uploading before an explicit folder choice", async () => {
	const { native, dialog } = panel("undetermined", false);
	expect(dialog.getByText(/upload originals.*restart/i)).toBeVisible();
	expect(native.prepare).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("switch"));
	await waitFor(() => expect(native.prepare).toHaveBeenCalledWith("apple-files", { rememberDirectory: true }));
});

test.each([
	["undetermined", /disconnect.*choose.*again/i],
	["unavailable", /temporarily unavailable/i],
] as const)("saved folder %s does not appear usable and can be removed", async (permission, hint) => {
	const { device, native, dialog } = panel(permission, true);
	expect(
		deviceStatus({
			device,
			bound: [{ ...base, connectorId: "apple-files" }],
			permissionStatus: native.permissionStatus,
		}),
	).toMatchObject({ kind: "issue", ready: false });
	expect(dialog.getByText(hint)).toBeVisible();
	expect(dialog.queryByText(/Waiting for authorization/)).toBeNull();
	fireEvent.click(dialog.getByRole("switch"));
	await waitFor(() => expect(native.revoke).toHaveBeenCalledWith(base.id, "apple-files"));
	expect(native.prepare).not.toHaveBeenCalled();
});

test("bulk selection explains persistence before invoking the picker", async () => {
	state.devices = [{ ...firstDevice, name: "iPhone", platform: "ios" }];
	state.catalog = [
		{ id: "apple-files", kind: "device", platforms: ["ios"], name: "Files folder", description: "Files" },
	];
	const native = { ...adapter(), supports: () => true, prepare: vi.fn().mockResolvedValue("granted") };
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Connect in bulk" }));
	const dialog = within(screen.getByRole("dialog", { name: "Authorize in bulk" }));
	expect(dialog.getByText(/upload originals.*restart/i)).toBeVisible();
	fireEvent.click(dialog.getByRole("button", { name: "Select all" }));
	expect(native.prepare).not.toHaveBeenCalled();
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (1)" }));
	await waitFor(() => expect(native.prepare).toHaveBeenCalledWith("apple-files", { rememberDirectory: true }));
});

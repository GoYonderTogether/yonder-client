// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, both, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

const legacy = {
	...base,
	id: "old",
	connectorId: "computer-control" as const,
	capabilities: { ...base.capabilities, fileTools: true, terminal: true },
};

const files = () => screen.getByRole("switch", { name: /Computer files/ });

test("an offline legacy grant can only be removed, without affecting folders or terminal", async () => {
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = [legacy, { ...base, scope: "folder" }];
	const native = adapter();
	show(native);
	expect(files()).toBeChecked();
	expect(files()).toHaveAccessibleName(/Incomplete access/);
	expect(state.update).not.toHaveBeenCalled();
	fireEvent.click(files());
	await waitFor(() =>
		expect(state.update).toHaveBeenCalledExactlyOnceWith({
			id: "old",
			expectedRevision: 1,
			capabilities: { ...legacy.capabilities, fileTools: false },
		}),
	);
	expect(state.remove).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
	expect(native.authorize).not.toHaveBeenCalled();
});

test("old write-only access can be revoked but never silently gains read permission", async () => {
	state.instances = [legacy];
	state.update.mockResolvedValue({
		...legacy,
		revision: 2,
		capabilities: { ...legacy.capabilities, fileTools: false },
	});
	const native = adapter();
	show(native);
	expect(files()).toBeChecked();
	fireEvent.click(files());
	await waitFor(() => expect(native.authorize).toHaveBeenCalledOnce());
	expect(state.update).toHaveBeenCalledExactlyOnceWith({
		id: "old",
		expectedRevision: 1,
		capabilities: { ...legacy.capabilities, fileTools: false },
	});
	expect(state.create).not.toHaveBeenCalled();
});

test("failed write removal leaves read untouched", async () => {
	state.instances = both;
	state.remove.mockRejectedValueOnce(new Error("offline"));
	show(adapter());
	fireEvent.click(files());
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(state.remove).toHaveBeenCalledExactlyOnceWith("con_b");
});

test("failed native read authorization rolls back the grant and skips write", async () => {
	const native = adapter();
	vi.mocked(native.authorize).mockRejectedValueOnce(new Error("denied"));
	show(native);
	fireEvent.click(files());
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(state.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ connectorId: "local-files" }));
	expect(state.remove).toHaveBeenCalledExactlyOnceWith("con_a");
	expect(state.update).not.toHaveBeenCalled();
});

test("the bulk picker cannot silently repair an older write grant", () => {
	state.instances = [legacy];
	show(adapter());
	fireEvent.click(screen.getByRole("button", { name: "Connect in bulk" }));
	const picker = within(screen.getByRole("dialog"));
	expect(picker.queryByRole("radiogroup", { name: "Computer files" })).toBeNull();
	expect(picker.queryByRole("switch", { name: "Read files" })).toBeNull();
});

test("failed write rolls back only the read grant created by this switch", async () => {
	state.instances = [{ ...base, id: "folder", scope: "folder" }];
	state.create.mockResolvedValueOnce({ ...base, id: "new-read" }).mockRejectedValueOnce(new Error("denied"));
	const native = adapter();
	show(native);
	fireEvent.click(files());
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(state.remove).toHaveBeenCalledExactlyOnceWith("new-read");
	expect(native.revoke).toHaveBeenCalledExactlyOnceWith("new-read", "local-files");
	expect(files()).not.toBeChecked();
});

test("failed bulk write cannot remove a previously granted read", async () => {
	state.instances = [base];
	state.create.mockRejectedValueOnce(new Error("denied"));
	const native = adapter();
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Connect in bulk" }));
	const dialog = within(screen.getByRole("dialog"));
	fireEvent.click(dialog.getByRole("switch", { name: "Modify files" }));
	fireEvent.click(dialog.getByRole("button", { name: "Allow selected (1)" }));
	expect(await dialog.findByRole("alert")).toBeVisible();
	expect(state.remove).not.toHaveBeenCalled();
	expect(native.revoke).not.toHaveBeenCalled();
});

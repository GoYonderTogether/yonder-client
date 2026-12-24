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

function select(value: "off" | "read" | "write") {
	const labels = { off: "Off", read: "View only", write: "View and modify" } as const;
	const group = screen.getByRole("radiogroup", { name: "Computer files" });
	fireEvent.click(within(group).getByRole("radio", { name: labels[value] }));
}

test("an offline legacy grant can only be removed, without affecting folders or terminal", async () => {
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = [legacy, { ...base, scope: "folder" }];
	const native = adapter();
	show(native);
	const group = screen.getByRole("radiogroup", { name: "Computer files" });
	for (const radio of within(group).getAllByRole("radio")) expect(radio).not.toBeChecked();
	for (const name of ["View only", "View and modify"]) expect(within(group).getByRole("radio", { name })).toBeDisabled();
	expect(state.update).not.toHaveBeenCalled();
	select("off");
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

test.each(["read", "write"] as const)(
	"repairing legacy access to %s first removes write and uses fresh revisions",
	async (level) => {
		state.instances = [legacy];
		state.update.mockImplementation(async ({ capabilities, expectedRevision }) => ({
			...legacy,
			capabilities,
			revision: expectedRevision + 1,
		}));
		const native = adapter();
		show(native);
		const group = screen.getByRole("radiogroup", { name: "Computer files" });
		for (const radio of within(group).getAllByRole("radio")) expect(radio).not.toBeChecked();
		select(level);
		await waitFor(() => expect(native.authorize).toHaveBeenCalledTimes(level === "write" ? 3 : 2));
		expect(state.update.mock.calls[0]?.[0]).toEqual({
			id: "old",
			expectedRevision: 1,
			capabilities: { ...legacy.capabilities, fileTools: false },
		});
		expect(state.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ connectorId: "local-files" }));
		expect(state.update).toHaveBeenCalledBefore(state.create);
		if (level === "write") {
			expect(state.update.mock.calls[1]?.[0]).toEqual({
				id: "old",
				expectedRevision: 2,
				capabilities: legacy.capabilities,
			});
		} else expect(state.update).toHaveBeenCalledOnce();
	},
);

test("failed write removal leaves read untouched", async () => {
	state.instances = both;
	state.remove.mockRejectedValueOnce(new Error("offline"));
	show(adapter());
	select("off");
	expect(await screen.findByRole("alert")).toBeVisible();
	expect(state.remove).toHaveBeenCalledExactlyOnceWith("con_b");
});

test("failed native read authorization rolls back the grant and skips write", async () => {
	const native = adapter();
	vi.mocked(native.authorize).mockRejectedValueOnce(new Error("denied"));
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Authorize" }));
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
	expect(picker.queryByRole("checkbox", { name: "Read files" })).toBeNull();
});

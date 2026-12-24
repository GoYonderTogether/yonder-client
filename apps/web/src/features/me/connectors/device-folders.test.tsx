// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, firstDevice, show, state } from "./connectors-section.fixtures.tsx";

const folder = { ...base, id: "folder", name: "Reports", scope: "folder" } as const;

test.each([false, true])("named folder removal stays independent of whole-device reading (%s)", async (whole) => {
	const native = adapter();
	state.devices.push({ ...firstDevice, id: "other", name: "Other", current: false });
	state.instances = [
		folder,
		{ ...folder, id: "second", name: "Drawings" },
		{ ...folder, id: "remote", deviceId: "other", currentDevice: false },
		...(whole ? [base] : []),
	];
	show(native);
	const here = within(screen.getByRole("region", { name: "Windows PC" }));
	expect(here.getByText("Reports")).toBeVisible();
	expect(Boolean(here.queryByText(/Only the previously selected folder/))).toBe(!whole);
	fireEvent.click(here.getByRole("button", { name: "Revoke folder access: Reports" }));
	await waitFor(() => expect(state.remove).toHaveBeenCalledExactlyOnceWith("folder"));
	expect(native.revoke).toHaveBeenCalledExactlyOnceWith("folder", "local-files");
	expect(state.update).not.toHaveBeenCalled();
	expect(state.create).not.toHaveBeenCalled();
});

test("remote folder removal cannot revoke a local grant", async () => {
	const native = adapter();
	state.devices = [{ ...firstDevice, current: false, status: "offline" }];
	state.instances = [{ ...folder, currentDevice: false, status: "offline" }];
	show(native);
	fireEvent.click(screen.getByRole("button", { name: "Revoke folder access: Reports" }));
	await waitFor(() => expect(state.remove).toHaveBeenCalledExactlyOnceWith("folder"));
	expect(native.revoke).not.toHaveBeenCalled();
});

test("each waiting switch names its own state and turning off one preserves the other bits", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		const capabilities = { fileTools: true, terminal: true, desktop: false, browser: false };
		const control = {
			...base,
			connectorId: "computer-control" as const,
			id: "control",
			status: "offline" as const,
			capabilities,
		};
		state.instances = [base, folder, control];
		state.update.mockResolvedValue({ ...control, revision: 2, capabilities: { ...capabilities, terminal: false } });
		const native = adapter();
		show(native);
		expect(screen.getByRole("radio", { name: "View and modify" })).toBeChecked();
		expect(screen.getAllByText(/Waiting for authorization/).length).toBeGreaterThanOrEqual(2);
		expect(screen.getByRole("switch", { name: /Terminal.*Waiting for authorization/ })).toBeChecked();
		expect(screen.queryByRole("switch", { name: /Read files.*Waiting/ })).toBeNull();
		expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
		await act(async () => {
			vi.advanceTimersByTime(61_000);
		});
		fireEvent.click(screen.getByRole("switch", { name: /Terminal.*Still not authorized/ }));
		await waitFor(() =>
			expect(state.update).toHaveBeenCalledExactlyOnceWith({
				id: "control",
				expectedRevision: 1,
				capabilities: { ...capabilities, terminal: false },
			}),
		);
		expect(state.remove).not.toHaveBeenCalled();
		expect(native.revoke).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("generic, duplicate and path names use localized grant time without exposing paths", async () => {
	state.instances = ["Files", "Files", "/private/example", "Same", "Same"].map((name, i) => ({
		...folder,
		id: `row${i}`,
		name,
	}));
	show(adapter());
	expect(screen.queryByText(/example|^Files$|^Same$/)).toBeNull();
	const buttons = screen.getAllByRole("button", { name: /Revoke folder access: Selected folder/ });
	expect(buttons).toHaveLength(5);
	expect(new Set(buttons.map((button) => button.getAttribute("aria-label"))).size).toBe(5);
	fireEvent.click(buttons[1] as HTMLElement);
	await waitFor(() => expect(state.remove).toHaveBeenCalledExactlyOnceWith("row1"));
});

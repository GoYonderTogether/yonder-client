// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, show, state } from "./connectors-section.fixtures.tsx";

test("the browser row is self-contained with no external engine picker or bsk install prompt", () => {
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const row = within(dialog).getByRole("switch", { name: /Browser control/ });
	expect(row).toBeVisible();
	expect(row).toBeEnabled();
	expect(within(dialog).getByText("Open and read pages in a browser you connect.")).toBeVisible();
	expect(within(dialog).queryByRole("button", { name: "Install browser control" })).toBeNull();
	expect(state.create).not.toHaveBeenCalled();
});

test("the browser row grants the browser capability through its own switch", async () => {
	show(adapter());
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const row = within(dialog).getByRole("switch", { name: /Browser control/ });
	expect(row).toBeVisible();
	expect(row).toBeEnabled();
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
	state.instances = [
		base,
		{
			...base,
			id: "con_b",
			connectorId: "computer-control",
			capabilities: { fileTools: true, terminal: true, browser: true, desktop: false },
		},
	];
	state.update.mockResolvedValue({
		...base,
		id: "con_b",
		connectorId: "computer-control",
		revision: 2,
		capabilities: { fileTools: true, terminal: true, browser: false, desktop: false },
	});
	show(adapter());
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

const lookup = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("../../../lib/task-browser-engines.ts", async (original) => ({
	...(await original<object>()),
	readTaskBrowserEngines: lookup,
}));
test.each([true, false])(
	"turning terminal %s preserves both browser switches across the new receipt",
	async (terminal) => {
		const profiles = [
			{ engine: "chrome", id: "c", label: "Work" },
			{ engine: "edge", id: "e", label: "Personal" },
		];
		const active = { cliStatus: "ready", daemonRunning: true, daemonCompatible: true, profiles, selections: profiles };
		lookup.mockResolvedValue(active);
		const grant = {
			...base,
			connectorId: "computer-control" as const,
			capabilities: { ...base.capabilities, terminal: !terminal, browser: true },
		};
		state.instances = [grant];
		const saved = { ...grant, revision: 2, capabilities: { ...grant.capabilities, terminal } };
		state.update.mockResolvedValue(saved);
		const local = adapter();
		const rerender = show(local);
		const switches = () => ["Chrome", "Edge"].map((name) => screen.getByRole("switch", { name }));
		await waitFor(() => {
			for (const item of switches()) expect(item).toBeChecked();
		});
		fireEvent.click(screen.getByRole("switch", { name: /Terminal/ }));
		await waitFor(() => expect(local.authorize).toHaveBeenCalledExactlyOnceWith(saved));
		expect(state.update).toHaveBeenCalledExactlyOnceWith({
			id: grant.id,
			expectedRevision: 1,
			capabilities: saved.capabilities,
		});
		expect(local.revoke).not.toHaveBeenCalled();
		expect(state.remove).not.toHaveBeenCalled();
		lookup.mockRejectedValue(new Error("permission_denied"));
		state.instances = [{ ...saved, status: "offline" }];
		rerender(local);
		await screen.findByText(/selected Chrome profile is disconnected/i);
		for (const item of switches()) expect(item).toBeChecked();
		lookup.mockResolvedValue(active);
		state.instances = [saved];
		rerender(local);
		await screen.findByText("Work");
		for (const item of switches()) expect(item).toBeChecked();
	},
);

test("a different browser grant cannot inherit a previous selection when lookup fails", async () => {
	const grant = {
		...base,
		connectorId: "computer-control" as const,
		capabilities: { ...base.capabilities, browser: true },
	};
	const profiles = [{ engine: "chrome", id: "old", label: "Original" }];
	lookup.mockResolvedValue({
		cliStatus: "ready",
		daemonRunning: true,
		daemonCompatible: true,
		profiles,
		selections: profiles,
	});
	state.instances = [grant];
	const local = adapter();
	const rerender = show(local);
	await screen.findByText("Original");
	lookup.mockRejectedValue(new Error("permission_denied"));
	state.instances = [{ ...grant, id: "new" }];
	rerender(local);
	expect(screen.queryByText("Original")).toBeNull();
	expect(screen.queryByRole("switch", { name: "Chrome" })).toBeNull();
	await screen.findByText("Couldn’t check the browser service.");
	expect(screen.queryByRole("switch", { name: "Chrome" })).toBeNull();
});
test("turning browser control back on probes both engines again without opening the store", async () => {
	const grant = {
		...base,
		connectorId: "computer-control" as const,
		capabilities: { ...base.capabilities, browser: true },
	};
	const profiles = [
		{ engine: "chrome", id: "c", label: "Work" },
		{ engine: "edge", id: "e", label: "Personal" },
	];
	lookup.mockResolvedValue({
		cliStatus: "ready",
		daemonRunning: true,
		daemonCompatible: true,
		profiles,
		selections: profiles,
	});
	state.instances = [grant];
	const local = adapter();
	const rerender = show(local);
	await screen.findByText("Work");
	fireEvent.click(screen.getByRole("switch", { name: /Browser control/ }));
	await waitFor(() => expect(local.revoke).toHaveBeenCalledOnce());
	state.instances = [];
	rerender(local);
	await waitFor(() => expect(screen.queryByRole("switch", { name: "Chrome" })).toBeNull());
	lookup.mockClear();
	lookup.mockResolvedValue({
		cliStatus: "ready",
		daemonRunning: true,
		daemonCompatible: true,
		profiles,
		selections: [],
	});
	state.create.mockResolvedValue({ ...grant, id: "replacement" });
	fireEvent.click(screen.getByRole("switch", { name: /Browser control/ }));
	await waitFor(() => expect(local.authorize).toHaveBeenCalledOnce());
	state.instances = [{ ...grant, id: "replacement" }];
	rerender(local);
	await screen.findByText("Personal");
	expect(lookup).toHaveBeenCalled();
	expect(screen.getByRole("switch", { name: "Chrome" })).not.toBeChecked();
	expect(screen.getByRole("switch", { name: "Edge" })).not.toBeChecked();
	expect(screen.queryByRole("dialog")).toBeNull();
});

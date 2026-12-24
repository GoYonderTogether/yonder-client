// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { adapter, base, show, state } from "./connectors-section.fixtures.tsx";

test("the browser row is self-contained with no external engine picker or bsk install prompt", () => {
	const native = adapter();
	const status = vi.fn();
	const install = vi.fn();
	native.browserStatus = status;
	native.installBrowser = install;
	show(native);
	const dialog = screen.getByRole("region", { name: "Windows PC" });
	const row = within(dialog).getByRole("switch", { name: /Browser control/ });
	expect(row).toBeVisible();
	expect(row).toBeEnabled();
	expect(within(dialog).getByText("Open pages, click and type in your browser.")).toBeVisible();
	expect(within(dialog).queryByRole("button", { name: "Install browser control" })).toBeNull();
	expect(status).not.toHaveBeenCalled();
	expect(install).not.toHaveBeenCalled();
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

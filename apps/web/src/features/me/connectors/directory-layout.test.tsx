// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { showDirectory, state } from "./connectors-section.fixtures.tsx";

test("one keyboard-accessible category selector clears a global search and shows one custom action", () => {
	const draft = vi.fn();
	showDirectory(undefined, draft);
	const tabs = within(screen.getByRole("radiogroup"));
	expect(tabs.getByRole("radio", { name: "Recommended" })).toBeChecked();
	const search = screen.getByPlaceholderText("Search connectors");
	fireEvent.change(search, { target: { value: "files" } });
	expect(tabs.queryByRole("radio", { checked: true })).toBeNull();
	fireEvent.keyDown(tabs.getByRole("radio", { name: "Recommended" }), { key: "End" });
	expect(search).toHaveValue("");
	expect(tabs.getByRole("radio", { name: "Custom" })).toBeChecked();
	const empty = screen.getByRole("heading", { name: "No custom connectors yet" }).closest("[data-empty-state]");
	expect(empty).toBeVisible();
	expect(screen.getAllByRole("button")).toHaveLength(1);
	expect(empty).toContainElement(screen.getByRole("button"));
});
test("system filtering defaults to this computer and only renders one platform at a time", () => {
	state.catalog = [
		{ id: "local-files", kind: "device", name: "Files", description: "", platforms: ["windows"] },
		{ id: "apple-photos", kind: "device", name: "Photos", description: "", platforms: ["ios"] },
	];
	showDirectory();
	fireEvent.click(screen.getByRole("radio", { name: "System" }));
	expect(screen.getByRole("button", { name: "Windows", pressed: true })).toBeVisible();
	expect(screen.queryByRole("button", { name: /Photos/ })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /Apple devices/ }));
	expect(screen.getByRole("button", { name: /Photos/ })).toBeVisible();
	expect(screen.queryByRole("button", { name: /Computer files/ })).toBeNull();
});
test("without eligible suggestions, users can still browse systems and manage devices", () => {
	state.devices = [];
	showDirectory();
	const empty = screen.getByRole("heading", { name: "No new suggestions right now" }).closest("[data-empty-state]");
	expect(empty).toContainElement(screen.getByRole("button", { name: "Device app permissions" }));
	fireEvent.click(screen.getByRole("button", { name: "Browse system capabilities" }));
	expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
	expect(screen.queryByText("No new suggestions right now")).toBeNull();
});

test("category pills wrap keyboard focus and scroll only the selected edge into view", () => {
	state.mail = true;
	showDirectory();
	const bar = screen.getByRole("radiogroup");
	const second = within(bar).getAllByRole("radio")[1];
	if (!second) throw new Error("Expected multiple categories");
	const first = screen.getByRole("radio", { name: "Recommended" });
	const last = screen.getByRole("radio", { name: "Custom" });
	Object.defineProperty(bar, "clientWidth", { value: 220 });
	Object.defineProperties(last.parentElement, { offsetLeft: { value: 350 }, offsetWidth: { value: 100 } });
	fireEvent.keyDown(first, { key: "ArrowLeft" });
	expect(last).toHaveFocus();
	expect(last).toBeChecked();
	expect(bar.scrollLeft).toBeGreaterThan(0);
	fireEvent.keyDown(last, { key: "ArrowRight" });
	expect(first).toHaveFocus();
	expect(first).toBeChecked();
	fireEvent.keyDown(first, { key: "ArrowRight" });
	expect(second).toHaveFocus();
	fireEvent.keyDown(second, { key: "Home" });
	expect(first).toHaveFocus();
	expect(first).toBeChecked();
});

test("an asynchronously added category keeps the existing selection in view", () => {
	const refresh = showDirectory();
	const bar = screen.getByRole("radiogroup");
	const last = screen.getByRole("radio", { name: "Custom" });
	fireEvent.click(last);
	Object.defineProperty(bar, "clientWidth", { value: 210 });
	Object.defineProperties(last.parentElement, { offsetLeft: { value: 230 }, offsetWidth: { value: 88 } });
	state.mail = true;
	refresh(undefined);
	expect(screen.getByRole("radio", { name: "Mail" })).toBeVisible();
	expect(last).toBeChecked();
	expect(bar.scrollLeft).toBeGreaterThan(0);
});

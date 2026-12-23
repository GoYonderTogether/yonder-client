// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactElement } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { MemoryError } from "./memory-status.tsx";
import { VisibilityControl } from "./memory-visibility.tsx";

afterEach(() => {
	cleanup();
});

function renderWithI18n(ui: ReactElement) {
	return render(<I18nextProvider i18n={createI18n("en")}>{ui}</I18nextProvider>);
}

test("canceling public visibility confirmation does not call onChange", () => {
	const onChange = vi.fn();
	renderWithI18n(<VisibilityControl visibility="private" disabled={false} busy={false} onChange={onChange} />);

	fireEvent.click(screen.getByRole("button", { name: "Visibility: Private" }));
	expect(screen.getByRole("menuitemradio", { name: "Public" })).toBeInTheDocument();
	expect(screen.getByRole("menuitemradio", { name: "Secret" })).toBeInTheDocument();
	expect(screen.getByRole("menuitemradio", { name: "Private" })).toBeInTheDocument();

	fireEvent.click(screen.getByRole("menuitemradio", { name: "Public" }));

	const dialog = screen.getByRole("dialog", { name: "Make public" });
	expect(dialog).toHaveTextContent(/other people/i);

	fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	expect(onChange).not.toHaveBeenCalled();
});

test("confirming public visibility calls onChange once", () => {
	const onChange = vi.fn();
	renderWithI18n(<VisibilityControl visibility="private" disabled={false} busy={false} onChange={onChange} />);

	fireEvent.click(screen.getByRole("button", { name: "Visibility: Private" }));
	fireEvent.click(screen.getByRole("menuitemradio", { name: "Public" }));

	const dialog = screen.getByRole("dialog", { name: "Make public" });
	fireEvent.click(within(dialog).getByRole("button", { name: "Make public" }));

	expect(onChange).toHaveBeenCalledTimes(1);
	expect(onChange).toHaveBeenCalledWith("public");
	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("switching back to private executes directly without confirmation", () => {
	const onChange = vi.fn();
	renderWithI18n(<VisibilityControl visibility="public" disabled={false} busy={false} onChange={onChange} />);

	fireEvent.click(screen.getByRole("button", { name: /^Visibility:/ }));
	fireEvent.click(screen.getByRole("menuitemradio", { name: "Private" }));

	expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	expect(onChange).toHaveBeenCalledTimes(1);
	expect(onChange).toHaveBeenCalledWith("private");
});

test("pressing Escape closes the visibility menu and restores focus", () => {
	const onChange = vi.fn();
	renderWithI18n(<VisibilityControl visibility="private" disabled={false} busy={false} onChange={onChange} />);

	const trigger = screen.getByRole("button", { name: "Visibility: Private" });
	trigger.focus();
	fireEvent.click(trigger);

	const menu = screen.getByRole("menu");
	fireEvent.keyDown(menu, { key: "Escape" });

	expect(screen.queryByRole("menu")).not.toBeInTheDocument();
	expect(trigger).toHaveFocus();
});

test("MemoryError renders generic alert text without leaking error details", () => {
	renderWithI18n(<MemoryError error={new Error("HTTP_500 /synthetic/test")} />);

	const alert = screen.getByRole("alert");
	expect(alert).toHaveTextContent("Could not complete. Try again.");
	expect(alert).not.toHaveTextContent(/HTTP_500|\/synthetic\/test/);
});

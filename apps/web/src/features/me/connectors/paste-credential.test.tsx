// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { PasteCredential } from "./paste-credential.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

function show(userAgent: string) {
	const readText = vi.fn().mockRejectedValue(new Error("denied"));
	const submit = vi.fn();
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	vi.stubGlobal("navigator", { ...navigator, userAgent, clipboard: { readText } });
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<form onSubmit={submit}>
				<input id="token" type="password" defaultValue="old" aria-label="MCP Token" />
				<PasteCredential inputId="token" />
			</form>
		</I18nextProvider>,
	);
	const field = screen.getByLabelText<HTMLInputElement>("MCP Token");
	const button = screen.getByRole("button", { name: "Paste from clipboard" });
	return { readText, submit, field, button };
}

test.each(["iPhone", "Macintosh", "iPad"])(
	"%s uses the system edit action on the selected field, without a WebKit clipboard read or submission",
	async (userAgent) => {
		const { readText, submit, field, button } = show(userAgent);
		expect(invoke).not.toHaveBeenCalled();
		const selected = vi.fn();
		invoke.mockImplementationOnce(async () => {
			selected(
				document.activeElement === field,
				field.dataset.credentialPaste,
				field.selectionStart,
				field.selectionEnd,
			);
			fireEvent.input(field, { target: { value: "mock-mcd-token" }, inputType: "insertFromPaste" });
		});
		fireEvent.click(button);
		await waitFor(() => expect(button).toBeEnabled());
		expect(invoke).toHaveBeenCalledExactlyOnceWith("paste_connector_credential");
		expect(selected).toHaveBeenCalledWith(true, "", 0, 3);
		expect(field).toHaveValue("mock-mcd-token");
		expect(field.type).toBe("password");
		expect(field).not.toHaveAttribute("data-credential-paste");
		expect(readText).not.toHaveBeenCalled();
		expect(submit).not.toHaveBeenCalled();
	},
);

test("a native failure retains the current credential and lets the user paste manually", async () => {
	const { readText, submit, field, button } = show("iPhone");
	invoke.mockRejectedValueOnce(new Error("unavailable"));
	fireEvent.click(button);
	await waitFor(() => expect(button).toBeEnabled());
	expect(field).toHaveFocus();
	expect(field).not.toHaveAttribute("data-credential-paste");
	expect(field).toHaveValue("old");
	expect(readText).not.toHaveBeenCalled();
	expect(submit).not.toHaveBeenCalled();
});

test("leaving the editor disarms a pending paste and never takes focus back", async () => {
	const { field, button } = show("Macintosh");
	fireEvent.click(button);
	field.blur();
	await waitFor(() => expect(button).toBeEnabled());
	expect(field).not.toHaveFocus();
	expect(field).not.toHaveAttribute("data-credential-paste");
	expect(invoke).not.toHaveBeenCalled();
});

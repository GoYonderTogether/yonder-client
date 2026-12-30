// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { ShellProvider } from "@yonder/ui-shell";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { SettingsFrame } from "./settings-frame.tsx";

test.each(["wide", "medium", "compact", "mobile"] as const)("%s keeps the surface and shell controls", (mode) => {
	const i18n = createI18n("en");
	const page = (nested: boolean) => (
		<I18nextProvider i18n={i18n}>
			<ShellProvider value={{ mode, meOpen: true, left: <button type="button">Back</button> }}>
				<SettingsFrame section={nested ? null : "account"} title={nested ? <h1>Password</h1> : "Account"}>
					Content
				</SettingsFrame>
			</ShellProvider>
		</I18nextProvider>
	);
	const view = render(page(false));
	const checkSurface = (section: string) => {
		const detail = screen.getByText("Content").closest("[data-settings-detail]");
		expect(detail).toHaveAttribute("data-settings-detail", section);
		expect(detail).not.toHaveClass("motion-safe:animate-fade-in");
		if (mode === "wide") {
			expect(detail).toHaveAttribute("data-settings-wide", "true");
			expect(detail).not.toHaveAttribute("data-surface");
		} else {
			expect(detail).not.toHaveAttribute("data-settings-wide");
			expect(detail).toHaveAttribute("data-surface", "chrome");
		}
	};
	checkSurface("account");
	expect(screen.getByRole("heading")).toHaveTextContent("Account");
	expect(Boolean(screen.queryByText(i18n.t("settingsDetail.account")))).toBe(mode === "wide");
	view.rerender(page(true));
	checkSurface("subpage");
	expect(screen.getByRole("heading")).toHaveTextContent("Password");
	expect(
		screen.getByRole("heading").closest(mode === "wide" ? "[data-frame-scroll]" : "[data-frame-header]"),
	).toBeTruthy();
	expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
	expect(screen.queryByText(i18n.t("settingsDetail.account"))).toBeNull();
});

test("the wide invitation card keeps its accessible heading without duplicate display copy", () => {
	const i18n = createI18n("en");
	render(
		<I18nextProvider i18n={i18n}>
			<ShellProvider value={{ mode: "wide", meOpen: true, left: null }}>
				<SettingsFrame section="invite" title="Invite friends">
					Card
				</SettingsFrame>
			</ShellProvider>
		</I18nextProvider>,
	);
	expect(screen.getByRole("heading", { name: "Invite friends" }).closest(".sr-only")).toBeTruthy();
	expect(screen.queryByText(i18n.t("settingsDetail.invite"))).toBeNull();
});

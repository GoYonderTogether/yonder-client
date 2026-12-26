// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { GeneralSection } from "./empty-sections.tsx";

const { setChoice, setLocale } = vi.hoisted(() => ({ setChoice: vi.fn(), setLocale: vi.fn() }));
vi.mock("@yonder/ui-data", () => ({
	useTheme: () => ({ choice: "system", setChoice }),
	useLocalePreference: () => ({ locale: "en", setLocale }),
}));

test("general preferences keep independent selection, keyboard and click controls", async () => {
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<GeneralSection>
				<button type="button">Extra setting</button>
			</GeneralSection>
		</I18nextProvider>,
	);
	const appearance = within(screen.getByRole("radiogroup", { name: "Appearance" }));
	const language = screen.getByRole("combobox", { name: "Language" });
	const system = appearance.getByRole("radio", { name: "Follow system" });
	expect(system).toBeChecked();
	expect(document.querySelectorAll(".theme-check")).toHaveLength(1);
	expect(system.closest("label")?.querySelector(".theme-check")).toHaveAttribute("aria-hidden", "true");
	expect(language).toHaveDisplayValue("English");
	expect(screen.getByRole("button", { name: "Extra setting" })).toBeVisible();
	system.focus();
	await userEvent.keyboard("{End}");
	expect(setChoice).toHaveBeenCalledWith("dark");
	await userEvent.click(appearance.getByRole("radio", { name: "Light" }));
	expect(setChoice).toHaveBeenLastCalledWith("light");
	await userEvent.selectOptions(language, "zh-CN");
	expect(setLocale).toHaveBeenCalledWith("zh-CN");
});

import { expect, type Page } from "@playwright/test";

/** A direct settings URL may already have expanded the destination group. */
export async function expandSettingsGroup(page: Page, name: string) {
	const toggle = page.getByRole("dialog", { name: /^(我|Me)$/ }).getByRole("button", { name, exact: true });
	await expect(toggle).toBeVisible();
	if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

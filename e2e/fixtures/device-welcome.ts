import { expect, type Page } from "@playwright/test";

/** Enter the home screen of a fresh Apple shell without granting any permissions. */
export async function skipDeviceWelcome(page: Page) {
	const heading = page.getByRole("heading", {
		name: /^(让小未在这台 Mac 上也能帮你|让小未也能在 iPhone 上帮你|Let 小未 help you on this (Mac|iPhone) too)$/,
	});
	const home = page.getByRole("navigation").or(page.getByRole("main")).first();
	await expect(heading.or(home)).toBeVisible();
	if (await heading.isVisible()) {
		await page.getByRole("button", { name: /^(继续|Continue)$/ }).click();
		await expect(heading).toBeHidden();
	}
}

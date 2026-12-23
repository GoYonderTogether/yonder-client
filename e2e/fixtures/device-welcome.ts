import { expect, type Page } from "@playwright/test";

/** Enter the home screen of a fresh Apple shell without granting any permissions. */
export async function skipDeviceWelcome(page: Page) {
	const heading = page.getByRole("heading", { name: /^(为本机连接应用|Connect apps on this device)$/ });
	await expect(heading).toBeVisible();
	await page.getByRole("button", { name: /^(跳过|Skip)$/ }).click();
	await expect(heading).toBeHidden();
}

import { devices, expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

for (const name of ["iPhone 13", "Pixel 7", "iPad Pro 11"] as const) {
	test.describe(name, () => {
		const { defaultBrowserType: _browser, ...mobile } = devices[name];
		test.use(mobile);

		test("uses default sizing, ignoring old and desktop preferences and hardware shortcuts", async ({ page }, info) => {
			await isolateChat(page);
			await page.emulateMedia({ reducedMotion: "reduce" });
			await page.addInitScript(() => {
				localStorage.setItem("yonder.ui-size", "xlarge");
				localStorage.setItem("yonder.web-ui-size-percent", "120");
			});
			await page.goto("/ai");
			const root = page.locator("html");
			const wasHandled = await page.evaluate(
				() => !window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", metaKey: true, cancelable: true })),
			);
			expect(wasHandled).toBe(false);
			await expect(page.locator("[data-web-ui-size-notice]")).toHaveCount(0);
			expect(await root.evaluate((node) => node.style.getPropertyValue("--web-ui-size-ratio"))).toBe("");
			expect(
				await page.locator("body").evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize)),
			).toBeCloseTo(16.5, 2);
			await page.goto("/me/general");
			await expect(page.getByRole("radio", { name: "浅色", exact: true })).toBeVisible();
			await expect(page.getByText("界面大小", { exact: true })).toHaveCount(0);
			if (name === "iPhone 13") {
				await page.screenshot({ path: info.outputPath("mobile-general.png"), animations: "disabled", scale: "css" });
			}
		});
	});
}

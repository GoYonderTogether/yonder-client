import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

for (const width of [390, 1280]) {
	test(`message target and cross-device confirmation ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 820 });
		await page.route("**/*", (r) => (new URL(r.request().url()).hostname === "127.0.0.1" ? r.fallback() : r.abort()));
		const socket = await isolateChat(page, {
			items: [
				message("demo-anchor", "今天先把更新入口做通。", true),
				message(
					"demo-link",
					"你当时说的是这句。[回到原话](https://yonderbot.net/open/chat/chat-route-check/demo-anchor)",
				),
			],
		});
		await page.goto("/ai");
		const link = page.getByText("回到原话", { exact: true });
		await expect(link).toBeVisible();
		await expect.poll(socket.connected).toBe(true);
		await socket.suggestPage("devices");
		await expect(page.getByRole("button", { name: "打开设备" })).toBeVisible();
		await expect(page).toHaveURL(/\/ai$/);
		await page.getByRole("button", { name: "打开设备" }).click();
		await expect(page).toHaveURL(/\/me\/devices$/);
		await page.goBack();
		await link.click();

		await expect(page.locator('[data-message-highlighted][data-message-id="demo-anchor"]')).toBeVisible();
	});
}

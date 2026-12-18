import { devices, expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
for (const name of ["mobile", "desktop"]) {
	test.describe(name, () => {
		test.use(
			name === "mobile"
				? { ...phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }
				: { viewport: { width: 1180, height: 840 } },
		);
		test("references", async ({ page }) => {
			await page.route("**/*", (r) => (new URL(r.request().url()).hostname === "127.0.0.1" ? r.fallback() : r.abort()));
			await isolateChat(page, {
				items: [
					message("ref-01", "以后录音前，提醒我先看设备是否在线。", true),
					message(
						"ref-02",
						"你之前特意提过这件事。[回到原话](https://yonderbot.net/open/chat/chat-route-check/ref-01)",
					),
					message("ref-03", "现在可以直接查看设备的连接状态。[查看设备](https://yonderbot.net/open/devices)"),
					message(
						"ref-04",
						"也可以去[时间线](https://yonderbot.net/open/timeline)、[记忆](https://yonderbot.net/open/memory)、[任务](https://yonderbot.net/open/tasks)或[设置](https://yonderbot.net/open/settings)里继续看。",
					),
					message("ref-05", "网页上的说明也在这里：[查看完整的版本更新与操作说明文档](https://example.org/help)"),
				],
			});
			await page.goto("/ai");
			await expect(page.getByRole("button", { name: "查看设备", exact: true })).toBeVisible();
			await expect(page.locator(".interaction-card")).toHaveCount(0);
			await expect(page.locator("button.message-web-reference.message-product-pill")).toHaveCount(6);
			await expect(page.locator("a.message-web-reference")).toHaveText("查看完整的版本更新与操作说明…");

			const composer = page.getByRole("textbox", { name: "和 界面验收 BOT 说…" });
			await composer.fill("回到设备前先留好这段草稿");
			await composer.focus();

			await page.getByRole("button", { name: "回到原话", exact: true }).click();
			await expect(page.locator('[data-message-highlighted][data-message-id="ref-01"]')).toBeVisible();

			const scroller = page.locator("main .overflow-y-auto").first();
			const scrollBeforeLeave = await scroller.evaluate((el) => el.scrollTop);

			await page.getByRole("button", { name: "查看设备", exact: true }).click();
			await expect(page).toHaveURL(/\/me\/devices$/);

			if (name === "mobile") {
				await page.getByRole("button", { name: "返回", exact: true }).last().click();
				await expect(page).toHaveURL(/\/me$/);
				await page.getByRole("button", { name: "关闭", exact: true }).click();
			} else {
				await page.getByRole("button", { name: "关闭", exact: true }).click();
			}

			await expect(page).toHaveURL(/\/ai$/);
			await expect(composer).toHaveValue("回到设备前先留好这段草稿");
			await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(scrollBeforeLeave);
		});
	});
}

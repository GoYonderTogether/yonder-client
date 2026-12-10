import { devices, expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];

for (const reducedMotion of ["reduce", "no-preference"] as const) {
	test.describe(reducedMotion, () => {
		test.use({ ...phone, reducedMotion });

		test("reselecting the active Bot tab respects the system motion preference", async ({ page }, info) => {
			await isolateChat(page, {
				items: Array.from({ length: 35 }, (_, i) =>
					message(`message-${i}`, i === 34 ? "第 35 条 · 最新消息" : `第 ${i + 1} 条 · 聊天交互验收`, i % 2 === 0),
				),
			});
			await page.goto("/messages/main");
			await expect(page.getByRole("log")).toBeVisible();
			// The first cell is the AI tab; it is labelled by `nav.ai`, not by the Bot's own name.
			const tab = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "AI", exact: true });
			await expect(tab).toHaveAttribute("aria-current", "page");
			await expect(tab.locator(".bot-tab-avatar")).toBeVisible();
			const scroller = page.locator("main [data-frame-scroll], main .overflow-y-auto").first();
			const max = await scroller.evaluate((node) => {
				node.scrollTop = 0;
				return node.scrollHeight - node.clientHeight;
			});
			expect(max).toBeGreaterThan(1000);
			await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBe(0);
			// Reselecting the AI tab scrolls the chat back to its latest message. The bar commits a
			// pointer gesture on its track (its cell buttons get no pointer click), so the selection
			// is driven through the bar's own item callback here.
			await page.evaluate(() => {
				(document.querySelectorAll("[data-liquid-track] li button")[0] as HTMLButtonElement).click();
			});
			await expect
				.poll(() => scroller.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop)))
				.toBeLessThanOrEqual(1);
			if (reducedMotion === "reduce" && process.env.APPLE_AUDIT_CAPTURE === "1") {
				await page.screenshot({ path: info.outputPath("frame.png"), scale: "css" });
			}
		});
	});
}

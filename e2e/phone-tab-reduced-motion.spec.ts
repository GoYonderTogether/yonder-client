import { devices, expect, test } from "@playwright/test";
import { bot, isolateChat, message } from "./chat-fixture.ts";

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
			const tab = page
				.getByRole("navigation", { name: "主导航" })
				.getByRole("button", { name: bot.displayName, exact: true });
			await expect(tab).toHaveAttribute("aria-current", "page");
			const scroller = page.locator("main [data-frame-scroll], main .overflow-y-auto").first();
			const max = await scroller.evaluate((node) => {
				node.scrollTop = 0;
				return node.scrollHeight - node.clientHeight;
			});
			expect(max).toBeGreaterThan(1000);
			await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBe(0);
			// Capture scrollTo at the instant of the click, before a smooth animation can settle.
			await scroller.evaluate((node) => {
				const scrollTo = node.scrollTo.bind(node);
				node.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
					if (typeof options === "number") return scrollTo(options, y ?? 0);
					scrollTo(options);
					node.dataset.auditScroll = JSON.stringify({
						behavior: options?.behavior,
						gap: node.scrollHeight - node.clientHeight - node.scrollTop,
					});
				};
			});
			await tab.click();
			const started = await scroller.getAttribute("data-audit-scroll");
			if (reducedMotion === "reduce" && process.env.APPLE_AUDIT_CAPTURE === "1") {
				await page.screenshot({ path: info.outputPath("frame.png"), scale: "css" });
				console.log(
					`APPLE_AUDIT_FRAME ${started} visibleGap=${await scroller.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop)}`,
				);
			}
			const result = JSON.parse(started ?? "{}");
			expect(result.behavior).toBe(reducedMotion === "reduce" ? "instant" : "smooth");
			if (reducedMotion === "reduce") expect(Math.abs(result.gap)).toBeLessThanOrEqual(1);
			else expect(result.gap).toBeGreaterThan(1000);
			await expect
				.poll(() => scroller.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop)))
				.toBeLessThanOrEqual(1);
		});
	});
}

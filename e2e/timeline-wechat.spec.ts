import { expect, type Locator, test } from "@playwright/test";
import { day, entry } from "../apps/web/src/pages/memory/memory-timeline-fixture.ts";
import { isolateChat } from "./chat-fixture.ts";

test.use({ serviceWorkers: "block", timezoneId: "Asia/Shanghai" });

async function expectFullLabel(tag: Locator) {
	await expect(tag).toBeVisible();
	expect(await tag.locator("span").evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
}

for (const width of [320, 390]) {
	test(`WeChat citation fits at ${width}px and opens the selected local message`, async ({ page }) => {
		await page.setViewportSize({ width, height: 780 });
		await isolateChat(page);
		const sources = (["incoming", "outgoing", "unknown"] as const).map((direction, index) => ({
			kind: "source" as const,
			origin: "wechat" as const,
			title: "微信",
			count: 1,
			target: null,
			reference: { threadId: `wx_${"a".repeat(24)}`, messageId: `mev_${String(index).padStart(26, "0")}` },
			messageDirection: direction,
			messageAt: `2026-11-16T04:3${index}:28+00:00`,
			messageExcerpt: `第 ${index + 1} 条原话`,
		}));
		const item = entry("invite", "note", "约好见面", { sources, weight: 2 });
		await page.route("**/v1/memory/days?*", (route) =>
			route.fulfill({ json: { items: [day("2026-11-16", [{ type: "entry", entry: item }])], nextCursor: null } }),
		);
		await page.goto("/memory/timeline");
		await expectFullLabel(page.getByRole("button", { name: "微信 · 对方 · 11/16 12:30" }));
		await page.getByRole("button", { name: "约好见面" }).click();
		const tags = page.locator('.memory-sources button[data-source-tag="wechat"]');
		await expect(tags).toHaveCount(3);
		for (const tag of await tags.all()) await expectFullLabel(tag);
		await tags.nth(1).click();
		const dialog = page.getByRole("dialog", { name: "微信 · 引用的消息" });
		const current = dialog.locator('li[aria-current="true"]');
		await expect(current).toContainText("第 2 条原话");
		await expect(current).toContainText("2026年11月16日 12:31:28");
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
	});
}

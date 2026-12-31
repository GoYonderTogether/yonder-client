import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

for (const phone of [true, false]) {
	test.describe(phone ? "phone" : "desktop", () => {
		test.use(
			phone
				? {
						viewport: { width: 390, height: 844 },
						userAgent:
							"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
						isMobile: true,
						hasTouch: true,
						reducedMotion: "reduce",
					}
				: { viewport: { width: 1320, height: 800 } },
		);
		test("the Chat tab opens the main Bot's chat with no list column", async ({ page }) => {
			if (!phone) await simulateDesktopListHost(page);
			await isolateChat(page);
			const groups = [
				{ id: "design-group", title: "设计评审群", body: "已把今天的三处问题标出来。", pinned: true, unreadCount: 3 },
				{ id: "project-group", title: "项目讨论群", body: "明天再核对一遍页面。", pinned: false, unreadCount: 0 },
			].map(({ body, ...group }, index) => ({
				...conversation,
				...group,
				kind: "group" as const,
				isPrimary: false,
				lastMessage: { ...message(`row-${index + 20}`, body), conversationId: group.id },
			}));
			await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, ...groups] } }));
			await page.goto("/messages/main");
			// The legacy path lands on the Chat tab, at the main Bot's chat.
			await expect(page).toHaveURL(/\/ai$/);
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", phone ? "mobile" : "wide");
			await expect(page.getByRole("log")).toBeVisible();
			await expect(page.getByRole("textbox", { name: "和 界面验收 BOT 说…" })).toBeVisible();
			// A retained group conversation is not reachable from here: AI lists only own Bots.
			await expect(page.getByRole("button", { name: /设计评审群/ })).toHaveCount(0);
			if (phone) {
				const bar = page.getByRole("navigation", { name: "主导航" });
				await expect(bar.locator("ul[data-liquid-track]")).toBeVisible();
				await expect(bar.locator("[data-liquid-cell] button")).toHaveCount(4);
			}
		});
	});
}

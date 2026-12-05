import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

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
		test("the message list keeps its intended row geometry", async ({ page }) => {
			await isolateChat(page);
			const groups = [
				{ id: "design-group", title: "设计评审群", body: "已把今天的三处问题标出来。", pinned: true, unreadCount: 3 },
				{ id: "project-group", title: "项目讨论群", body: "明天再核对一遍页面。", pinned: false, unreadCount: 0 },
				{ id: "planning-group", title: "周末活动群", body: "地点已经定下来了。", pinned: false, unreadCount: 1 },
			].map(({ body, ...group }, index) => ({
				...conversation,
				...group,
				kind: "group" as const,
				isPrimary: false,
				lastMessage: { ...message(`row-${index + 20}`, body), conversationId: group.id },
			}));
			await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, ...groups] } }));
			await page.goto("/messages");
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", phone ? "mobile" : "wide");
			const list = page.getByRole("list", { name: "消息", exact: true });
			const first = list.getByRole("button", { name: /设计评审群/ });
			const second = list.getByRole("button", { name: /项目讨论群/ });
			await expect(first).toBeVisible();
			await expect(second).toBeVisible();
			const folder = process.env.YONDER_E2E_EVIDENCE_DIR;
			if (phone && folder) await page.screenshot({ path: `${folder}/mobile-messages.png`, animations: "disabled" });
			const geometry = await second.evaluate((button) => {
				const frame = button.closest("[data-frame-scroll]")?.getBoundingClientRect();
				const previous = button.closest("li")?.previousElementSibling?.querySelector("button")?.getBoundingClientRect();
				const box = button.getBoundingClientRect();
				const style = getComputedStyle(button);
				return {
					left: box.left - (frame?.left ?? -1),
					right: (frame?.right ?? -1) - box.right,
					gap: box.top - (previous?.bottom ?? -1),
					radius: Number.parseFloat(style.borderTopLeftRadius),
					divider: Number.parseFloat(style.borderBottomWidth),
					fill: style.backgroundColor,
					standardRadius: Number.parseFloat(style.getPropertyValue("--ui-scale")) * 12,
				};
			});
			if (phone) {
				expect(geometry).toMatchObject({
					left: 0,
					right: 0,
					divider: 0,
					gap: 2,
					fill: "rgba(0, 0, 0, 0)",
				});
				expect(geometry.radius).toBeCloseTo(geometry.standardRadius);
				await first.press("Shift+F10");
				await expect(page.getByRole("menu")).toBeVisible();
				await page.keyboard.press("Escape");
				await expect(page.getByRole("menu")).toBeHidden();
				await second.click();
				await expect(page).toHaveURL(/\/messages\/project-group$/);
				await page.getByRole("button", { name: "返回", exact: true }).click();
				await expect(list).toBeVisible();
			} else {
				expect(geometry.left).toBeGreaterThan(0);
				expect(geometry.right).toBeGreaterThan(0);
				expect(geometry.gap).toBeGreaterThan(0);
				expect(geometry.radius).toBeGreaterThan(0);
			}
		});
	});
}

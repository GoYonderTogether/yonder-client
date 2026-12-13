import { devices, expect, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

// The 「消息」/People list this file measured was retired by a91a09a5c: `/messages` and `/people`
// redirect to `/ai`, the AI tab has no list column, and `/ai/visits` itself folds back to `/ai`
// (recorded as a live regression in chat-settings). Its pinned row — tint, muted mark, unread badge,
// pin/unpin menu — therefore has no live surface left. What the product still shows is the same
// pinned conversation's unread state on the AI rail and Bot switcher, so the file keeps that fact
// and skips the retired row assertions by name.

test.beforeEach(({ page }) => simulateDesktopListHost(page));

const secondBot = {
	...bot,
	id: "second-bot",
	handle: "secondbot",
	displayName: "第二个 BOT",
	isDefault: false,
};
const pinned = {
	...conversation,
	id: "pinned-team",
	isPrimary: false,
	pinned: true,
	muted: true,
	unreadCount: 3,
	members: conversation.members.map((member) =>
		member.memberId === bot.id
			? { ...member, memberId: secondBot.id, handle: secondBot.handle, displayName: secondBot.displayName }
			: member,
	),
} satisfies Conversation;

for (const phone of [false, true]) {
	test.describe(phone ? "phone" : "desktop", () => {
		test.use(
			phone
				? {
						viewport: devices["iPhone 13"].viewport,
						userAgent: devices["iPhone 13"].userAgent,
						isMobile: true,
						hasTouch: true,
					}
				: { viewport: { width: 1440, height: 900 } },
		);

		test.skip("the pinned tint keeps unread, active selection and pin actions distinct (a91a09a5c retired the pinned row)", () => {});
		test("a pinned and muted own Bot keeps its unread state on the AI list", async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			const changes: boolean[] = [];
			await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [secondBot] } }));
			await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, pinned] } }));
			await page.route(`**/v1/conversations/${pinned.id}/preferences`, (route) => {
				const { pinned: next } = route.request().postDataJSON();
				changes.push(next);
				return route.fulfill({ json: { ok: true } });
			});
			await page.goto("/ai");
			if (phone) await page.getByRole("button", { name: "菜单", exact: true }).click();
			if (!phone) await page.locator("[data-bot-switcher]").click();
			const list = phone
				? page.getByRole("dialog", { name: "菜单", exact: true })
				: page.getByRole("menu", { name: "切换 Bot" });
			if (phone) await expect(list.getByRole("heading", { name: "我的 Bot", exact: true })).toBeVisible();
			const row = list.getByRole(phone ? "button" : "menuitemradio", { name: /第二个 BOT/ });
			await expect(row).toBeVisible();
			// A muted Bot's unread is a dot, as in the retired row: no count, the rail's AI cell skips
			// the active Bot, and the muted dot is the fact this conversation contributes.
			await expect(row.getByRole("img", { name: "3 条未读消息" })).toBeVisible();
			await expect(page.getByRole("img", { name: "免打扰会话中有未读消息" })).toBeVisible();
			await page.screenshot({
				path: info.outputPath(phone ? "pinned-bot-mobile.png" : "pinned-bot-desktop.png"),
				animations: "disabled",
			});
			expect(changes).toEqual([]);
		});
	});
}

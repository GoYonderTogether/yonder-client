import { expect, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";
import { expandSettingsGroup } from "./fixtures/settings-group.ts";

const secondBot = {
	...conversation,
	id: "second-own-bot",
	isPrimary: false,
	pinned: false,
	members: conversation.members.map((member) =>
		member.memberId === conversation.members[1]?.memberId
			? { ...member, memberId: "second-bot", handle: "secondbot", displayName: "第二个 BOT" }
			: member,
	),
} satisfies Conversation;

// Compare final layout, not bounds taken at different frames of the entry animation.
test.use({ reducedMotion: "reduce" });

for (const phone of [false, true]) {
	test(`own Bot rows share an avatar slot on ${phone ? "phone" : "desktop"}`, async ({ page }, info) => {
		await page.setViewportSize({ width: phone ? 390 : 1440, height: 844 });
		if (!phone) await simulateDesktopListHost(page);
		if (phone)
			await page.addInitScript(() => {
				Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 14) Mobile" });
			});
		await isolateChat(page, { items: [] });
		await page.route("**/v1/contacts", (route) =>
			route.fulfill({
				json: {
					items: [{ ...bot, id: "second-bot", handle: "secondbot", displayName: "第二个 BOT", isDefault: false }],
				},
			}),
		);
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, secondBot] } }));
		await page.goto("/ai");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", phone ? "mobile" : "wide");
		await page.getByRole("button", { name: "设置", exact: true }).click();
		await expandSettingsGroup(page, "我的助理");
		await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
		const list = page.locator("li").filter({ has: page.locator("[data-open-chat]") });
		const first = list.filter({ hasText: "界面验收 BOT" });
		const second = list.filter({ hasText: "第二个 BOT" });
		await expect(first).toBeVisible();
		await expect(second).toBeVisible();
		const bounds = await Promise.all(
			[["界面验收 BOT", first] as const, ["第二个 BOT", second] as const].map(async ([title, row]) => {
				const [avatar, label] = await Promise.all([
					row.locator("[data-avatar-fallback]").first().boundingBox(),
					row.getByText(title, { exact: true }).boundingBox(),
				]);
				if (!avatar || !label) throw new Error(`Expected an avatar and a title for ${title}`);
				return { x: avatar.x, width: avatar.width, height: avatar.height, titleX: label.x };
			}),
		);
		// A 40px avatar at the default interface size; the scale is read from the painted box, not
		// from a literal, so a changed level moves every row together.
		const size = bounds[0]?.width ?? 0;
		for (const row of bounds) {
			expect(row.width).toBeCloseTo(size, 1);
			expect(row.height).toBeCloseTo(size, 1);
		}
		for (const row of bounds) {
			expect(row.x).toBeCloseTo(bounds[0]?.x ?? 0, 0);
			expect(row.width).toBeCloseTo(bounds[0]?.width ?? 0, 1);
			expect(row.titleX - row.x).toBeCloseTo((bounds[0]?.titleX ?? 0) - (bounds[0]?.x ?? 0), 0);
		}
		await page.screenshot({
			path: info.outputPath(phone ? "mobile-bot-list-avatar-slots.png" : "desktop-bot-list-avatar-slots.png"),
			animations: "disabled",
		});
		// The AI page shows the main Bot's chat, and a second own Bot is another chat at the same tab.
		await second.locator("[data-open-chat]").click();
		await expect(page).toHaveURL(/\/ai\/second-own-bot$/);
		const header = page.locator('[data-page-layer="detail"]', { hasText: "第二个 BOT" });
		await expect(header.getByText("第二个 BOT", { exact: true }).first()).toBeVisible();
		await expect(page.getByRole("textbox", { name: "和 第二个 BOT 说…" })).toBeVisible();
	});
}

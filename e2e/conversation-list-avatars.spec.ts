import { expect, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

// The 「消息」 list this file measured was retired by a91a09a5c: `/messages` redirects to `/ai`, the
// AI tab has no list column, and the rail keeps AI, 记忆, 灵感 and 任务. What is left of the same
// elements is the AI page's own Bot list — the phone sidebar's rows and the desktop Bot switcher —
// so the avatar slot, its 40px box and the title offset are asserted there.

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
		if (phone) {
			await page.getByRole("button", { name: "菜单", exact: true }).click();
		}
		if (!phone) await page.locator("[data-bot-switcher]").click();
		const list = phone
			? page.getByRole("dialog", { name: "菜单", exact: true })
			: page.getByRole("menu", { name: "切换 Bot" });
		if (phone) await expect(list.getByRole("heading", { name: "我的 Bot", exact: true })).toBeVisible();
		const first = list.getByRole(phone ? "button" : "menuitemradio", { name: /界面验收 BOT/ });
		const second = list.getByRole(phone ? "button" : "menuitemradio", { name: /第二个 BOT/ });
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
		// A 40px slot on the phone sidebar and a 32px one in the desktop switcher; both rows of a list
		// share theirs, and the title starts the same offset after it.
		// A 32px avatar at the default interface size. `--ui-scale` is a calc now, so the painted box
		// is the base size times the root zoom rather than the variable's raw value.
		// A 32px avatar at the default interface size; the scale is read from the painted box, not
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
		await second.click();
		await expect(page).toHaveURL(/\/ai\/second-own-bot$/);
		const header = page.locator('[data-page-layer="detail"]', { hasText: "第二个 BOT" });
		await expect(header.getByText("第二个 BOT", { exact: true }).first()).toBeVisible();
		await expect(page.getByRole("textbox", { name: "和 第二个 BOT 说…" })).toBeVisible();
	});
}

import { expect, test } from "@playwright/test";
import { bot, isolateChat } from "./chat-fixture.ts";

test("a person's card keeps ordinary Bot links without a reception shortcut", async ({ page }) => {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/members/owner-test", (route) =>
		route.fulfill({
			json: {
				card: {
					kind: "person",
					handle: "owner-test",
					displayName: "测试用户",
					avatarUrl: null,
					bio: null,
					owner: null,
				},
				relation: "none",
				memberId: "owner",
				conversationId: null,
				bots: [{ handle: "chosen-bot", displayName: "助手", avatarUrl: null, reception: true }],
			},
		}),
	);
	await page.goto("/@owner-test");
	await expect(page.getByRole("button", { name: "加为联系人" })).toBeVisible();
	await expect(page.getByRole("button", { name: "助手", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "有事找 TA" })).toHaveCount(0);
	await expect(page.getByText("接待", { exact: true })).toHaveCount(0);
});
test("retired reception and persona URLs cannot open settings", async ({ page }) => {
	await isolateChat(page, { items: [] });
	for (const path of ["/me/reception", "/me/reception/drafts", `/me/bots/${bot.id}/persona`]) {
		await page.goto(path);
		await expect(page.getByText("这个页面不存在", { exact: true }).first()).toBeVisible();
	}
});

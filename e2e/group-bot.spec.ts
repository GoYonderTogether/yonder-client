import { expect, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat, person } from "./chat-fixture.ts";

// Group chats and the People surfaces were paused in a91a09a5c; the frame resolves only own-Bot
// direct chats, so a group has no route at /ai/:id and renders 这个页面不存在.
test.skip(true, "Group chats paused in a91a09a5c: a group conversation renders 这个页面不存在");
test("group owner changes the payer and a selected Bot is sent as a mention", async ({ page }, info) => {
	const api = await isolateChat(page, { group: true, items: [] });
	const group: Conversation = {
		...conversation,
		kind: "group",
		title: "群聊验收",
		isPrimary: false,
		ownerId: person.id,
		groupBotPayer: "mentioner",
	};
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [group] } }));
	const updates: unknown[] = [];
	await page.route(`**/v1/conversations/${group.id}`, async (route) => {
		updates.push(route.request().postDataJSON());
		await route.fulfill({ json: { ...group, groupBotPayer: "owner", version: 2 } });
	});
	await page.goto(`/messages/${group.id}`);
	await page.locator("[data-chat-identity]").click();
	const detail = page.locator("[data-detail-pane]");
	const groupInfo = detail.getByRole("region", { name: "群聊验收", exact: true });
	const payer = page.getByRole("combobox", { name: "Bot 回复由谁付费" });
	await expect(payer).toHaveCount(0);
	await groupInfo.getByRole("button", { name: "Bot 设置" }).click();
	const settings = detail.getByRole("region", { name: "Bot 设置", exact: true });
	await expect(payer).toHaveValue("mentioner");
	await payer.selectOption("owner");
	await expect(payer).toHaveValue("owner");
	expect(updates).toEqual([{ groupBotPayer: "owner" }]);
	await expect
		.poll(() =>
			settings.evaluate((panel) => {
				const transform = getComputedStyle(panel).transform;
				return transform === "none" ? 0 : Math.round(new DOMMatrixReadOnly(transform).m41);
			}),
		)
		.toBe(0);
	await page.screenshot({ path: info.outputPath("group-bot-payer.png") });
	await detail.getByRole("button", { name: "返回", exact: true }).click();
	await expect(settings).toHaveCount(0);
	await expect(groupInfo).toBeVisible();
	const input = page.locator("textarea.composer-text");
	await expect(input).toBeEditable();
	await input.fill("@界面");
	await page.getByRole("option").filter({ hasText: bot.displayName }).click();
	await input.press("End");
	await input.pressSequentially("hello");
	await input.press("Enter");
	await expect.poll(() => api.sent[0]).toMatchObject({ mentionedMemberIds: [bot.id] });
});

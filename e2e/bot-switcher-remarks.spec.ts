import { expect, test } from "@playwright/test";
import type { Conversation, Member } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { expandSettingsGroup } from "./fixtures/settings-group.ts";

test("the Bot chat switcher shows saved remarks beside the right names", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const bots: Member[] = [
		{ ...bot, displayName: "Yonder", avatarColor: "3" },
		{
			...bot,
			id: "patches",
			handle: "patches",
			displayName: "Patches",
			isDefault: false,
			avatarColor: "2",
			botRoleLabel: "行程整理",
		},
		{
			...bot,
			id: "pepper",
			handle: "pepper",
			displayName: "Pepper",
			isDefault: false,
			avatarColor: "6",
			botRoleLabel: "产品调研",
		},
		{
			...bot,
			id: "willow",
			handle: "willow",
			displayName: "Willow",
			isDefault: false,
			avatarColor: "1",
			botRoleLabel: "  ",
		},
		{
			...bot,
			id: "pepper-2",
			handle: "pepper-2",
			displayName: "Pepper",
			isDefault: false,
			avatarColor: "4",
			botRoleLabel: "资料归档",
		},
	];
	const chats: Conversation[] = bots.map(({ id, displayName, handle, isDefault, avatarColor }, index) => ({
		...conversation,
		id: isDefault ? conversation.id : `chat-${id}`,
		isPrimary: isDefault,
		unreadCount: id === "pepper" ? 2 : 0,
		pinned: isDefault,
		members: [
			{ memberId: person.id, kind: "person", displayName: person.displayName, handle: person.handle, avatarUrl: null },
			{ memberId: id, displayName, handle, kind: "bot", avatarColor, avatarUrl: null },
		],
		version: index + 1,
	}));
	await isolateChat(page, {
		items: [
			message("remark-01", "帮我整理一下今天的设计评审安排。", true),
			message("remark-02", "可以。上午先看桌面端布局，下午再过一遍手机端的交互。"),
			message("remark-03", "重点是聊天阅读宽度，别让列表挡住消息。", true),
			message("remark-04", "我把这个放在第一项，评审时一起对照窄窗和宽窗的表现。"),
		],
	});
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: person,
				bot: bots[0],
				hasPassword: true,
				signInMethods: [],
				settings: { locale: "zh-CN", theme: "light" },
			},
		}),
	);
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: bots.slice(1) } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: chats } }));
	await page.goto("/ai");
	const trigger = page.getByRole("button", { name: "我的 Bot", exact: true });
	const selected = page.locator("li:has([data-open-chat]) > button[aria-current=true]");
	const archive = page.locator('[data-open-chat="pepper-2"]');
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expandSettingsGroup(page, "我的助理");
	await trigger.click();
	await expect(selected).toContainText("Yonder");
	await expect(page.getByRole("button", { name: "打开与 Pepper 产品调研 的对话" })).toBeVisible();
	await expect(page.getByRole("button", { name: "打开与 Pepper 资料归档 的对话" })).toBeVisible();
	await expect(page.getByRole("button", { name: "打开与 Patches 行程整理 的对话" })).toBeVisible();
	const remark = page.locator("[data-bot-duty]").filter({ hasText: "行程整理" });
	await expect(remark).toHaveCSS("border-inline-start-width", "1px");
	await expect(remark).toHaveCSS(
		"color",
		await remark.evaluate((node) => {
			const probe = document.createElement("span");
			probe.style.color = "var(--color-text-secondary)";
			node.append(probe);
			const color = getComputedStyle(probe).color;
			probe.remove();
			return color;
		}),
	);
	await expect(page.getByRole("button", { name: /^Willow/ }).locator("[data-bot-duty]")).toHaveCount(0);
	await page.mouse.move(45, 440);
	await page.screenshot({ path: info.outputPath("bot-remarks.png"), animations: "disabled" });
	await archive.click();
	await expect(page).toHaveURL(/\/ai\/chat-pepper-2$/);
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expandSettingsGroup(page, "我的助理");
	await trigger.click();
	await expect(selected).toContainText("资料归档");
	await archive.click();
	const composer = page.locator("[data-native-composer]");
	const editor = composer.locator("textarea");
	const transcript = page.getByRole("log");
	await editor.fill("宽窄切换不应丢掉这条草稿");
	await page.setViewportSize({ width: 1536, height: 820 });

	await expect(page.locator("[data-workspace-start]")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "设置", exact: true })).toBeVisible();
	await expect(editor).toHaveValue("宽窄切换不应丢掉这条草稿");
	const logBox = await transcript.boundingBox();
	const composerBox = await composer.boundingBox();
	if (!logBox || !composerBox) throw new Error("Expected transcript and composer");
	expect(logBox.width).toBeLessThanOrEqual(840);
	expect(logBox.x + logBox.width / 2).toBeCloseTo(composerBox.x + composerBox.width / 2, 0);
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expandSettingsGroup(page, "我的助理");
	await trigger.click();
	await expect(selected).toContainText("资料归档");
	await expect(selected.locator("[data-bot-duty]")).toBeVisible();
	await archive.click();
	await page.mouse.move(45, 440);
	await page.screenshot({ path: info.outputPath("bot-switcher-wide.png"), animations: "disabled" });
	await expect(page.locator("[data-detail-reveal], [data-sidebar-toggle=right]:visible")).toHaveCount(0);
	for (const width of [1024, 1023, 840, 639, 1536]) {
		await page.setViewportSize({ width, height: 820 });
		await expect(page.getByRole("button", { name: "设置", exact: true })).toBeVisible();
		await expect(editor).toHaveValue("宽窄切换不应丢掉这条草稿");
		await expect(page.locator("[data-frame-header]").getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	}
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expandSettingsGroup(page, "我的助理");
	await trigger.click();
	await page.locator(`[data-open-chat="${bot.id}"]`).click();
	await page.setViewportSize({ width: 1180, height: 820 });
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expandSettingsGroup(page, "我的助理");
	await trigger.click();
	await expect(selected).toContainText("Yonder");
});

test("a single Bot remains manageable without a redundant conversation button", async ({ page }) => {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [bot] } }));
	await page.goto("/me/bots");
	const profile = page.getByRole("button", { name: /^界面验收 BOT/ });
	await expect(profile).toBeVisible();
	await expect(page.locator("[data-open-chat]")).toHaveCount(0);
	await profile.click();
	await expect(page).toHaveURL(/\/me\/bots\/chat-bot$/);
});

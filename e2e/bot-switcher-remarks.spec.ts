import { expect, test } from "@playwright/test";
import type { Conversation, Member } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";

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
	const trigger = page.locator("[data-bot-switcher]");
	await trigger.click();
	const menu = page.getByRole("menu");
	await expect(menu.getByRole("menuitemradio", { name: "Yonder", exact: true })).toHaveAttribute(
		"aria-checked",
		"true",
	);
	await expect(menu.getByRole("menuitemradio", { name: "Willow", exact: true })).toBeVisible();
	await expect(menu.getByRole("menuitemradio", { name: /^Pepper 产品调研/ })).toBeVisible();
	await expect(menu.getByRole("menuitemradio", { name: "Pepper 资料归档", exact: true })).toBeVisible();
	await expect(menu.getByRole("menuitemradio", { name: "Patches 行程整理", exact: true })).toBeVisible();
	const remark = menu.locator("[data-bot-switcher-remark]").filter({ hasText: "行程整理" });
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
	await expect(
		menu.getByRole("menuitemradio", { name: "Willow", exact: true }).locator("[data-bot-switcher-remark]"),
	).toHaveCount(0);
	await expect(menu.getByRole("menuitem", { name: "管理 Bot", exact: true })).toBeVisible();
	await page.mouse.move(45, 440);
	await page.screenshot({ path: info.outputPath("bot-remarks.png"), animations: "disabled" });
	await menu.getByRole("menuitemradio", { name: "Pepper 资料归档", exact: true }).click();
	await expect(page).toHaveURL(/\/ai\/chat-pepper-2$/);
	await trigger.click();
	await expect(menu.getByRole("menuitemradio", { name: "Pepper 资料归档", exact: true })).toHaveAttribute(
		"aria-checked",
		"true",
	);
});

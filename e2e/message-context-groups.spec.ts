import { expect, type Page, test } from "@playwright/test";
import type { Conversation, Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

/** Menu permissions in the owner’s Bot chat and routing boundaries between People and retired Bot visits. */
const now = new Date("2026-12-05T10:00:00Z");
const item = (suffix: string, self: boolean, offsetMinutes: number, body = `测试消息 ${suffix}`): Message => ({
	...message(`context-${suffix}`, body, self),
	createdAt: new Date(now.getTime() - offsetMinutes * 60_000).toISOString(),
});

interface MenuCase {
	item: Message;
	feedback?: boolean;
	/** A Bot chat's delete names its effect on the Bot's context, not "only my copy". */
	ownedBotChat?: boolean;
}

const scenarios: { title: string; chat: Conversation; cases: MenuCase[] }[] = [
	{
		title: "owned Bot direct chat",
		chat: conversation,
		cases: [
			{ item: item("01", false, 10), feedback: true, ownedBotChat: true },
			{ item: item("02", true, 10), ownedBotChat: true },
		],
	},
];

async function expectMenu(page: Page, scenario: MenuCase, screenshot?: string) {
	const bubble = page.getByRole("log").locator(`[data-message-id="${scenario.item.id}"] .message-bubble`);
	await bubble.click({ button: "right" });
	const menu = page.getByRole("menu", { name: "消息菜单" });
	const groups = menu.locator("[data-message-menu-group]");
	const expected: [name: string, actions: string[]][] = [
		["content", ["复制", "回复", "选取文字", "转发", "记下", "多选"]],
		...(scenario.feedback ? [["feedback", ["点赞", "点踩"]] as [string, string[]]] : []),
		["manage", ["删除"]],
	];
	await expect(menu.getByRole("menuitem")).toHaveText(expected.flatMap(([, actions]) => actions));
	await expect(groups).toHaveCount(expected.length);
	for (const [index, [name, actions]] of expected.entries()) {
		await expect(groups.nth(index)).toHaveAttribute("data-message-menu-group", name);
		await expect(groups.nth(index).getByRole("menuitem")).toHaveText(actions);
	}
	if (scenario.ownedBotChat) {
		// The only destructive row a Bot chat offers opens the Bot-context confirmation.
		await menu.getByRole("menuitem", { name: "删除", exact: true }).click();
		await expect(page.getByRole("dialog", { name: "删除消息？" })).toContainText("影响 Bot 之后回复时的上下文");
		await page.keyboard.press("Escape");
		return;
	}
	if (screenshot) await page.screenshot({ path: screenshot, animations: "disabled" });
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
}

for (const { chat, cases, title } of scenarios) {
	test(`message menu groups preserve permissions in ${title}`, async ({ page }, info) => {
		await page.clock.setFixedTime(now);
		await isolateChat(page, { items: cases.map((entry) => entry.item), locale: "zh-CN" });
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [chat] } }));
		await page.goto("/ai");
		for (const entry of cases) {
			await expectMenu(
				page,
				entry,
				entry.item.id === "context-09" ? info.outputPath("grouped-desktop-menu.png") : undefined,
			);
		}
	});
}

test("group and contact routes stay social while retired Bot visits redirect to the owned Bot", async ({ page }) => {
	const reply = item("09", false, 10);
	await isolateChat(page, { items: [reply] });
	await page.goto("/people/group");
	await expect(page.getByRole("heading", { name: "还没有好友" })).toBeVisible();
	await expect(page.getByRole("button", { name: "添加好友" })).toBeVisible();
	await page.goto("/contacts/friend");
	await expect(page).toHaveURL(/\/people\/contacts\/friend$/);
	for (const old of ["/messages/bot-visits/stranger", "/ai/visits/stranger"]) {
		await page.goto(old);
		await expect(page).toHaveURL(/\/ai$/);
		await expectMenu(page, { item: reply, feedback: true, ownedBotChat: true });
	}
});

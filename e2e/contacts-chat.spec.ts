import { devices, expect, test } from "@playwright/test";
import { bot, conversation, isolateChat, message, openBotProfile, person } from "./chat-fixture.ts";

const friend = { ...person, id: "friend", handle: "friend", displayName: "林晓" };
const otherBot = { ...bot, id: "other-bot", handle: "otherbot", displayName: "Dusty", isDefault: false };

for (const [contact, existing] of [
	[otherBot, true],
	[friend, true],
	[friend, false],
] as const) {
	// Contacts is paused; restore this with it.
	test.skip(`contacts keeps the ${contact.kind} chat open after sending (existing: ${existing})`, async ({
		page,
	}, info) => {
		await page.setViewportSize({ width: 1180, height: 760 });
		const api = await isolateChat(page, { items: [] });
		const direct = {
			...conversation,
			id: "contacts-direct",
			isPrimary: false,
			members: [conversation.members[0], { ...contact, memberId: contact.id }],
		};
		let hasChat: boolean = existing;
		await page.route("**/v1/contacts", (route) => {
			if (route.request().method() !== "POST") return route.fulfill({ json: { items: [contact] } });
			hasChat = true;
			return route.fulfill({ json: { conversation: direct } });
		});
		await page.route("**/v1/conversations", (route) =>
			route.fulfill({ json: { items: hasChat ? [conversation, direct] : [conversation] } }),
		);
		await page.route(`**/v1/members/${contact.handle}`, (route) =>
			route.fulfill({ json: { card: contact, relation: "contact", memberId: contact.id, conversationId: null } }),
		);

		await page.goto("/messages/main");
		const main = page.getByRole("main");
		const input = main.locator("textarea.composer-text");
		await expect(input).toBeVisible();
		const contactsTab = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "联系人" });
		await contactsTab.click();
		await expect(page).toHaveURL(/\/contacts$/);
		await expect(main.getByText("选择联系人查看名片")).toBeVisible();
		await expect(input).toHaveCount(0);
		if (contact.kind === "bot") await page.screenshot({ path: info.outputPath("contacts-unselected.png") });

		const list = page.getByRole("complementary");
		await list.getByRole("button", { name: contact.displayName }).click();
		if (!existing) {
			const start = main.getByRole("button", { name: "发消息", exact: true });
			await expect(start).toBeVisible();
			await expect(input).toHaveCount(0);
			await start.click();
		}
		await expect(input).toHaveAttribute("placeholder", `对 ${contact.displayName} 说点什么`);
		await input.fill("联系人会话测试");
		const posted = page.waitForRequest(
			(request) => request.method() === "POST" && request.url().endsWith("/v1/conversations/contacts-direct/messages"),
		);
		if (contact.kind === "bot") await input.press("Enter");
		else await main.getByRole("button", { name: "发送", exact: true }).click();
		expect((await posted).postDataJSON().body).toBe("联系人会话测试");
		await expect(page).toHaveURL(new RegExp(`/contacts/profile/${contact.handle}$`));
		await expect(contactsTab).toHaveAttribute("aria-current", "page");
		await expect(main.getByText("联系人会话测试")).toBeVisible();
		await expect.poll(api.connected).toBe(true);
		api.create({
			...message("message-03", "收到联系人消息"),
			conversationId: direct.id,
			senderId: contact.id,
			senderKind: contact.kind,
		});
		await expect(main.getByText("收到联系人消息")).toBeVisible();
		if (contact.kind === "bot") await page.screenshot({ path: info.outputPath("contacts-chat.png") });

		await list.getByRole("radio", { name: "好友申请" }).click();
		await expect(page).toHaveURL(/\/contacts$/);
		await expect(input).toHaveCount(0);
	});
}

const { viewport, userAgent, isMobile, hasTouch } = devices["iPhone 13"];

for (const [layout, first] of [
	["desktop", "HTTP response"],
	["desktop", "member.removed"],
	["desktop", "conversation.removed"],
	["narrow desktop", "HTTP response"],
	["phone", "HTTP response"],
] as const) {
	test.describe(`${layout}: ${first} first`, () => {
		test.use(
			layout === "phone"
				? { viewport, userAgent, isMobile, hasTouch }
				: { viewport: { width: layout === "desktop" ? 1180 : 800, height: 760 } },
		);
		// Contacts is paused; restore this with it.
		test.skip("deleting the selected Bot returns to Contacts", async ({ page }, info) => {
			const api = await isolateChat(page, { items: [] });
			const direct = {
				...conversation,
				id: "contacts-direct",
				isPrimary: false,
				members: [conversation.members[0], { ...otherBot, memberId: otherBot.id }],
			};
			let deleted = false;
			const main = page.getByRole("main");
			const placeholder = main.getByText("选择联系人查看名片");
			await page.route("**/v1/contacts", (route) =>
				route.fulfill({ json: { items: deleted ? [friend] : [otherBot, friend] } }),
			);
			await page.route("**/v1/conversations", (route) =>
				route.fulfill({ json: { items: deleted ? [conversation] : [conversation, direct] } }),
			);
			await page.route(`**/v1/members/${otherBot.handle}`, (route) =>
				deleted
					? route.fulfill({ status: 404, json: { code: "not_found" } })
					: route.fulfill({ json: { card: otherBot, relation: "contact", conversationId: direct.id } }),
			);
			await page.route(`**/v1/bots/${otherBot.id}`, async (route) => {
				expect(route.request().method()).toBe("DELETE");
				deleted = true;
				if (first !== "HTTP response") {
					if (first === "member.removed") api.removeMember(otherBot.id);
					else api.removeConversation(direct.id);
					await expect(page).toHaveURL(/\/contacts$/);
				}
				await route.fulfill({ status: 204 });
			});

			await page.goto("/contacts");
			const list = page.getByRole("complementary");
			const botRow = list.getByRole("button", { name: otherBot.displayName, exact: true });
			const input = main.locator("textarea.composer-text");
			if (layout === "desktop") await expect(placeholder).toBeVisible();
			await botRow.click();
			await expect(input).toHaveAttribute(
				layout === "phone" ? "aria-label" : "placeholder",
				`对 ${otherBot.displayName} 说点什么`,
			);
			await expect.poll(api.connected).toBe(true);
			await openBotProfile(page);
			await page.getByRole("button", { name: "更多设置" }).click();
			await page.getByRole("button", { name: "删除 Bot", exact: true }).click();
			await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();

			await expect(page).toHaveURL(/\/contacts$/);
			if (layout === "desktop") await expect(placeholder).toBeVisible();
			await expect(input).toHaveCount(0);
			await expect(botRow).toHaveCount(0);
			await expect(page.getByRole("tab", { name: otherBot.displayName, exact: true })).toHaveCount(0);
			await expect(page.getByRole("heading", { name: "这个页面不存在" })).toHaveCount(0);
			await expect(list.getByRole("button", { name: new RegExp(friend.displayName) })).toBeVisible();
			if (layout === "desktop" && first === "HTTP response")
				await page.screenshot({ path: info.outputPath("contacts-after-bot-deletion.png") });
		});
	});
}

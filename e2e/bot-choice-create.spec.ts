import { devices, expect, test } from "@playwright/test";
import { bot, conversation, isolateChat, openBotStatus, person } from "./chat-fixture.ts";

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
test.use({ ...phone, locale: "zh-CN", reducedMotion: "reduce" });

for (const from of ["chat tab", "avatar"] as const)
	test(`creating from the ${from} keeps the original draft and posts only on save`, async ({ page }) => {
		await isolateChat(page, { items: [] });
		const next = { ...bot, id: "trip-bot", displayName: "日程助手", isDefault: false, handle: "trip" };
		const chat = {
			...conversation,
			id: "trip-chat",
			isPrimary: false,
			members: [person, next].map((m) => ({ ...m, memberId: m.id })),
		};
		let posts = 0;
		await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: posts ? [bot, next] : [bot] } }));
		await page.route("**/v1/conversations", (r) =>
			r.fulfill({ json: { items: posts ? [conversation, chat] : [conversation] } }),
		);
		await page.route("**/v1/bots", (r) => {
			expect(r.request().method()).toBe("POST");
			expect(r.request().postDataJSON().displayName).toBe(next.displayName);
			posts++;
			return r.fulfill({ json: { bot: next, conversation: chat } });
		});
		await page.goto("/ai");
		const draft = page.getByRole("textbox", { name: /^和 / });
		await draft.fill("这条草稿留在主聊");
		await draft.blur();
		const tab = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "聊天", exact: true });
		const create = page.getByRole("button", { name: "创建助理", exact: true });
		const field = page.getByRole("textbox", { name: "名字", exact: true });
		const openForm = async () => {
			if (from === "avatar") {
				await openBotStatus(page);
				await page.getByRole("button", { name: "切换助理" }).click();
			} else await tab.click();
			await create.click();
		};
		await openForm();
		await expect(field).toBeVisible();
		await page.goBack();
		await expect(field).toBeHidden();
		await expect(draft).toHaveValue("这条草稿留在主聊");
		await openForm();
		await field.fill(next.displayName);
		expect(posts).toBe(0);
		await page.getByRole("button", { name: "创建", exact: true }).click();
		await expect(page).toHaveURL(/\/ai\/trip-chat$/);
		expect(posts).toBe(1);
		await expect(draft).toHaveValue("");
		await tab.click();
		const list = page.locator("[data-bot-dock-list]");
		await expect(list.getByText(next.displayName, { exact: true })).toBeVisible();
		await list.getByText(bot.displayName, { exact: true }).click();
		await expect(page).toHaveURL(/\/ai$/);
		await expect(draft).toHaveValue("这条草稿留在主聊");
	});

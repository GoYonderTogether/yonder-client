import { devices, expect, test } from "@playwright/test";
import { bot, isolateChat, person } from "./chat-fixture.ts";

const defaultBot = { ...bot, ownerId: person.id, isDefault: true };
const settingsBot = {
	...bot,
	id: "settings-bot",
	handle: "settingsbot",
	displayName: "设置助手",
	ownerId: person.id,
	isDefault: false,
};
const detailPath = `/me/bots/${settingsBot.id}`;
const botApi = `/v1/bots/${settingsBot.id}`;

for (const phone of [false, true]) {
	test.describe(phone ? "phone" : "wide desktop", () => {
		const iPhone = devices["iPhone 15"];
		test.use(
			phone
				? { viewport: iPhone.viewport, userAgent: iPhone.userAgent, isMobile: true, hasTouch: true }
				: { viewport: { width: 1280, height: 900 } },
		);

		test("opens dedicated Bot settings, saves a profile and edits the preferences of the selected Bot", async ({
			page,
		}, testInfo) => {
			await isolateChat(page, { items: [] });
			await page.emulateMedia({ reducedMotion: "reduce" });
			let editedBot = settingsBot;
			let preference = "先说结论。";
			await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [defaultBot, editedBot] } }));
			await page.route(`**${botApi}`, (route) => {
				const { displayName } = route.request().postDataJSON() as { displayName: string };
				editedBot = { ...editedBot, displayName, version: editedBot.version + 1 };
				return route.fulfill({ json: editedBot });
			});
			await page.route(`**${botApi}/soul`, (route) => {
				if (route.request().method() === "PUT") {
					preference = (route.request().postDataJSON() as { content: string }).content;
				}
				return route.fulfill({ json: { content: preference } });
			});
			const snapshot = async (name: string) => {
				await page.evaluate(async () => {
					await document.fonts.ready;
				});
				await page.screenshot({ path: testInfo.outputPath(name) });
			};

			await page.goto("/me/bots");
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", phone ? "mobile" : "wide");
			const directory = page.getByRole("navigation", { name: "我", exact: true });
			const back = page.getByRole("button", { name: "返回", exact: true });
			if (phone) {
				await expect(page.getByRole("button", { name: "我的 AI 助理", exact: true })).toBeHidden();
				await expect(back).toBeVisible();
			} else {
				await expect(directory.getByRole("heading", { name: "我的助理", exact: true })).toBeVisible();
				await expect(directory.getByRole("button", { name: "我的 AI 助理", exact: true })).toHaveAttribute(
					"aria-current",
					"page",
				);
				await expect(back).toBeHidden();
			}
			await expect(page.getByRole("heading", { name: "我的 AI 助理", exact: true })).toBeVisible();
			await expect(page.getByRole("button", { name: /主助理/ }).locator("[data-bot-label]")).toBeVisible();
			await expect(page.getByText(/@chatbot|@settingsbot/)).toHaveCount(0);
			await snapshot("bot-list.png");

			await page.getByRole("button", { name: /设置助手/ }).click();
			await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
			const profileRow = page.getByRole("button", { name: "基本资料", exact: true });
			await expect(profileRow.getByText("修改头像和名字")).toBeVisible();
			await expect(profileRow.getByText("@settingsbot")).toHaveCount(0);
			expect(await profileRow.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
			await snapshot("bot-overview.png");
			await profileRow.click();
			await expect(page).toHaveURL(new RegExp(`${detailPath}/profile$`));
			await expect(page.getByRole("heading", { name: "基本资料", exact: true })).toBeVisible();
			const name = page.getByRole("textbox", { name: "名字", exact: true });
			const save = page.getByRole("button", { name: "保存资料", exact: true });
			await expect(name).toHaveValue("设置助手");
			await expect(save).toBeDisabled();
			await expect(page.getByText("@settingsbot")).toHaveCount(0);
			await snapshot("bot-profile.png");
			await name.fill("更名助手");
			const updated = page.waitForRequest((request) => request.method() === "PATCH" && request.url().endsWith(botApi));
			await save.click();
			expect((await updated).postDataJSON()).toEqual({ displayName: "更名助手" });
			await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
			await expect(page.getByRole("heading", { name: "更名助手", exact: true })).toBeVisible();
			await expect(
				page.getByRole("region", { name: "我", exact: true }).getByText("AI", { exact: true }),
			).toBeVisible();

			await expect(page.getByRole("button", { name: "更多设置" })).toHaveCount(0);
			await expect(page.getByRole("button", { name: /^角色设定/ })).toBeVisible();
			await expect(page.getByRole("button", { name: /^对外接待/ })).toHaveCount(0);
			await page.getByRole("button", { name: /^角色设定/ }).click();
			await expect(page).toHaveURL(new RegExp(`${detailPath}/soul$`));
			const preferenceField = page.getByRole("textbox", { name: "我的偏好", exact: true });
			await expect(preferenceField).toHaveValue("先说结论。");
			await preferenceField.fill("先说结论，再补充依据。");
			const saved = page.waitForRequest(
				(request) => request.method() === "PUT" && request.url().endsWith(`${botApi}/soul`),
			);
			await page.getByRole("button", { name: "保存", exact: true }).click();
			expect((await saved).postDataJSON()).toEqual({ content: "先说结论，再补充依据。" });
			await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
			await page.getByRole("button", { name: /^角色设定/ }).click();
			await expect(preferenceField).toHaveValue("先说结论，再补充依据。");

			await back.click();
			await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
			await page.getByRole("button", { name: "渠道", exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`/me/channels\\?bot=${settingsBot.id}$`));
			await expect(page.getByRole("radio", { name: "更名助手", exact: true })).toBeChecked();
			const defaultOption = page.getByRole("radio", { name: defaultBot.displayName, exact: true });
			await defaultOption.click();
			await expect(page).toHaveURL(new RegExp(`/me/channels\\?bot=${defaultBot.id}$`));
			await expect(defaultOption).toBeChecked();
			await back.click();
			await expect(page).toHaveURL(new RegExp(`${detailPath}$`));
			await back.click();
			await expect(page).toHaveURL(/\/me\/bots$/);
			await expect(page.getByRole("button", { name: /更名助手/ })).toBeVisible();
			if (phone) {
				await back.click();
				await expect(page).toHaveURL(/\/me$/);
				await expect(directory.getByRole("heading", { name: "我的助理", exact: true })).toBeVisible();
				await expect(directory.getByRole("button", { name: "我的 AI 助理", exact: true })).toBeVisible();
				await snapshot("settings-directory.png");
			}
		});
	});
}

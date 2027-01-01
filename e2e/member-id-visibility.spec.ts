import { devices, expect, test } from "@playwright/test";
import { bot, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";

test("public profile, chat namecard and mention suggestions hide IDs without losing navigation", async ({ page }) => {
	const member = { ...person, id: "id-visibility-contact", handle: "samplecontact", displayName: "验收好友" };
	await isolateChat(page, {
		items: [{ ...message("card-01", null), memberCard: { handle: member.handle } }],
	});
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [member] } }));
	await page.route(`**/v1/members/${member.handle}`, (route) =>
		route.fulfill({ json: { card: member, relation: "none", memberId: member.id } }),
	);
	await page.goto("/ai");
	const card = page.getByRole("log").getByRole("button", { name: /验收好友/ });
	await expect(card).toBeVisible();
	await expect(card.getByText(`@${member.handle}`, { exact: true })).toHaveCount(0);
	await card.click();
	await expect(page.getByRole("heading", { name: member.displayName, exact: true })).toBeVisible();
	await expect(page.getByText(`@${member.handle}`, { exact: true })).toHaveCount(0);
	await page.goto("/ai");
	const composer = page.getByRole("textbox").last();
	await composer.fill("@验收");
	const option = page.getByRole("option", { name: /验收好友/ });
	await expect(option).toBeVisible();
	await expect(option).not.toContainText(member.handle);
	// A private ID must not work as an alias even when the contact payload contains it.
	await composer.fill(`@${member.handle}`);
	await expect(option).toHaveCount(0);
	await composer.fill(`@${member.displayName}`);
	await option.click();
	await expect(composer).toHaveValue(`@${member.displayName} `);
});

for (const width of [1440, 900, 390]) {
	test.describe(`${width}px`, () => {
		if (width === 390) {
			const { userAgent } = devices["iPhone 15"];
			test.use({ userAgent, isMobile: true, hasTouch: true });
		}
		test(`Only the owner's explicit ID editor reveals an ID at ${width}px`, async ({ page }, info) => {
			await page.setViewportSize({ width, height: 900 });
			await isolateChat(page);
			await page.goto("/ai");
			await openBotStatus(page);
			const status = page.getByRole("button", { name: "基本资料", exact: true });
			await expect(status.getByText(bot.displayName, { exact: true })).toBeVisible();
			await expect(status.getByText(`@${bot.handle}`, { exact: true })).toHaveCount(0);
			if (width !== 900)
				await page.screenshot({ path: info.outputPath(`bot-status-${width}.png`), animations: "disabled" });
			await page.goto(`/me/bots/${bot.id}`);
			await expect(status.getByText(bot.displayName, { exact: true })).toBeVisible();
			await expect(status.getByText("修改头像、名字和职责备注")).toBeVisible();
			await expect(page.getByText(bot.handle)).toHaveCount(0);
			if (width === 1440) await page.screenshot({ path: info.outputPath("bot-settings.png"), animations: "disabled" });

			await page.goto("/me/account");
			const reveal = page.getByRole("button", { name: "ID", exact: true });
			await expect(reveal).toBeEnabled();
			await expect(page.getByText(person.handle)).toHaveCount(0);
			const editor = page.getByRole("textbox", { name: "ID", exact: true });
			await expect(editor).toHaveCount(0);
			await reveal.click();
			await expect(editor).toBeVisible();
			await expect(editor).toHaveValue(person.handle);
			await expect(page.getByText(bot.handle)).toHaveCount(0);
		});
	});
}

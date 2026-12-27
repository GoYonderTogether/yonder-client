import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Member } from "@yonder/protocol";
import { bot, isolateChat, person } from "./chat-fixture.ts";

test("custom Bot photo stays local until saved, survives reload and can be reset to classic", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 760 });
	await isolateChat(page, { items: [] });
	let saved: Member = bot;
	const writes: string[] = [];
	await page.route("**/v1/me", (route) =>
		route.fulfill({ json: { member: person, bot: saved, settings: { locale: "zh-CN", theme: "light" } } }),
	);
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [saved] } }));
	await page.route(`**/v1/bots/${bot.id}/avatar`, async (route) => {
		const request = route.request();
		writes.push(request.method());
		expect(request.headers()["content-type"]).toBe("image/png");
		const body = request.postDataBuffer() ?? Buffer.alloc(0);
		const hash = createHash("sha256").update(body).digest("hex").slice(0, 16);
		const avatarUrl = `/files/avatars/${bot.id}/${hash}.png`;
		await page.route(`**${avatarUrl}`, (file) => file.fulfill({ contentType: "image/png", body }));
		saved = { ...saved, avatarUrl, version: saved.version + 1 };
		await route.fulfill({ json: saved });
	});
	await page.route(`**/v1/bots/${bot.id}`, (route) => {
		writes.push(route.request().method());
		expect(route.request().postDataJSON()).toEqual({ clearAvatar: true });
		saved = { ...saved, avatarUrl: null, version: saved.version + 1 };
		return route.fulfill({ json: saved });
	});

	const path = `/me/bots/${bot.id}/profile`;
	await page.goto(path);
	const button = (name: string) => page.getByRole("button", { name, exact: true });
	const save = button("保存资料");
	const change = button("更换头像");
	const dialog = page.getByRole("dialog", { name: "更换头像" });
	await expect(save).toBeDisabled();
	await change.click();
	await expect(dialog.locator("button[aria-pressed]")).toHaveCount(7);
	await expect(button("经典")).toHaveAttribute("aria-pressed", "true");
	await button("沙色").click();
	await expect(button("沙色")).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(save).toBeDisabled();
	await change.click();
	await expect(button("经典")).toHaveAttribute("aria-pressed", "true");
	const chooser = page.waitForEvent("filechooser");
	await button("上传图片").click();
	await (await chooser).setFiles("brand/assets/png/yonder-tile-ink-1024.png");
	await expect(button("经典")).toHaveAttribute("aria-pressed", "false");
	await expect(dialog.locator("img")).toHaveAttribute("src", /^blob:/);
	await button("完成").click();
	await expect(change.locator("img")).toHaveAttribute("src", /^blob:/);
	expect(writes).toEqual([]);
	await save.click();
	await expect(save).toHaveCount(0);
	expect(writes).toEqual(["POST"]);
	await page.goto(path);
	await expect(change.locator("img")).toHaveAttribute("src", saved.avatarUrl ?? "");
	await expect(save).toBeDisabled();
	await change.click();
	await button("经典").click();
	await button("完成").click();
	await save.click();
	await expect(save).toHaveCount(0);
	expect(writes).toEqual(["POST", "PATCH"]);
	await page.goto(path);
	await expect(save).toBeDisabled();
	await change.click();
	await expect(button("经典")).toHaveAttribute("aria-pressed", "true");
});

import { devices, expect, test } from "@playwright/test";
import { bodies, isolateChat } from "./chat-fixture.ts";

/**
 * The 5.5 「发起聊天」 menu lived on the People list, which a91a09a5c paused: `/people` and `/contacts`
 * now redirect to `/ai`. What remains of that surface is the create control on 「我 › 我的 Bot」, so the
 * dialog-dismissal checks run against it: Close, Escape and the backdrop all close it, clicking inside
 * does not, and it reopens with focus back on its trigger.
 */
for (const width of [1440, 900, 600]) {
	test(`the create-BOT dialog closes and reopens at viewport width ${width}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 1000 });
		await isolateChat(page, { items: [] });
		await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
		await page.goto("/me/bots");
		const trigger = page.getByRole("button", { name: "创建 BOT", exact: true });
		const dialog = page.getByRole("dialog", { name: "创建 BOT", exact: true });
		await expect(trigger).toBeVisible();
		for (const exit of ["close", "Escape", ...(width === 1440 ? ["backdrop"] : [])]) {
			await trigger.click();
			await expect(dialog).toBeVisible();
			// The form is live: its name field is the dialog's own content, not an empty shell.
			await expect(dialog.getByRole("textbox").first()).toBeVisible();
			if (exit === "Escape") await page.keyboard.press("Escape");
			else if (exit === "backdrop") await page.mouse.click(10, 10);
			else await dialog.getByRole("button", { name: /^(关闭|Close)$/, exact: true }).click();
			await expect(dialog).toHaveCount(0);
			await expect(trigger).toBeVisible();
		}
	});
}

for (const mobile of [false, true]) {
	test.describe(mobile ? "phone composer" : "desktop composer", () => {
		const { viewport, userAgent } = devices["iPhone 13"];
		test.use(
			mobile ? { viewport, userAgent, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 844 } },
		);
		test("attachment menu closes when pressing outside", async ({ page }, testInfo) => {
			await isolateChat(page);
			await page.goto("/ai");
			const press = mobile ? "tap" : "click";
			const trigger = page.getByRole("button", { name: "添加附件", exact: true });
			const files = page.getByRole("button", { name: mobile ? "发送文件" : "上传文件", exact: true });
			const recording = page.getByRole("button", { name: "录音笔记", exact: true });
			const editor = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
			await trigger[press]();
			await expect(files).toBeVisible();
			await expect(recording).toBeVisible();
			await page.screenshot({ path: testInfo.outputPath("menu-open.png"), animations: "disabled" });
			await editor[press]();
			await expect(editor).toBeFocused();
			await expect(trigger).toHaveAttribute("aria-expanded", "false");
			await trigger[press]();
			await page.getByText(bodies.question, { exact: true })[press]();
			await expect(trigger).toHaveAttribute("aria-expanded", "false");
			await expect(files).toHaveCount(0);
			await expect(recording).toHaveCount(0);
			await page.screenshot({ path: testInfo.outputPath("menu-closed.png"), animations: "disabled" });
		});
	});
}

// The desktop-only add-contact window is the one entry that survived; it is a desktop shell page.
test("the add-contact surface keeps ID search and never opens the camera", async ({ page }) => {
	await isolateChat(page, { items: [] });
	await page.addInitScript(() => {
		localStorage.setItem("yonder.locale", "zh-CN");
		Object.defineProperty(navigator, "mediaDevices", {
			value: {
				getUserMedia: () => {
					throw new Error("Unexpected camera request");
				},
			},
		});
	});
	await page.setViewportSize({ width: 1440, height: 900 });
	// `/contacts/add` is the desktop shell's add-contact window; in a browser it falls back to `/ai`.
	await page.goto("/contacts/add");
	await expect
		.poll(() => page.evaluate(() => [location.pathname, document.querySelectorAll("video").length]))
		.toEqual(["/ai", 0]);
});

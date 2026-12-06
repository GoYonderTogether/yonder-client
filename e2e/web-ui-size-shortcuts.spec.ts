import { expect, test } from "@playwright/test";
import { bodies, isolateChat } from "./chat-fixture.ts";

for (const width of [1440, 850]) {
	test(`Command plus/minus changes the saved size on Web at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await isolateChat(page);
		await page.goto("/ai");
		const root = page.locator("html");
		const reply = page.getByText(bodies.question, { exact: true });
		await expect(reply).toBeVisible();
		const fontSize = () => reply.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
		const base = await fontSize();
		const dpr = await page.evaluate(() => window.devicePixelRatio);
		const composer = page.locator(".composer-box").getByRole("textbox");
		await composer.fill("正在编辑的草稿");
		await composer.press("Meta+Equal");
		await expect(root).toHaveAttribute("data-ui-size", "large");
		await expect.poll(fontSize).toBeGreaterThan(base);
		await composer.press("Meta+Shift+Equal");
		await expect(root).toHaveAttribute("data-ui-size", "xlarge");
		const consumed = await page.evaluate(
			() => !window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", metaKey: true, cancelable: true })),
		);
		expect(consumed).toBe(true);
		await expect(root).toHaveAttribute("data-ui-size", "xlarge");
		await expect(composer).toHaveValue("正在编辑的草稿");
		expect(await page.evaluate(() => window.devicePixelRatio)).toBe(dpr);
		await composer.press("Meta+Minus");
		await expect(root).toHaveAttribute("data-ui-size", "large");
		await page.reload();
		await expect(root).toHaveAttribute("data-ui-size", "large");
		await page.goto("/me/general");
		await expect(page.getByRole("radio", { name: "大", exact: true })).toBeChecked();
		await page.keyboard.press("Meta+Minus");
		await expect(page.getByRole("radio", { name: "中", exact: true })).toBeChecked();
		await page.keyboard.press("Meta+Minus");
		await page.keyboard.press("Meta+Minus");
		await page.keyboard.press("Meta+Minus");
		await expect(page.getByRole("radio", { name: "最小", exact: true })).toBeChecked();
		const unhandled = await page.evaluate(() =>
			[
				{ key: "=", ctrlKey: true },
				{ key: "=", metaKey: true, altKey: true },
				{ key: "=", metaKey: true, isComposing: true },
				{ key: "0", metaKey: true },
			].every((options) => window.dispatchEvent(new KeyboardEvent("keydown", { ...options, cancelable: true }))),
		);
		expect(unhandled).toBe(true);
		if (width === 1440) {
			await page.keyboard.press("Meta+Equal");
			await page.keyboard.press("Meta+Equal");
			await page.keyboard.press("Meta+Equal");
			await expect(page.getByRole("radio", { name: "大", exact: true })).toBeChecked();
			await page.screenshot({ path: info.outputPath("web-shortcuts-settings.png"), animations: "disabled" });
		}
	});
}

test("the top-right size capsule updates, resets to 100%, and hides three seconds after the last action", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await isolateChat(page);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/me/general");
	const medium = page.getByRole("radio", { name: "中", exact: true });
	await expect(medium).toBeChecked();
	const capsule = page.locator("[data-web-ui-size-notice]");
	await expect(capsule).toHaveCount(0);
	const start = new Date("2026-12-06T12:00:00Z");
	await page.clock.install({ time: start });
	await page.clock.pauseAt(new Date(start.getTime() + 1000));
	await page.keyboard.press("Meta+Equal");
	await expect(capsule.getByRole("status")).toHaveText("109%");
	const bounds = await capsule.boundingBox();
	if (!bounds) throw new Error("The size notice should be visible");
	expect(bounds.y).toBeLessThan(32);
	expect(1440 - bounds.x - bounds.width).toBeLessThan(32);
	await page.clock.runFor(2900);
	await expect(capsule).toBeVisible();
	await capsule.getByRole("button", { name: "放大界面" }).click();
	await expect(capsule.getByRole("status")).toHaveText("118%");
	await expect(capsule.getByRole("button", { name: "放大界面" })).toBeDisabled();
	await page.clock.runFor(2999);
	await expect(capsule).toBeVisible();
	await page.clock.runFor(1);
	await expect(capsule).toHaveCount(0);

	await page.keyboard.press("Meta+Minus");
	await expect(capsule.getByRole("status")).toHaveText("109%");
	await capsule.getByRole("button", { name: "缩小界面" }).click();
	await expect(capsule.getByRole("status")).toHaveText("100%");
	await expect(medium).toBeChecked();
	await expect(capsule.getByRole("button", { name: "重置" })).toBeDisabled();
	await page.keyboard.press("Meta+Equal");
	await expect(capsule.getByRole("status")).toHaveText("109%");
	await page.screenshot({ path: info.outputPath("yonder-size-notice.png"), animations: "disabled" });
	await capsule.getByRole("button", { name: "重置" }).click();
	await expect(capsule.getByRole("status")).toHaveText("100%");
	await expect(medium).toBeChecked();
	await page.clock.runFor(3000);
	await expect(capsule).toHaveCount(0);
});

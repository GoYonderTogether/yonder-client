import { expect, test } from "@playwright/test";
import { bodies, isolateChat } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";

for (const width of [1440, 850]) {
	test(`Command plus/minus changes the saved desktop percentage at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await isolateChat(page);
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/ai");
		const root = page.locator("html");
		const ratio = () => root.evaluate((node) => node.style.getPropertyValue("--web-ui-size-ratio"));
		const reply = page.getByText(bodies.question, { exact: true });
		await expect(reply).toBeVisible();
		const fontSize = () => reply.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
		const base = await fontSize();
		const dpr = await page.evaluate(() => window.devicePixelRatio);
		const composer = page.locator(".composer-box").getByRole("textbox");
		await composer.fill("正在编辑的草稿");
		if (width === 1440) await page.screenshot({ path: info.outputPath("zoom-100.png"), animations: "disabled" });
		await composer.press("Meta+Equal");
		await expect.poll(ratio).toBe("1.05");
		expect(await fontSize()).toBeCloseTo(base * 1.05, 2);
		const capsule = page.locator("[data-web-ui-size-notice]");
		await expect(capsule.getByRole("status")).toHaveText("105%");
		if (width === 1440) await page.screenshot({ path: info.outputPath("zoom-105.png"), animations: "disabled" });
		await composer.press("Meta+Shift+Equal");
		await expect(capsule.getByRole("status")).toHaveText("110%");
		if (width === 1440) await page.screenshot({ path: info.outputPath("zoom-110.png"), animations: "disabled" });
		await composer.press("Meta+Equal");
		await expect(capsule.getByRole("status")).toHaveText("115%");
		await composer.press("Meta+Equal");
		await expect(capsule.getByRole("status")).toHaveText("120%");
		for (let i = 0; i < 6; i++) await page.keyboard.press("Meta+Equal");
		await expect(capsule.getByRole("status")).toHaveText("150%");
		await expect(capsule.getByRole("button", { name: "放大界面" })).toBeDisabled();
		const consumed = await page.evaluate(
			() => !window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", metaKey: true, cancelable: true })),
		);
		expect(consumed).toBe(true);
		await expect(capsule.getByRole("status")).toHaveText("150%");
		expect(await fontSize()).toBeCloseTo(base * 1.5, 2);
		await expect(composer).toHaveValue("正在编辑的草稿");
		expect(await page.evaluate(() => window.devicePixelRatio)).toBe(dpr);
		expect(await root.evaluate((node) => node.scrollWidth)).toBe(width);
		await page.reload();
		await expect.poll(ratio).toBe("1.5");
		await expect(reply).toBeVisible();
		await page.keyboard.press("Meta+0");
		await expect.poll(ratio).toBe("1");
		expect(await fontSize()).toBeCloseTo(base, 2);
		await page.reload();
		await expect.poll(ratio).toBe("1");
		await expect(capsule).toHaveCount(0);
		await page.goto("/me/general");
		await expect(page.getByRole("radio", { name: "浅色", exact: true })).toBeVisible();
		await expect(page.getByText("界面大小", { exact: true })).toHaveCount(0);
		if (width === 1440) await page.screenshot({ path: info.outputPath("desktop-general.png"), animations: "disabled" });
	});
}

test("macOS shell uses the same percentage controls while keeping the chat draft", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
	});
	await simulateDesktopListHost(page);
	await isolateChat(page);
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	const reply = page.getByText(bodies.question, { exact: true });
	await expect(reply).toBeVisible();
	const fontSize = () => reply.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
	const base = await fontSize();
	const composer = page.locator(".composer-box").getByRole("textbox");
	await composer.fill("正在编辑的草稿");
	const capsule = page.locator("[data-web-ui-size-notice]");
	await expect(capsule).toHaveCount(0);
	const start = new Date("2026-12-06T12:00:00Z");
	await page.clock.install({ time: start });
	await page.clock.pauseAt(new Date(start.getTime() + 1000));
	await composer.press("Meta+Equal");
	await expect(capsule.getByRole("status")).toHaveText("105%");
	expect(await fontSize()).toBeCloseTo(base * 1.05, 2);
	await composer.press("Meta+Shift+Equal");
	await expect(capsule.getByRole("status")).toHaveText("110%");
	await page.screenshot({ path: info.outputPath("mac-shell-zoom-110.png"), animations: "disabled" });
	await composer.press("Meta+Minus");
	await expect(capsule.getByRole("status")).toHaveText("105%");
	expect(await fontSize()).toBeCloseTo(base * 1.05, 2);
	await expect(composer).toHaveValue("正在编辑的草稿");
	await page.clock.runFor(2999);
	await expect(capsule).toBeVisible();
	await page.clock.runFor(1);
	await expect(capsule).toHaveCount(0);
	await page.clock.resume();
	await page.reload();
	await expect(reply).toBeVisible();
	expect(await fontSize()).toBeCloseTo(base * 1.05, 2);
	await expect(capsule).toHaveCount(0);
});

test("the capsule uses 5% steps and hides three seconds after the last action", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await isolateChat(page);
	await page.goto("/ai");
	const capsule = page.locator("[data-web-ui-size-notice]");
	await expect(capsule).toHaveCount(0);
	const start = new Date("2026-12-06T12:00:00Z");
	await page.clock.install({ time: start });
	await page.clock.pauseAt(new Date(start.getTime() + 1000));
	await page.keyboard.press("Meta+Equal");
	await expect(capsule.getByRole("status")).toHaveText("105%");
	const bounds = await capsule.boundingBox();
	if (!bounds) throw new Error("The size notice should be visible");
	expect(bounds.y).toBeLessThan(32);
	expect(1440 - bounds.x - bounds.width).toBeLessThan(32);
	await page.clock.runFor(2900);
	await expect(capsule).toBeVisible();
	await capsule.getByRole("button", { name: "放大界面" }).click();
	await expect(capsule.getByRole("status")).toHaveText("110%");
	await page.clock.runFor(2999);
	await expect(capsule).toBeVisible();
	await page.clock.runFor(1);
	await expect(capsule).toHaveCount(0);
	await page.keyboard.press("Meta+Minus");
	await expect(capsule.getByRole("status")).toHaveText("105%");
	await capsule.getByRole("button", { name: "重置" }).click();
	await expect(capsule.getByRole("status")).toHaveText("100%");
	await expect(capsule.getByRole("button", { name: "重置" })).toBeDisabled();
	for (const n of [95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 50]) {
		await page.keyboard.press("Meta+Minus");
		await expect(capsule.getByRole("status")).toHaveText(`${n}%`);
	}
	await expect(capsule.getByRole("button", { name: "缩小界面" })).toBeDisabled();

	const unhandled = await page.evaluate(() =>
		[
			{ key: "0", metaKey: true, shiftKey: true },
			{ key: "0", metaKey: true, altKey: true },
			{ key: "=", ctrlKey: true },
			{ key: "=", metaKey: true, altKey: true },
			{ key: "=", metaKey: true, isComposing: true },
		].every((options) => window.dispatchEvent(new KeyboardEvent("keydown", { ...options, cancelable: true }))),
	);
	expect(unhandled).toBe(true);
	await expect(page.getByText(bodies.question, { exact: true })).toBeVisible();
	await expect(capsule.getByRole("status")).toHaveText("50%");
	await page.clock.runFor(3000);
	await expect(capsule).toHaveCount(0);
});

import { devices, expect, type Locator, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({ ...phone, serviceWorkers: "block" });

const center = (button: Locator) =>
	button.evaluate((node) => {
		const { x, y, width, height } = node.getBoundingClientRect();
		return { x: x + width / 2, y: y + height / 2, width, height };
	});

type Box = Awaited<ReturnType<typeof center>>;

const expectAligned = (target: Locator, box: Box) =>
	expect
		.poll(() => center(target))
		.toEqual({
			x: expect.closeTo(box.x, 1),
			y: expect.closeTo(box.y, 1),
			width: expect.closeTo(box.width, 1),
			height: expect.closeTo(box.height, 1),
		});

const growth = async (lens: Locator, box: Box) => {
	const { width, height } = await center(lens);
	return Math.min(width - box.width, height - box.height);
};

for (const reducedMotion of ["no-preference", "reduce"] as const) {
	test.describe(reducedMotion, () => {
		test.use({ reducedMotion });

		test("the lens follows outside the bar and settles over the same icon", async ({ page }) => {
			await isolateChat(page);
			await page.goto("/ai");
			const bar = page.getByRole("navigation", { name: "主导航" });
			const lens = bar.locator("[data-liquid-lens]");
			await expect(lens).toBeVisible();
			const ai = await center(bar.getByRole("button", { name: "聊天", exact: true }));
			const tab = bar.getByRole("button", { name: "时间线", exact: true });
			const memory = await center(tab);
			await expect(bar.locator("[data-liquid-glass]")).toHaveCount(0);
			await expect(bar).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			await expect(bar).toHaveCSS("background-image", "none");
			await expect(bar).toHaveCSS("box-shadow", "none");
			await expect(bar).toHaveCSS("border-width", "0px");
			await expect(bar).toHaveCSS("backdrop-filter", "none");
			await expect(lens).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			await expectAligned(lens, ai);
			await page.mouse.move(ai.x, ai.y);
			await page.mouse.down();
			await expect(bar).toHaveAttribute("data-lifted");
			await expect(lens).toHaveCSS("backdrop-filter", /^blur\(/);
			if (reducedMotion === "no-preference") {
				await expect.poll(() => growth(lens, ai)).toBeGreaterThan(1);
				// Hold beyond the tap pulse: both dimensions must remain lifted until release.
				await page.waitForTimeout(550);
				expect(await growth(lens, ai)).toBeGreaterThan(1);
			} else await expectAligned(lens, ai);
			const icon = lens
				.locator("[data-liquid-layer]")
				.filter({ hasText: /^时间线$/ })
				.locator("svg");
			await expect(icon).toBeVisible();
			const base = await center(tab.locator("svg"));
			const halfway = Math.round((ai.x + memory.x) / 2);
			await page.mouse.move(halfway, ai.y, { steps: 3 });
			await expect.poll(async () => Math.abs((await center(lens)).x - halfway)).toBeLessThan(1);
			await expect(bar.locator("[data-liquid-track]")).toHaveCSS("mask-image", "none");
			await expectAligned(icon, base);
			await page.mouse.move(memory.x, memory.y - 140, { steps: 6 });
			await expect(page).toHaveURL(/\/memory$/);
			await expect(bar).toHaveAttribute("data-lifted");
			// A captured pointer can round to a whole CSS pixel. Only release snaps to the exact cell.
			await expect.poll(async () => Math.abs((await center(lens)).x - memory.x)).toBeLessThan(1);
			if (reducedMotion === "reduce") {
				const held = await center(lens);
				expect(held.width).toBeCloseTo(memory.width, 1);
				expect(held.height).toBeCloseTo(memory.height, 1);
			} else expect(await growth(lens, memory)).toBeGreaterThan(1);
			await page.mouse.up();
			await expect(bar).not.toHaveAttribute("data-lifted");
			await expectAligned(lens, memory);
			await expectAligned(icon, base);
		});
	});
}

test("accessible glass stays legible on a cancelled touch and accepts the next tap", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "Touch cancellation and transparency emulation use CDP");
	await isolateChat(page);
	await page.goto("/ai");
	const bar = page.getByRole("navigation", { name: "主导航" });
	const memory = bar.getByRole("button", { name: "时间线", exact: true });
	const lens = bar.locator("[data-liquid-lens]");
	const ai = await center(bar.getByRole("button", { name: "聊天", exact: true }));
	const cdp = await page.context().newCDPSession(page);
	const { x, y } = await center(memory);
	for (const [name, value] of [
		["prefers-contrast", "more"],
		["prefers-reduced-transparency", "reduce"],
		["forced-colors", "active"],
	] as const) {
		await cdp.send("Emulation.setEmulatedMedia", { features: [{ name, value }] });
		expect(await page.evaluate((query) => matchMedia(query).matches, `(${name}: ${value})`)).toBe(true);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
		await expect(bar).toHaveAttribute("data-lifted");
		await expect.poll(() => growth(lens, ai)).toBeGreaterThan(1);
		await expect(lens).toHaveCSS("backdrop-filter", "none");
		await expect(lens).not.toHaveCSS("outline-style", "none");
		await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
		await expect(bar).not.toHaveAttribute("data-lifted");
		await expect(page).toHaveURL(/\/ai$/);
		await expectAligned(lens, ai);
	}
	await cdp.send("Emulation.setEmulatedMedia", { features: [] });
	await Promise.all([
		page.touchscreen.tap(x, y),
		expect.poll(() => growth(lens, ai), { intervals: [16, 16, 32] }).toBeGreaterThan(1),
	]);
	await expectAligned(lens, await center(memory));
	await expect(page).toHaveURL(/\/memory$/);
});

import { expect, test } from "@playwright/test";

test.use({ locale: "zh-CN", reducedMotion: "reduce" });

for (const [device, width, height] of [
	["desktop", 1440, 900],
	["phone", 390, 844],
] as const) {
	test(`the ${device} timeline follows the day and opens the original photos and messages`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
		await page.goto("/");
		const slider = page.getByRole("slider", { name: "拖动时间，查看对应记忆" });
		const timeline = page.locator(`#demo .${device} .screen`);
		for (const [key, time, part] of [
			["End", "18:16", "dusk"],
			["Home", "08:20", "morning"],
		] as const) {
			await slider.press(key);
			await expect(page.locator(".daylight time")).toHaveText(time);
			await expect(page.locator("#demo .status b")).toHaveText(time);
			await expect(timeline).toHaveAttribute("data-seek", part);
		}
		await page.locator("#story .snapshot").first().click();
		await expect(page.locator(".photo-viewer")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator(".photo-viewer")).toHaveCount(0);
		const notices = page.locator(".notices .notice");
		await expect(notices).toHaveCount(4);
		for (const notice of await notices.all()) {
			const original = await notice.locator("span span").last().textContent();
			if (!original) throw new Error("Missing message in the notification");
			await notice.click();
			const drawer = page.locator(".tl-drawer-lines");
			await expect(drawer.locator('[aria-current="true"] [data-selectable]')).toHaveText(original);
			const avatars = drawer.locator(".tl-line-avatar img:not(.tl-line-badge img)");
			await expect(avatars).toHaveCount(3);
			for (const avatar of await avatars.all()) {
				await expect.poll(() => avatar.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
			}
			await page.keyboard.press("Escape");
			await expect(drawer).toHaveCount(0);
		}
	});
}

test("a navigation click before the app loads reaches its section after startup", async ({ page }) => {
	await page.setViewportSize({ width: 1333, height: 900 });
	let resume = () => {};
	const blocked = new Promise<void>((resolve) => {
		resume = resolve;
	});
	await page.route("**/assets/*.js", async (route) => {
		await blocked;
		await route.continue();
	});
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	try {
		await page.goto("/", { waitUntil: "commit" });
		await page.locator('[data-landing-intro] nav a[href="#sources"]').click();
		await expect(page).toHaveURL(/\/#sources$/);
		await expect(page.locator("#sources")).toHaveCount(0);
	} finally {
		resume();
	}
	await expect(page.locator("#sources h2")).toBeInViewport({ ratio: 1 });
	await expect(page).toHaveURL(/\/#sources$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.locator(".lp-hero h1")).toBeInViewport({ ratio: 1 });
});

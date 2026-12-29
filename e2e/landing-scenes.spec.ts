import { expect, test } from "@playwright/test";

test.use({ locale: "zh-CN", reducedMotion: "reduce" });

for (const [device, width, height] of [
	["desktop", 1440, 900],
	["phone", 390, 844],
] as const) {
	test(`the ${device} timeline follows the day and opens the original photos and messages`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await page.emulateMedia({ colorScheme: "dark" });
		await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
		await page.goto("/");
		const slider = page.getByRole("slider", { name: "拖动时间，查看对应记忆" });
		const timeline = page.locator(`#demo .${device} .screen`);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(timeline.getByText("第一页就写妈妈最爱的开心果冰淇淋吧。")).toHaveCSS(
			"color",
			"rgba(28, 31, 35, 0.8)",
		);
		await expect(page.locator("#demo .phone-tasks")).toHaveCSS("color", "rgba(28, 31, 35, 0.8)");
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

test("a recording becomes a draft and a message the user can share", async ({ page }) => {
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	const quote = page.locator(".phone .screen").getByText("第一页就写妈妈最爱的开心果冰淇淋吧。");
	await expect(quote).toBeInViewport({ ratio: 1 });
	expect(await quote.evaluate((node) => node.scrollHeight === node.clientHeight)).toBe(true);
	const story = page.locator("#story");
	const next = story.locator(".next");
	await story.locator(".note").click();
	await expect(page.locator(".tl-drawer-lines")).toContainText("周一带张样稿");
	await page.keyboard.press("Escape");
	await next.click();
	await expect(story.locator(".paper")).toContainText("开心果冰淇淋");
	await expect(story.locator(".paper")).toContainText("番茄面");
	await story.getByRole("button", { name: "看初稿" }).click();
	await expect(story.locator(".paper")).toContainText("旅行食谱 · 第一页初稿");
	await next.click();
	await expect(story.locator(".paper")).toContainText("给陈屿的消息草稿");
	await next.click();
	await expect(story.locator(".note")).toBeVisible();
	const examples = page.locator(".examples");
	await expect(examples.locator(".steps button")).toHaveCount(5);
	for (const [role, reply] of [
		["创业者", "上周你想加个搜索框"],
		["投资人", "试用客户"],
		["销售", "交接样表"],
		["教授", "两版草稿"],
		["企业主", "周五收货"],
	] as const) {
		await examples.getByRole("button", { name: new RegExp(role) }).click();
		await expect(examples.locator(".example-answer")).toContainText(reply);
	}
});

test("a mobile example reveals an offscreen answer without moving one already in view", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
	await page.goto("/");
	const owner = page.getByRole("button", { name: /企业主 ·/ });
	const answer = page.locator(".example-answer");
	await owner.evaluate((node) => node.scrollIntoView({ block: "end", behavior: "instant" }));
	await expect(answer).not.toBeInViewport();
	await owner.click();
	await expect(answer).toContainText("周五收货");
	await expect(answer.locator("p")).toBeInViewport({ ratio: 1 });
	const offset = await page.evaluate(() => window.scrollY);
	const professor = page.getByRole("button", { name: /教授 ·/ });
	await professor.press("Enter");
	await expect(answer).toContainText("两版草稿");
	await expect(professor).toBeFocused();
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
	expect(await page.evaluate(() => window.scrollY)).toBe(offset);
});

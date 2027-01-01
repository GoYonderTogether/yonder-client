import { devices, expect, type Page, test } from "@playwright/test";
import { quota } from "./fixtures/quota.ts";

async function isolate(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	const member = {
		id: "settings-person",
		kind: "person",
		handle: "settingstest",
		displayName: "设置检查",
		avatarUrl: null,
		bio: null,
		createdAt: "2026-11-15T00:00:00Z",
		version: 1,
	};
	const bot = { ...member, id: "settings-bot", kind: "bot", handle: "settingsbot", displayName: "Bot" };
	await page.route("**/v1/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		const json =
			path === "/v1/auth/refresh"
				? { accessToken: "isolated-settings-test" }
				: path === "/v1/me"
					? { member, bot, hasPassword: true, signInMethods: [], settings: { locale: "zh-CN", theme: "light" } }
					: path === "/v1/providers"
						? {
								items: [],
								platformModels: [
									{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true },
									{ id: "mdl-deepseek", name: "DeepSeek-V4.1-Flash-1017", enabled: true, isDefault: false },
								],
							}
						: path === "/v1/quota"
							? quota
							: path === "/v1/health"
								? { ok: true, version: "isolated-settings-test" }
								: { items: [], hasMore: false, nextCursor: null };
		await route.fulfill({ json });
	});
	await page.routeWebSocket("**/v1/realtime*", (socket) => socket.onMessage(() => undefined));
}

async function openPhoneMe(page: Page) {
	await page.getByRole("button", { name: "设置", exact: true }).click();
	return page.getByRole("dialog", { name: "我", exact: true });
}

test("messages notifications have a separate settings page", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await isolate(page);
	await page.goto("/me/general");
	const row = page.getByRole("navigation", { name: "我", exact: true }).getByRole("button", { name: "消息通知" });
	await expect(row).toBeVisible();
	await expect(page.getByRole("switch", { name: /允许通知/ })).toHaveCount(0);
	await row.click();
	await expect(page).toHaveURL(/\/me\/notifications$/);
	await expect(page.getByRole("heading", { name: "消息通知", exact: true })).toHaveCount(1);
	await expect(page.getByRole("switch", { name: /允许通知/ })).toBeVisible();
	await expect(row).toHaveAttribute("aria-current", "page");
	await page.screenshot({ path: testInfo.outputPath("notification-settings.png") });
});

test("wide desktop settings use grouped navigation and only deeper pages show Back", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await isolate(page);
	await page.goto("/me/models");
	const sidebar = page.getByRole("navigation", { name: "我", exact: true });
	const models = sidebar.getByRole("button", { name: "模型与服务", exact: true });
	await expect(models).toHaveAttribute("aria-current", "page");
	await expect(sidebar.getByRole("heading", { name: "我的助理" })).toBeVisible();
	expect((await models.boundingBox())?.height).toBeCloseTo(35.2, 1);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	const selectedColor = await models.evaluate((element) => getComputedStyle(element).backgroundColor);
	await models.hover();
	await expect.poll(() => models.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(selectedColor);
	await sidebar.getByRole("button", { name: "会员与点数", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/quota$/);
	await models.focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/me\/models$/);
	await expect(page.getByRole("button", { name: /^全局默认模型/ })).toBeVisible();
	await expect(page.getByRole("radio")).toHaveCount(0);
	const settingsSidebar = page.locator("[data-settings-sidebar]");
	await expect(settingsSidebar.getByRole("button", { name: "收起列表", exact: true })).toBeVisible();
	await expect(settingsSidebar.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
	await expect(
		page.getByRole("dialog", { name: "我", exact: true }).getByRole("button", { name: "关闭", exact: true }),
	).toBeVisible();
	await settingsSidebar.getByRole("button", { name: "收起列表", exact: true }).click();
	await expect(settingsSidebar).toBeHidden();
	await expect(page.getByRole("button", { name: "显示列表", exact: true })).toBeVisible();
	await expect(
		page.getByRole("dialog", { name: "我", exact: true }).getByRole("button", { name: "关闭", exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "显示列表", exact: true }).click();
	await expect(settingsSidebar).toBeVisible();
	await page.mouse.move(1200, 850);
	await page.screenshot({ path: testInfo.outputPath("desktop-settings-list.png"), fullPage: true });

	await page.getByRole("button", { name: "我的供应商与设备", exact: true }).click();
	await page.getByRole("button", { name: "添加供应商", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/models\/suppliers\/add$/);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(1);
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/models$/);
	await sidebar.getByRole("button", { name: "账号与安全", exact: true }).click();
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: /^修改密码/ }).click();
	await expect(page).toHaveURL(/\/me\/account\/password$/);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(1);
	await page.screenshot({ path: testInfo.outputPath("desktop-settings-detail.png"), fullPage: true });
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/account$/);
	await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
});

test("narrow desktop uses the phone-style settings list and Back at both levels", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await isolate(page);
	await page.goto("/ai");
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "compact");
	await page.getByRole("button", { name: "设置", exact: true }).click();
	const back = page.getByRole("button", { name: "返回", exact: true });
	const close = page.getByRole("button", { name: "关闭", exact: true });
	const models = page.getByRole("button", { name: "模型与服务", exact: true });
	await expect(page.getByRole("dialog", { name: "我", exact: true }).locator("[data-shell-topbar]")).toHaveText("设置");
	// The list enters from the left and leaves to the left: a round close, never a back arrow.
	await expect(close).toBeVisible();
	await expect(back).toHaveCount(0);
	await expect(models).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("narrow-desktop-settings-list.png"), fullPage: true });
	await models.click();
	await expect(page).toHaveURL(/\/me\/models$/);
	// The pushed page covers the directory, which leaves the accessibility tree; only then is the
	// one visible Back the page's own (the URL changes a render before that happens).
	await expect(models).toHaveCount(0);
	await back.click();
	await expect(page).toHaveURL(/\/me$/);
	await close.click();
	await expect(page).toHaveURL(/\/ai$/);
});

test.describe("phone settings", () => {
	test.use({
		userAgent: devices["iPhone 15"].userAgent,
		viewport: devices["iPhone 15"].viewport,
		isMobile: true,
		hasTouch: true,
	});
	for (const native of [false, true]) {
		test(`phone settings show title and close above the profile row (${native ? "simulated native" : "mobile web"})`, async ({
			page,
		}, testInfo) => {
			const safeTop = native ? 59 : 0;
			const safeRight = native ? 12 : 0;
			if (native) {
				await page.addInitScript(
					({ safeTop, safeRight }) => {
						const observer = new MutationObserver(() => {
							const root = document.documentElement;
							if (!root) return;
							root.dataset.nativeMobile = "true";
							root.style.setProperty("--native-safe-area-inset-top", `${safeTop}px`);
							root.style.setProperty("--native-safe-area-inset-right", `${safeRight}px`);
							observer.disconnect();
						});
						observer.observe(document, { childList: true, subtree: true });
					},
					{ safeTop, safeRight },
				);
			}
			await isolate(page);
			await page.goto("/ai");
			const dialog = await openPhoneMe(page);
			await expect(dialog).toHaveAttribute("aria-modal", "true");
			await expect(dialog.locator("[data-shell-topbar]")).toHaveText("设置");
			await expect(dialog.getByText("我", { exact: true })).toHaveCount(0);
			const close = dialog.getByRole("button", { name: "关闭", exact: true });
			const card = dialog.getByRole("button", { name: "编辑资料", exact: true });
			await expect(card.getByText("设置检查", { exact: true })).toBeVisible();
			await expect(dialog.getByText("settingstest")).toHaveCount(0);
			const [closeBox, cardBox] = await Promise.all([close.boundingBox(), card.boundingBox()]);
			if (!closeBox || !cardBox) throw new Error("Expected a visible close control and name card");
			expect(closeBox.y).toBeGreaterThan(safeTop);
			expect(closeBox.x).toBeGreaterThan(devices["iPhone 15"].viewport.width / 2);
			expect(closeBox.x + closeBox.width).toBeLessThan(devices["iPhone 15"].viewport.width - safeRight);
			expect(closeBox.height).toBe(closeBox.width);
			expect(cardBox.y).toBeGreaterThan(closeBox.y + closeBox.height);
			expect(cardBox.height).toBeLessThan(100);
			await expect(dialog.getByRole("button", { name: /^邀请好友/ })).toHaveCount(1);
			await expect(dialog.locator("[data-bot-switcher]")).toHaveCount(0);
			const appearance = await close.evaluate((element) => {
				const style = getComputedStyle(element);
				return { radius: parseFloat(style.borderTopLeftRadius), filled: style.backgroundColor !== "rgba(0, 0, 0, 0)" };
			});
			expect(appearance.radius).toBeGreaterThanOrEqual(closeBox.width / 2);
			expect(appearance.filled).toBe(true);
			await page.screenshot({
				path: testInfo.outputPath(`me-${native ? "native-insets" : "phone-web"}.png`),
				animations: "disabled",
			});
			await close.click();
			await expect(page).toHaveURL(/\/ai$/);
			await expect(dialog).toHaveCount(0);
			await openPhoneMe(page);
			await expect(dialog).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/ai$/);
			await expect(dialog).toHaveCount(0);
		});
	}

	test("one tap below the account opens the invitation card", async ({ page }, testInfo) => {
		await isolate(page);
		await page.setViewportSize({ width: 402, height: 840 });
		await page.route("**/v1/invite", (route) =>
			route.fulfill({
				json: {
					code: "K7M2QX9PAD",
					link: "https://yonder.example/i/K7M2QX9PAD",
					stats: { invitedCount: 2, grantedTotal: 20000000 },
					activation: { limit: 5, used: 2, remaining: 3 },
					rewardRule: { newUserGets: 10000000, inviterGets: 10000000, maxInvites: null },
				},
			}),
		);
		await page.goto("/me");
		const entry = page.getByRole("button", { name: /^邀请好友/ });
		await expect(entry).toContainText("10M");
		await expect(page.getByRole("button", { name: "账号与安全" }).locator("xpath=ancestor::section[1]")).toContainText(
			"邀请好友",
		);
		await page.screenshot({ path: testInfo.outputPath("entry.png"), animations: "disabled" });
		await entry.click();
		await expect(page).toHaveURL(/\/me\/invite$/);
		await expect(page.getByRole("img", { name: "分享卡片" })).toBeVisible();
		await expect(page.getByRole("button", { name: "复制邀请码" })).toBeInViewport();
		await expect(page.getByText("还可邀请 3 人")).toBeVisible();
		await page.screenshot({ path: testInfo.outputPath("invite.png"), animations: "disabled" });
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/me$/);
	});

	test("keeps all settings directly accessible and root/section Back on an actual phone user agent", async ({
		page,
	}, testInfo) => {
		await isolate(page);
		await page.goto("/me");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
		const models = page.getByRole("button", { name: "模型与服务", exact: true });
		await expect(models).toBeVisible();
		await expect(page.getByRole("button", { name: "关闭", exact: true })).toHaveCount(1);
		await expect(page.getByRole("button", { name: "返回", exact: true })).toHaveCount(0);
		await page.screenshot({ path: testInfo.outputPath("mobile-settings-list.png"), fullPage: true });
		await models.click();
		await expect(page).toHaveURL(/\/me\/models$/);
		await page.getByRole("button", { name: /^全局默认模型/ }).click();
		await expect(page.getByText(/DeepSeek-V4.1-Flash-1017|glm-5.3-flash/)).toHaveCount(0);
		await expect(page.getByRole("radio", { name: "小未智能调度", exact: true })).toBeChecked();
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/models$/);
		const modelHome = page.locator('[data-page-layer="/me/models"]');
		await modelHome.getByRole("button", { name: "返回", exact: true }).click();
		await expect(page).toHaveURL(/\/me$/);
		await page.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(page).toHaveURL(/\/ai$/);
	});
});

for (const width of [1280, 820, 390]) {
	test(`desktop settings enter and restore focus at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await isolate(page);
		await page.goto("/tasks");
		const avatar = page.getByRole("button", { name: "设置", exact: true });
		const settings = page.getByRole("button", { name: "设置", exact: true });
		const rail = page.locator('nav[aria-label="主导航"]');
		const dialog = page.getByRole("dialog", { name: "我", exact: true });
		const backdrop = page.locator("[data-overlay-backdrop]");
		for (const entry of [avatar, settings]) {
			await expect(rail).toBeVisible();
			await entry.click();
			await expect(dialog).toBeFocused();
			await expect(dialog).toHaveAttribute("aria-modal", "true");
			await expect(rail.locator("..")).toHaveAttribute("inert", "");
			const box = await dialog.boundingBox();
			if (!box) throw new Error("Expected a visible settings surface");
			if (width === 1280) {
				await expect(rail).toBeVisible();
				expect(box.x).toBeGreaterThan(0);
				expect(box.y).toBeGreaterThan(0);
				expect(box.x * 2 + box.width).toBeCloseTo(width, 0);
				expect(box.y * 2 + box.height).toBeCloseTo(900, 0);
				await page.mouse.click(box.x + box.width / 2, box.y + 4);
				await expect(dialog).toBeVisible();
				await backdrop.click({ position: { x: 5, y: 100 } });
			} else {
				await expect(rail).toBeHidden();
				await expect(backdrop).toHaveCount(0);
				expect(box).toEqual({ x: 0, y: 0, width, height: 900 });
				await dialog.getByRole("button", { name: "关闭", exact: true }).click();
			}
			await expect(page).toHaveURL(/\/tasks$/);
			await expect(dialog).toHaveCount(0);
			await expect(entry).toBeFocused();
		}
	});
}

test("mobile chat exposes a single settings button", async ({ browser }) => {
	const context = await browser.newContext({ ...devices["iPhone 13"] });
	const page = await context.newPage();
	await isolate(page);
	await page.goto("/ai");
	await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
	await expect(page.getByRole("button", { name: "设置", exact: true })).toHaveCount(1);
	await context.close();
});

test("Devices returns to the account shortcut, but a direct link returns to Settings", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await isolate(page);
	await page.goto("/me/account");
	await page.getByRole("button", { name: "查看设备" }).click();
	await expect(page).toHaveURL(/\/me\/devices$/);
	await page.getByRole("button", { name: "返回", exact: true }).last().click();
	await expect(page).toHaveURL(/\/me\/account$/);
	await page.goto("/me/devices");
	await page.getByRole("button", { name: "返回", exact: true }).last().click();
	await expect(page).toHaveURL(/\/me$/);
});

for (const mobile of [true, false])
	test(`wallet and membership share one settings page (mobile=${mobile})`, async ({ page }, testInfo) => {
		await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1360, height: 920 });
		await isolate(page);
		await page.route("**/v1/quota", (route) =>
			route.fulfill({
				json: {
					...quota,
					resetCards: {
						items: ["signup", "weekly"].map((source) => ({
							source,
							id: source,
							points: 100,
							expiresAt: "2099-01-01T00:00:00Z",
						})),
						dailyLimit: 3,
						usedToday: 0,
						canUse: true,
					},
					pools: { ...quota.pools, main: { ...quota.pools.main, used: 3_500_000, daily: { remaining: 0 } } },
					membership: {
						checkout: "preview",
						plans: [
							{ id: "free", dailyPoints: 300, monthlyPoints: 0 },
							{ id: "plus", dailyPoints: 330, monthlyPoints: 1000 },
						],
						packs: [],
						wallet: {
							tier: "free",
							membership: 0,
							purchased: 100.1234,
							gift: 0,
							expiresAt: null,
							daily: { granted: 300, remaining: 0, resetsAt: "2026-12-29T20:30:00Z" },
						},
					},
				},
			}),
		);
		await page.route("**/v1/usage/runs**", (route) =>
			route.fulfill({
				json: {
					items: Array.from({ length: 18 }, (_, i) => ({
						id: `run-${i}`,
						at: new Date(Date.UTC(2026, 11, 31, 9, 8 - i)).toISOString(),
						title: ["定时任务", "录音笔记", "后台处理", "会议纪要", "Yonder"][i % 5],
						purpose: "chat",
						pool: "main",
						cost: 16311,
						points: [1.6311, 3.2822, 9.9195, 1.3258, 0.3628][i % 5],
						ok: true,
					})),
					hasMore: false,
				},
			}),
		);
		await page.route("**/v1/quota/ledger**", (route) =>
			route.fulfill({
				json: {
					items: [
						{
							id: "daily",
							at: "2026-12-31T09:06:30Z",
							kind: "grant_monthly",
							dailyPeriod: "2026-12-31",
							amount: 3000000,
							pool: "main",
						},
					],
					hasMore: false,
				},
			}),
		);
		await page.goto("/me");
		if (mobile)
			await page.evaluate(() => {
				document.documentElement.dataset.nativeMobile = "true";
				document.documentElement.style.setProperty("--native-safe-area-inset-top", "47px");
			});
		const balance = page.getByRole("button", { name: /会员与点数.*免费版/ });
		await expect(balance.getByRole("progressbar")).toHaveCount(0);
		await expect(balance.getByRole("meter")).toHaveCount(0);
		await balance.click();
		const panel = page.locator(".wallet-panel");
		await expect(panel).toBeVisible();
		const meter = panel.getByRole("meter", { name: "每日赠送剩余点数" });
		await expect(meter).toBeVisible();
		await expect(meter).toHaveAttribute("value", "0");
		await expect(meter).toHaveAttribute("max", "300");
		await expect(panel.getByText("04:30 补足")).toBeVisible();
		await expect(panel.getByText("已用完")).toBeVisible();
		await expect(panel.locator("button.wallet-fund-row").first()).toHaveAccessibleName(/充值余额/);
		const offsets = await panel.evaluate((node) => {
			const rect = node.getBoundingClientRect();
			function field(selector: string) {
				const item = node.querySelector(selector);
				if (!item) throw Error(selector);
				return item;
			}
			const box = (selector: string) => field(selector).getBoundingClientRect();
			const number = box(".wallet-sum strong"),
				unit = box(".wallet-sum span");
			return {
				center: Math.abs((number.left + unit.right - rect.left - rect.right) / 2),
				label: Math.abs(box(".wallet-balance > span").left - box(".wallet-fund-row span").left),
				meter: Math.abs(box(".wallet-meter").width - box(".wallet-fund-row").width),
				refill: getComputedStyle(field(".wallet-balance small")).textAlign,
			};
		});
		expect(offsets.center).toBeLessThan(1);
		expect(offsets.label).toBeLessThan(1);
		expect(offsets.meter).toBeLessThan(1);
		expect(offsets.refill).toBe("center");
		await page.screenshot({ path: testInfo.outputPath("points.png") });
		await expect(panel.locator(".wallet-sum strong")).toHaveText("100.1");
		await page.getByRole("button", { name: /使用记录.*今日已用 350 点/ }).click();
		const history = page.getByRole("dialog", { name: "使用记录" });
		await expect(history.locator("summary").first()).toContainText("-1.6 点");
		await expect(history.locator(".wallet-day")).toHaveCount(mobile ? 0 : 1);
		if (!mobile) await expect(history).toHaveCSS("width", "640px");
		await page.mouse.move(0, 0);
		await page.screenshot({ path: testInfo.outputPath("history.png") });
		if (!mobile) {
			expect((await history.boundingBox())?.height).toBeLessThanOrEqual(512);
			await page.setViewportSize({ width: 820, height: 590 });
			await expect(history).toBeInViewport({ ratio: 0.99 });
			await expect(history.getByRole("radio", { name: "消耗" })).toBeVisible();
			await page.setViewportSize({ width: 1360, height: 920 });
		}
		await history.locator("summary").first().click();
		await expect(history.locator("details[open] p")).toBeVisible();
		await history.locator("summary").last().scrollIntoViewIfNeeded();
		await expect(history.locator("summary").last()).toBeInViewport();
		await history.getByRole("radio", { name: "获得" }).click();
		await expect(history.locator("summary")).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(history).toHaveCount(0);
		await panel.getByRole("button", { name: /重置卡/ }).click();
		const cards = page.getByRole("dialog", { name: "重置卡" });
		await expect(cards).toBeVisible();
		if (!mobile) await expect(cards).toHaveCSS("width", "640px");
		await page.screenshot({ path: testInfo.outputPath("cards.png") });
		await page.keyboard.press("Escape");
		await expect(cards).toHaveCount(0);
		await panel.getByRole("button", { name: /充值余额.*100.1 点/ }).click();
		const dialog = page.getByRole("dialog", { name: "充值点数" });
		await expect(dialog.getByRole("textbox")).toBeVisible();
		await page.screenshot({ path: testInfo.outputPath("topup.png") });
		if (!mobile) await expect(dialog).toHaveCSS("width", "640px");
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		await page.getByRole("button", { name: "会员中心", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/quota$/);
		await expect(page.getByRole("radio", { name: "Plus", checked: true })).toBeVisible();
		await expect(page.getByText("充值余额")).toHaveCount(0);
		if (mobile) await expect(page.locator(".membership-page [data-shell-topbar]")).toHaveCSS("padding-top", "47px");
		await page.getByRole("button", { name: "我的额度", exact: true }).click();
		await expect(panel).toBeVisible();
		const bounds = await panel.boundingBox();
		if (!bounds) throw Error("Missing wallet panel");
		const x = bounds.x + bounds.width * 0.8,
			y = bounds.y + 45;
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x - 185, y, { steps: 8 });
		await page.mouse.up();
		await expect(page.getByRole("button", { name: "会员中心", pressed: true })).toBeVisible();
		await page.mouse.wheel(-120, 0);
		await expect(panel).toBeVisible();
	});

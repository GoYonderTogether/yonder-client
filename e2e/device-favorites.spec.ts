import { expect, test } from "@playwright/test";
import type { DeviceSummary } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const currentWeb: DeviceSummary = {
	id: "dev_this",
	name: "Mac",
	platform: "web",
	current: true,
	status: "online",
	favorite: false,
	lastSeenAt: "2026-12-17T10:00:00Z",
	appVersion: "0.3.0",
};
const mac: DeviceSummary = {
	...currentWeb,
	id: "dev_native",
	name: "Mac",
	remark: "工作电脑",
	platform: "macos",
	current: false,
	status: "offline",
	lastOnlineAt: "2026-12-14T10:00:00Z",
};
const { favorite: _ignoredFavorite, ...legacyMac } = mac;
const legacy: DeviceSummary = {
	...legacyMac,
	id: "dev_old",
	name: "测试手机",
	remark: null,
	lastOnlineAt: null,
	platform: "ios",
};
const browser: DeviceSummary = {
	...currentWeb,
	id: "dev_other_web",
	name: "测试浏览器",
	current: false,
	status: "offline",
	lastOnlineAt: "2026-10-30T10:00:00Z",
};

for (const width of [1180, 390])
	test(`device favorites and disclosure at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 760 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.clock.setFixedTime(new Date("2026-12-17T10:00:00Z"));
		await isolateChat(page);
		let items = [browser, legacy, mac, currentWeb];
		const attempts: boolean[] = [];
		await page.route("**/v1/devices", (route) => route.fulfill({ json: { items } }));
		await page.route("**/v1/devices/dev_other_web/favorite", async (route) => {
			expect(route.request().method()).toBe("PATCH");
			const { favorite } = route.request().postDataJSON() as { favorite: boolean };
			attempts.push(favorite);
			if (attempts.length === 1) {
				await route.fulfill({ status: 503, json: { error: { code: "unavailable" } } });
				return;
			}
			items = items.map((d) => (d.id === browser.id ? { ...d, favorite } : d));
			await route.fulfill({ json: { ok: true } });
		});
		await page.goto("/me/devices");
		if (process.env.FIGURE12_BASELINE === "1") {
			await expect(page.getByText("工作电脑", { exact: true })).toBeVisible();
			await page.screenshot({ path: info.outputPath("设备-原版.png"), animations: "disabled" });
			return;
		}
		const reveal = page.getByRole("button", { name: /网页登录/ });
		const menu = page.getByRole("button", { name: "管理 测试浏览器" });
		await expect(page.getByRole("heading", { name: "当前客户端" })).toHaveCount(0);
		await expect(page.getByText("工作电脑", { exact: true })).toBeVisible();
		await expect(page.getByText("macOS App · Mac · 离线 · 上次在线：3天前", { exact: true })).toBeVisible();
		await expect(page.getByText(/暂无在线记录/)).toBeVisible();
		await expect(page.getByRole("button", { name: "管理权限" })).toHaveCount(0);
		await expect(reveal).toHaveAttribute("aria-expanded", "false");
		await expect(menu).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("设备-折叠.png"), animations: "disabled" });
		await reveal.click();
		await expect(reveal).toHaveAttribute("aria-expanded", "true");
		await expect(menu).toBeVisible();
		await expect(page.getByText("这台设备", { exact: true })).toBeVisible();
		await expect(page.getByText(/上次在线：2026年10月30日/)).toBeVisible();
		await menu.click();
		await page.screenshot({ path: info.outputPath("设备-菜单.png"), animations: "disabled" });
		await page.getByRole("menuitem", { name: "设为常用" }).click();
		await expect(page.getByRole("alert")).toContainText("常用标记未保存");
		await expect(page.getByRole("heading", { name: "常用", exact: true })).toHaveCount(0);
		await menu.click();
		await page.getByRole("menuitem", { name: "设为常用" }).click();
		await expect.poll(() => attempts).toEqual([true, true]);
		await expect(page.getByRole("heading", { name: "常用", exact: true })).toHaveCount(0);
		await page.reload();
		await expect(menu).toHaveCount(0);
		await reveal.click();
		await expect(menu).toBeVisible();
		await page.screenshot({ path: info.outputPath("设备-常用.png"), animations: "disabled" });
		await menu.click();
		await page.getByRole("menuitem", { name: "取消常用" }).click();
		await expect.poll(() => attempts).toEqual([true, true, false]);
		await expect(menu).toBeVisible();
		await reveal.click();
		await expect(menu).toHaveCount(0);
		expect(attempts).toEqual([true, true, false]);
		await page.getByRole("button", { name: "管理 测试手机", exact: true }).click();
		await expect(page.getByRole("menuitem", { name: "设为常用" })).toHaveCount(0);
	});

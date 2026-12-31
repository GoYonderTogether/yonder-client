import { devices, expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { quota } from "./fixtures/quota.ts";

test("daily auto reset is opt-in and the exact recording stage remains visible until one-tap refill", async ({
	browser,
}) => {
	const page = await browser.newPage({ ...devices["iPhone 13"], reducedMotion: "reduce", timezoneId: "Asia/Shanghai" });
	try {
		await page.clock.setFixedTime(new Date("2026-11-15T01:00:00Z"));
		await isolateChat(page, {
			items: [
				message("message-01", "整理今天的产品讨论录音，生成会议纪要。", true),
				{
					...message("message-02", "录音处理暂停"),
					taskNotice: {
						id: "meeting-1",
						title: "产品讨论录音",
						status: "failed",
						quotaReason: "main_quota_exhausted",
						stage: "summary",
						canResume: true,
					},
				},
			],
		});
		let autoReset = { enabled: false, dailyLimit: 1, usedToday: 0 };
		let remaining = 0;
		const redemptions: string[] = [];
		const settings: unknown[] = [];
		function response() {
			const daily = { granted: 100, used: 100 - remaining, remaining, extraRemaining: 0 };
			return {
				...quota,
				cycle: { start: "2026-11-14T20:00:00Z", resetsAt: "2026-11-15T20:00:00Z" },
				pools: { ...quota.pools, main: { ...daily, remainingPercent: remaining, daily } },
				resetCards: {
					items: remaining ? [] : [{ id: "first", source: "signup", expiresAt: "2026-11-30T20:00:00Z" }],
					usedToday: redemptions.length,
					dailyLimit: 2,
					capacity: 10,
					canUse: remaining === 0,
					autoReset,
				},
			};
		}
		await page.route("**/v1/quota", (route) => route.fulfill({ json: response() }));
		await page.route("**/v1/quota/auto-reset", (route) => {
			expect(route.request().method()).toBe("PUT");
			const body = route.request().postDataJSON();
			settings.push(body);
			autoReset = { ...autoReset, ...body };
			return route.fulfill({ json: response() });
		});
		await page.route("**/v1/quota/reset", (route) => {
			expect(route.request().postDataJSON()).toEqual({ cardId: "first", expectedResetsAt: response().cycle.resetsAt });
			redemptions.push(route.request().postDataJSON().cardId);
			remaining = 100;
			return route.fulfill({ json: response() });
		});
		await page.goto("/me/quota");
		const toggle = page.getByRole("switch", { name: /自动使用重置卡/ });
		await expect(toggle).not.toBeChecked();
		const limit = page.getByText("每日自动用卡上限");
		await expect(limit).toHaveCount(0);
		await toggle.click();
		await expect(limit).toBeVisible();
		await page.getByRole("button", { name: /每日自动用卡上限.*1 张/ }).click();
		await expect(page.getByRole("option")).toHaveCount(10);
		await page.getByRole("option", { name: "10 张", exact: true }).click();
		await expect(page.getByRole("button", { name: /每日自动用卡上限.*10 张/ })).toBeVisible();
		await toggle.click();
		await expect(limit).toHaveCount(0);
		expect(settings).toEqual([
			{ enabled: true, dailyLimit: 1 },
			{ enabled: true, dailyLimit: 10 },
			{ enabled: false, dailyLimit: 10 },
		]);
		expect(redemptions).toEqual([]);
		await page.goto(`/messages/${conversation.id}`);
		await expect(page.getByText("「产品讨论录音」生成纪要时暂停")).toBeVisible();
		await page.getByRole("button", { name: "使用 1 张并继续" }).click();
		await expect(page.getByText("已使用 1 张重置卡")).toBeVisible();
		await expect(page.getByText("任务已继续")).toHaveCount(0);
		expect(redemptions).toEqual(["first"]);
	} finally {
		await page.close();
	}
});

test("beta card limits, partial restore and invitation rules show points without legacy conversion rates", async ({
	browser,
}) => {
	const page = await browser.newPage({ ...devices["iPhone 13"], reducedMotion: "reduce", timezoneId: "Asia/Shanghai" });
	try {
		await page.clock.setFixedTime(new Date("2026-11-15T01:00:00Z"));
		await isolateChat(page);
		const cycle = { start: "2026-11-14T20:00:00Z", resetsAt: "2026-11-15T20:00:00Z" };
		const daily = { granted: 3000000, used: 500000, remaining: 2500000, extraRemaining: 0 };
		let autoReset = { enabled: false, dailyLimit: 1, usedToday: 0 };
		const settings: unknown[] = [];
		const redemptions: unknown[] = [];
		const response = () => ({
			...quota,
			...daily,
			balance: daily.remaining,
			cycle,
			pools: { ...quota.pools, main: { ...daily, remainingPercent: 83, daily } },
			membership: {
				checkout: "disabled",
				plans: [
					{ id: "free", dailyPoints: 300, monthlyPoints: 0 },
					{ id: "plus", dailyPoints: 330, monthlyPoints: 1000 },
					{ id: "pro", dailyPoints: 400, monthlyPoints: 3000 },
					{ id: "max", dailyPoints: 600, monthlyPoints: 12000 },
				],
				packs: [],
				wallet: {
					tier: "free",
					expiresAt: null,
					membership: 0,
					gift: 0,
					purchased: 0,
					invitePoints: 300,
					daily: { remaining: 250, granted: 300, resetsAt: cycle.resetsAt },
				},
			},
			resetCards: {
				items: [{ id: "first", source: "signup", points: 300, expiresAt: "2026-11-30T20:00:00Z" }],
				usedToday: 0,
				dailyLimit: 2,
				capacity: 10,
				canUse: true,
				autoReset,
			},
		});
		await page.route("**/v1/quota", (route) => route.fulfill({ json: response() }));
		await page.route("**/v1/quota/auto-reset", (route) => {
			const body = route.request().postDataJSON();
			settings.push(body);
			autoReset = { ...autoReset, ...body };
			return route.fulfill({ json: response() });
		});
		await page.route("**/v1/quota/reset", (route) => {
			redemptions.push(route.request().postDataJSON());
			return route.fulfill({ json: response() });
		});
		await page.route("**/v1/invite", (route) =>
			route.fulfill({
				json: {
					code: "K7M2QX9PAD",
					link: "https://yonder.example/i/K7M2QX9PAD",
					stats: { invitedCount: 3, grantedTotal: 20000000 },
					rewardRule: { newUserGets: 10000000, inviterGets: 10000000, maxInvites: null, pool: "main" },
					pointRewards: { kind: "card", points: 300, monthlyLimit: 10, earnedThisMonth: 2, capacityReached: false },
				},
			}),
		);
		await page.goto("/me/quota");
		const cards = page.getByRole("button", { name: /重置卡.*1 张/ });
		await expect(cards).toBeVisible();
		await page.evaluate(() => {
			document.documentElement.dataset.nativeMobile = "true";
		});
		// Recolor the inert header without removing its compositing layer. If it covers
		// the quota controls, the two foreground screenshots cannot be identical.
		const sidebarHeader = "[data-settings-sidebar][inert] [data-frame-header]";
		await expect(page.locator(sidebarHeader)).toHaveCount(1);
		const bar = page.locator("[data-quota-tab=home] [data-frame-header]");
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const capture = (color: string) =>
			bar.screenshot({
				animations: "disabled",
				style: `${sidebarHeader} { background: ${color} !important; }`,
			});
		const dark = await capture("black");
		const light = await capture("white");
		expect(dark.equals(light)).toBe(true);
		await cards.click();
		await expect(page.getByText(/最多补 300 点/).first()).toBeVisible();
		await page.getByRole("switch", { name: /自动使用重置卡/ }).click();
		await page.getByRole("button", { name: /每日自动用卡上限.*1 张/ }).click();
		await expect(page.getByRole("option")).toHaveCount(2);
		await page.getByRole("option", { name: "2 张", exact: true }).click();
		await expect(page.getByRole("button", { name: /每日自动用卡上限.*2 张/ })).toBeVisible();
		expect(settings).toEqual([
			{ enabled: true, dailyLimit: 1 },
			{ enabled: true, dailyLimit: 2 },
		]);
		const confirm = page.getByRole("dialog", { name: "重置卡" });
		await expect(confirm.getByText(/预计补回 50 点，余下 250 点不保留/)).toBeVisible();
		await expect(confirm.getByRole("button", { name: "使用重置卡", exact: true })).toBeVisible();
		expect(redemptions).toEqual([]);
		await confirm.getByRole("button", { name: /邀请好友.*双方各得 1 张重置卡/ }).click();
		await expect(page.getByText(/本月已获 2 次奖励/)).toBeVisible();
		await page.getByRole("button", { name: "规则", exact: true }).click();
		const rules = page.getByRole("dialog", { name: "规则", exact: true });
		await expect(
			rules.getByText(
				/好友首次完成带工具或文件的任务，双方各得 1 张重置卡。只打招呼不计入。卡片 30 天有效，每月最多获 10 次邀请奖励/,
			),
		).toBeVisible();
		await expect(rules.getByText(/10M|主额度|Token/)).toHaveCount(0);
		await page.goto("/me");
		const entry = page.getByRole("button", { name: /^邀请好友/ });
		await expect(entry.getByText("双方各得 1 张重置卡", { exact: true })).toBeVisible();
		await entry.click();
		await expect(page).toHaveURL(/\/me\/invite$/);
	} finally {
		await page.close();
	}
});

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

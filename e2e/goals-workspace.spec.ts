import { devices, expect, type Page, test } from "@playwright/test";
import type { Goal, Schedule } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const at = "2026-11-20T00:00:00Z";
const goal: Goal = {
	id: "recording-goal",
	botId: bot.id,
	conversationId: conversation.id,
	title: "把录音助手做出来",
	outcome: "纪要能直接转成任务。",
	progress: null,
	nextStep: null,
	state: "proposed",
	system: null,
	changedAt: at,
};
const schedule: Schedule = {
	id: "sleep-reminder",
	conversationId: conversation.id,
	goalId: null,
	title: "每天九点提醒睡觉",
	instruction: "提醒睡觉",
	action: "reminder",
	message: "该睡觉了",
	kind: "daily",
	at: "21:00",
	weekdays: [],
	timezone: "America/New_York",
	status: "active",
	nextRunAt: null,
	lastRunAt: null,
	lastResult: null,
	createdBy: "user",
	recentRuns: [],
	createdAt: at,
	version: 1,
};

async function openGoals(page: Page) {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/goals", (route) =>
		route.fulfill({ json: { items: [goal], onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.goto("/tasks/scheduled");
}

test("desktop goal and schedule details fill the space beside the list", async ({ page }, info) => {
	const width = 1178;
	await page.setViewportSize({ width, height: 758 });
	await openGoals(page);

	const list = page.locator('[data-work-views-area="list"]');
	const content = page.locator('[data-work-views-area="content"]');
	const details = page.locator("[data-detail-dock]");
	await list.getByRole("button", { name: new RegExp(goal.title) }).click();
	await expect(details.getByRole("button", { name: "确认目标" })).toBeVisible();
	await expect(content).toBeHidden();
	await expect(list).toBeVisible();
	const listBox = await list.boundingBox();
	const detailsBox = await details.boundingBox();
	if (!listBox || !detailsBox) throw new Error("Both the list and goal details must be visible");
	expect(detailsBox.x).toBeCloseTo(listBox.x + listBox.width);
	expect(detailsBox.x + detailsBox.width).toBeCloseTo(width);
	await expect(details.getByRole("separator")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("goal-details.png"), animations: "disabled" });

	await list.getByRole("button", { name: new RegExp(schedule.title) }).click();
	await expect(details.getByRole("tab", { name: schedule.title })).toHaveAttribute("aria-selected", "true");
	await expect(content).toBeHidden();
	expect((await details.boundingBox())?.width).toBe(detailsBox.width);

	await details.getByRole("button", { name: "关闭全部" }).click();
	await expect(content).toBeVisible();
	await expect(details).toHaveAttribute("aria-hidden", "true");
	await expect(list.getByRole("button", { name: new RegExp(schedule.title) })).toBeFocused();

	await page.setViewportSize({ width: 600, height: 758 });
	await list.getByRole("button", { name: new RegExp(goal.title) }).click();
	await expect(details.getByRole("button", { name: "确认目标" })).toBeVisible();
	await expect(list).toHaveAttribute("inert", "");
	expect((await details.boundingBox())?.width).toBe(600);
});

test.describe("phone", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("a goal opens full screen and returns to the list", async ({ page }) => {
		await openGoals(page);
		const goalRow = page.getByRole("button", { name: new RegExp(goal.title) });
		await goalRow.click();
		const details = page.getByRole("dialog", { name: goal.title });
		await expect(details.getByRole("button", { name: "确认目标" })).toBeVisible();
		await details.getByRole("button", { name: "返回" }).click();
		await expect(details).toBeHidden();
		await expect(goalRow).toBeVisible();
	});
});

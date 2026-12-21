import { devices, expect, type Page, test } from "@playwright/test";
import type { Goal, Schedule } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const at = "2026-11-20T00:00:00Z";
/** A goal the Bot keeps working on: its recurring schedule opens its details. */
const goal: Goal = {
	id: "recording-goal",
	botId: bot.id,
	conversationId: conversation.id,
	title: "把录音助手做出来",
	outcome: "纪要能直接转成任务。",
	progress: null,
	nextStep: null,
	state: "active",
	system: null,
	changedAt: at,
};
/** A goal the Bot proposed: not a watch or an editable goal. */
const proposal: Goal = {
	...goal,
	id: "proposal-goal",
	title: "每天整理一份阅读清单",
	state: "proposed",
};
const schedule: Schedule = {
	id: "sleep-reminder",
	conversationId: conversation.id,
	goalId: goal.id,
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
		route.fulfill({ json: { items: [goal, proposal], onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.route("**/v1/schedules/sleep-reminder", (route) => route.fulfill({ json: schedule }));

	await page.route("**/v1/watches", (route) =>
		route.fulfill({ json: { connectors: [], schedules: [schedule], goals: [goal] } }),
	);
	await page.goto("/tasks");
}

test("a schedule opens its goal beside the watches, floating at narrow widths", async ({ page }, info) => {
	const width = 1178;
	await page.setViewportSize({ width, height: 758 });
	await openGoals(page);
	const list = page.locator('[data-work-views-area="content"]');
	const details = page.locator("[data-detail-dock]");
	const plan = list.getByRole("button", { name: new RegExp(schedule.title) });
	await expect(plan).toBeVisible();
	await expect(list.getByText(proposal.title)).toHaveCount(0);
	await expect(list.getByText(goal.title)).toHaveCount(0);
	await plan.click();
	await expect(details.getByRole("tab", { name: schedule.title })).toHaveAttribute("aria-selected", "true");
	await expect(details).toContainText(schedule.timezone);
	await details.getByRole("button", { name: goal.title }).click();
	await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
	await expect(list).toBeVisible();
	const listBox = await list.locator("..").boundingBox();
	const detailsBox = await details.boundingBox();
	if (!listBox || !detailsBox) throw new Error("Both the watches and goal details must be visible");
	expect(detailsBox.x).toBeCloseTo(listBox.x + listBox.width);
	expect(detailsBox.x + detailsBox.width).toBeCloseTo(width);
	await expect(details.getByRole("separator")).toHaveCount(1);
	await page.screenshot({ path: info.outputPath("goal-details.png"), animations: "disabled" });
	await details.getByRole("button", { name: "返回", exact: true }).click();
	await expect(details).toContainText(schedule.timezone);
	expect((await details.boundingBox())?.width).toBe(detailsBox.width);
	await details.getByRole("button", { name: "关闭全部" }).click();
	await expect(details).toHaveAttribute("aria-hidden", "true");
	await expect(plan).toBeFocused();
	await page.setViewportSize({ width: 600, height: 758 });
	await plan.click();
	await details.getByRole("button", { name: goal.title }).click();
	await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
	await expect(list.locator("xpath=ancestor::*[@inert]").first()).toBeAttached();
	await expect(details).toHaveAttribute("data-detail-floating", "true");
	const narrowList = await list.boundingBox();
	const floating = await details.boundingBox();
	if (!narrowList || !floating) throw new Error("Missing the narrow workspace or its floating goal");
	// The dialog is centred over the list, leaving the navigation rail uncovered.
	const inset = floating.x - narrowList.x;
	expect(inset).toBeGreaterThan(0);
	expect(floating.width + 2 * inset).toBeCloseTo(narrowList.width, 1);
	expect(floating.width).toBeGreaterThan(narrowList.width * 0.9);
	await page.screenshot({ path: info.outputPath("goal-details-narrow.png"), animations: "disabled" });
});

test("only a live goal can be completed and reopened through its schedule", async ({ page }) => {
	await page.setViewportSize({ width: 1178, height: 758 });
	await openGoals(page);
	let current = goal;
	const changes: unknown[] = [];
	await page.route("**/v1/goals", (route) => route.fulfill({ json: { items: [current, proposal] } }));
	await page.route(`**/v1/goals/${goal.id}`, (route) => {
		const body = route.request().postDataJSON();
		changes.push(body);
		current = { ...goal, state: body.action === "complete" ? "achieved" : "active" };
		return route.fulfill({ json: { goal: current } });
	});
	await page.getByRole("button", { name: new RegExp(schedule.title) }).click();
	const details = page.locator("[data-detail-dock]");
	await expect(details.getByText(proposal.title)).toHaveCount(0);
	await details.getByRole("button", { name: goal.title }).click();
	const more = details.getByRole("button", { name: "更多", exact: true });
	await more.click();
	await expect(page.getByRole("menuitem", { name: "确认目标" })).toHaveCount(0);
	await page.getByRole("menuitem", { name: "标为完成" }).click();
	await expect.poll(() => changes).toEqual([{ action: "complete" }]);
	await more.click();
	await page.getByRole("menuitem", { name: "撤销完成" }).click();
	await expect.poll(() => changes).toEqual([{ action: "complete" }, { action: "reopen" }]);
	await more.click();
	await expect(page.getByRole("menuitem", { name: "标为完成" })).toBeEnabled();
});

test.describe("phone", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("a schedule opens its goal full screen and returns through both levels", async ({ page }) => {
		await openGoals(page);
		const plan = page.getByRole("button", { name: new RegExp(schedule.title) });
		await plan.click();
		const schedulePane = page.getByRole("dialog", { name: schedule.title });
		await schedulePane.getByRole("button", { name: goal.title }).click();
		const details = page.getByRole("dialog", { name: goal.title });
		await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
		await details.getByRole("button", { name: "返回" }).click();
		await expect(details).toBeHidden();
		await expect(schedulePane).toContainText(schedule.timezone);
		await schedulePane.getByRole("button", { name: "返回" }).click();
		await expect(schedulePane).toBeHidden();
		await expect(plan).toBeVisible();
	});
});

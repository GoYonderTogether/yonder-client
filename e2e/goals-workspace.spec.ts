import { devices, expect, type Page, test } from "@playwright/test";
import type { Goal, Schedule } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const at = "2026-11-20T00:00:00Z";
/** A goal the Bot keeps working on: the goals tab lists it and its panel has no confirm step. */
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
/** A goal the Bot proposed: 「灵感」 owns it, not the goals tab (DESIGN 2026-11-29). */
const proposal: Goal = {
	...goal,
	id: "proposal-goal",
	title: "每天整理一份阅读清单",
	state: "proposed",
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
		route.fulfill({ json: { items: [goal, proposal], onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.route("**/v1/schedules/sleep-reminder", (route) => route.fulfill({ json: schedule }));
	// 「关注」 reads the one watch list: the proposed goal stays on 灵感, so only the live one is here.
	await page.route("**/v1/watches", (route) =>
		route.fulfill({ json: { connectors: [], schedules: [schedule], goals: [goal] } }),
	);
	await page.goto("/tasks");
}

test("desktop goal and schedule details fill the space beside the list", async ({ page }, info) => {
	const width = 1178;
	await page.setViewportSize({ width, height: 758 });
	await openGoals(page);

	const list = page.locator('[data-work-views-area="list"]');
	const content = page.locator('[data-work-views-area="content"]');
	const details = page.locator("[data-detail-dock]");
	await expect(list.getByRole("button", { name: new RegExp(proposal.title) })).toHaveCount(0);
	await list.getByRole("button", { name: new RegExp(goal.title) }).click();
	await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
	await expect(content).toBeHidden();
	await expect(list).toBeVisible();
	const listBox = await list.boundingBox();
	const detailsBox = await details.boundingBox();
	if (!listBox || !detailsBox) throw new Error("Both the list and goal details must be visible");
	expect(detailsBox.x).toBeCloseTo(listBox.x + listBox.width);
	expect(detailsBox.x + detailsBox.width).toBeCloseTo(width);
	await expect(details.getByRole("separator")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("goal-details.png"), animations: "disabled" });

	await list.getByRole("radio", { name: "持续关注" }).click();
	await list.getByRole("button", { name: new RegExp(schedule.title) }).click();
	await expect(details.getByRole("tab", { name: schedule.title })).toHaveAttribute("aria-selected", "true");
	await expect(content).toBeHidden();
	expect((await details.boundingBox())?.width).toBe(detailsBox.width);

	await details.getByRole("button", { name: "关闭全部" }).click();
	await expect(content).toBeVisible();
	await expect(details).toHaveAttribute("aria-hidden", "true");
	await expect(list.getByRole("button", { name: new RegExp(schedule.title) })).toBeFocused();

	await list.getByRole("radio", { name: "任务", exact: true }).click();
	await page.setViewportSize({ width: 600, height: 758 });
	await list.getByRole("button", { name: new RegExp(goal.title) }).click();
	await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
	await expect(list).toHaveAttribute("inert", "");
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

test("a proposed goal waits on 灵感 and is adopted from there", async ({ page }) => {
	await page.setViewportSize({ width: 1178, height: 758 });
	await isolateChat(page, { items: [] });
	let goalItems: Goal[] = [proposal];
	await page.route("**/v1/goals", (route) => route.fulfill({ json: { items: goalItems } }));
	const changes: unknown[] = [];
	await page.route(`**/v1/goals/${proposal.id}`, (route) => {
		changes.push(route.request().postDataJSON());
		goalItems = [{ ...proposal, state: "active" }];
		return route.fulfill({ json: { goal: goalItems[0] } });
	});
	await page.goto("/ideas");
	await expect(page.getByRole("heading", { name: "灵感", exact: true })).toBeVisible();
	await expect(page.getByRole("radio", { name: "推荐" })).toBeChecked();
	await expect(page.getByText(proposal.title)).toHaveCount(0);
	await page.getByRole("radio", { name: "建议", exact: true }).click();
	const card = page.getByRole("listitem").filter({ hasText: proposal.title });
	await expect(card).toBeVisible();
	await page.screenshot({ path: "test-results/goals-workspace-idea.png", animations: "disabled" });
	await card.getByRole("button", { name: "采纳", exact: true }).click();
	await expect.poll(() => changes).toEqual([{ action: "confirm" }]);
	await expect(card).toHaveCount(0);
	await expect(page.getByText("暂时没有新建议", { exact: true })).toBeVisible();
});

test.describe("phone", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("a goal opens full screen and returns to the list", async ({ page }) => {
		await openGoals(page);
		const goalRow = page.getByRole("button", { name: new RegExp(goal.title) });
		await goalRow.click();
		const details = page.getByRole("dialog", { name: goal.title });
		await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
		await details.getByRole("button", { name: "返回" }).click();
		await expect(details).toBeHidden();
		await expect(goalRow).toBeVisible();
	});
});

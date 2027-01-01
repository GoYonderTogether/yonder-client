import { devices, expect, type Page, test } from "@playwright/test";
import type { Goal, Schedule } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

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

async function openGoals(page: Page, items = [goal, proposal]) {
	await isolateChat(page, { items: [] });
	await page.route("**/v1/goals", (route) =>
		route.fulfill({ json: { items, onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.route("**/v1/schedules/sleep-reminder", (route) => route.fulfill({ json: schedule }));

	await page.route("**/v1/watches", (route) =>
		route.fulfill({ json: { connectors: [], schedules: [schedule], goals: [goal] } }),
	);
	await page.goto("/tasks/scheduled");
}

async function checkFollowUpScroll(page: Page) {
	const rows = Array.from(
		{ length: 40 },
		(_, index): Goal => ({
			...goal,
			id: `goal-${index}`,
			title: `跟进 ${index}`,
			state: index < 20 ? "active" : "stopped",
		}),
	);
	await openGoals(page, rows);
	const ongoing = page.getByRole("radio", { name: "跟进中" });
	const ended = page.getByRole("radio", { name: "已结束" });
	const frame = page.locator("[data-frame-scroll]").filter({ has: page.locator("[data-watch-row]") });
	const offset = () => frame.evaluate((node) => node.scrollTop);
	const scroll = (top: number) =>
		frame.evaluate(
			(node, top) =>
				new Promise<void>((resolve) => {
					node.addEventListener("scroll", () => resolve(), { once: true });
					node.scrollTop = top;
				}),
			top,
		);
	await expect(page.getByText("跟进 19", { exact: true })).toBeVisible();
	await scroll(420);
	await ended.click();
	await expect(page.getByText("跟进 39", { exact: true })).toBeVisible();
	await expect.poll(offset).toBe(0);
	await scroll(180);
	await ongoing.click();
	await expect.poll(offset).toBe(420);
	await ended.click();
	await expect.poll(offset).toBe(180);
}

test("desktop follow-up segments restore their own scroll position", async ({ page }) => {
	await page.setViewportSize({ width: 1178, height: 758 });
	await checkFollowUpScroll(page);
});

test("goals and schedules fill the workspace across desktop widths and return one level at a time", async ({
	page,
}, info) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.setViewportSize({ width: 600, height: 758 });
	await openGoals(page);
	const list = page.locator('[data-work-views-area="content"]');
	const details = page.locator("[data-detail-dock]");
	const rail = page.getByRole("navigation", { name: "主导航" });
	const back = details.getByRole("button", { name: "返回", exact: true });
	const liveGoal = list.getByRole("button", { name: new RegExp(goal.title) });
	const linkedPlan = details.getByRole("button", { name: new RegExp(schedule.title) });
	await expect(liveGoal).toBeVisible();
	await expect(list.getByText(proposal.title)).toHaveCount(0);
	await expect(list.getByText(schedule.title)).toHaveCount(0);
	async function expectWorkspace(title: string) {
		await expect(details.getByRole("heading", { name: title, level: 1 })).toBeInViewport();
		await expect(back).toBeInViewport();
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(details.locator("[data-sidebar-toggle]")).toHaveCount(0);
		await expect(list).toBeHidden();
		await expect(rail).toBeVisible();
		const edge = await rail.evaluate((node) => node.getBoundingClientRect().right);
		await expect
			.poll(() =>
				details.evaluate((node) => {
					const box = node.getBoundingClientRect();
					return [box.left, box.top, box.right, box.bottom];
				}),
			)
			.toEqual([edge, 0, page.viewportSize()?.width, 758]);
	}
	for (const width of [600, 1178]) {
		await page.setViewportSize({ width, height: 758 });
		await liveGoal.click();
		await expectWorkspace(goal.title);
		await expect(details.getByText(goal.outcome, { exact: true })).toBeVisible();
		await linkedPlan.click();
		await expect(details).toContainText(schedule.timezone);
		await expectWorkspace(schedule.title);
		await page.screenshot({ path: info.outputPath(`goal-schedule-${width}.png`), animations: "disabled" });
		const original = await details.getByRole("region", { name: schedule.title, exact: true }).elementHandle();
		for (const next of [1023, 1024, 1178, 600, width]) {
			await page.setViewportSize({ width: next, height: 758 });
			await expectWorkspace(schedule.title);
			expect(await original.evaluate((node) => node.isConnected)).toBe(true);
		}
		await back.click();
		await expectWorkspace(goal.title);
		await expect(linkedPlan).toBeFocused();
		await back.click();
		await expect(details).toBeHidden();
		await expect(liveGoal).toBeFocused();
	}
});

test("only a live goal can be completed and reopened", async ({ page }) => {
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
	await page.getByRole("button", { name: new RegExp(goal.title) }).click();
	const details = page.locator("[data-detail-dock]");
	await expect(details.getByText(proposal.title)).toHaveCount(0);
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

for (const kind of ["goal", "schedule"] as const) {
	test(`renamed ${kind} from chat and watches uses its current name and returns focus`, async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 850 });
		const plan = { ...schedule, goalId: null };
		const [target, neighbor] = kind === "goal" ? [goal, plan] : [plan, goal];
		const question = message("rename-01", "安排一下", true);
		const reply = message("rename-02", "已安排。");
		const ref = { kind, id: target.id, title: "改名前的名称" };
		reply.run = {
			id: "rename-run",
			conversationId: conversation.id,
			messageId: reply.id,
			userMessageId: question.id,
			status: "completed",
			activity: [{ label: "已更新", ref }],
		};
		await isolateChat(page, { items: [question, reply] });
		let deleted = false;
		const goals = () => (deleted && kind === "goal" ? [] : [goal]);
		const schedules = () => (deleted && kind === "schedule" ? [] : [plan]);
		await page.route("**/v1/goals", (route) => route.fulfill({ json: { items: goals() } }));
		await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: schedules() } }));
		await page.route("**/v1/watches", (route) =>
			route.fulfill({ json: { connectors: [], goals: goals(), schedules: schedules() } }),
		);
		await page.route(`**/v1/${kind}s/${target.id}`, (route) => {
			if (route.request().method() === "DELETE") {
				deleted = true;
				return route.fulfill({ json: { ok: true } });
			}
			return deleted ? route.fulfill({ status: 404 }) : route.fulfill({ json: target });
		});

		const details = page.locator("[data-detail-dock]");
		const dialog = page.getByRole("dialog", { name: "删除", exact: true });
		async function openDelete() {
			await expect(details.getByRole("heading", { name: target.title, exact: true, level: 1 })).toBeVisible();
			await details.getByRole("button", { name: "更多", exact: true }).click();
			await page.getByRole("menuitem", { name: "删除" }).click();
			await expect(dialog.getByText(target.title, { exact: true })).toBeVisible();
		}

		await page.goto(`/messages/${conversation.id}`);
		const link = page.locator("[data-message-reference]").filter({ hasText: ref.title });
		await link.click();
		await openDelete();
		await dialog.getByRole("button", { name: "取消" }).click();
		await details.getByRole("button", { name: "返回", exact: true }).click();
		await expect(link).toBeFocused();
		expect(deleted).toBe(false);

		await page.goto("/tasks/scheduled");
		const list = page.locator('[data-work-views-area="content"]');
		const row = list.getByRole("button", { name: new RegExp(target.title) });
		await row.click();
		await openDelete();
		await dialog.getByRole("button", { name: "删除", exact: true }).click();
		await expect(row).toHaveCount(0);
		await expect(list.getByRole("button", { name: new RegExp(neighbor.title) })).toBeFocused();
		expect(deleted).toBe(true);
	});
}

test.describe("phone", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);

	test("phone follow-up segments restore their own scroll position", async ({ page }) => checkFollowUpScroll(page));

	test("a goal opens its schedule full screen and returns through both levels", async ({ page }) => {
		await openGoals(page);
		const liveGoal = page.getByRole("button", { name: new RegExp(goal.title) });
		await liveGoal.click();
		const goalPane = page.getByRole("dialog", { name: goal.title });
		await expect(goalPane.getByText(goal.outcome, { exact: true })).toBeVisible();
		const linkedPlan = goalPane.getByRole("button", { name: new RegExp(schedule.title) });
		await linkedPlan.click();
		const schedulePane = page.getByRole("dialog", { name: schedule.title });
		await expect(schedulePane).toContainText(schedule.timezone);
		await schedulePane.getByRole("button", { name: "返回" }).click();
		await expect(schedulePane).toBeHidden();
		await expect(goalPane.getByText(goal.outcome, { exact: true })).toBeVisible();
		await expect(linkedPlan).toBeFocused();
		await goalPane.getByRole("button", { name: "返回" }).click();
		await expect(goalPane).toBeHidden();
		await expect(liveGoal).toBeFocused();
	});
});

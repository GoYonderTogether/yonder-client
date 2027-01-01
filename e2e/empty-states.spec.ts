import { devices, expect, type Page, test } from "@playwright/test";
import type { BotStatusEntry, ItemDetail, Schedule } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";

const before = process.env.EMPTY_STATE_REVIEW === "before";

type Scenario = {
	id: string;
	path: string;
	label: string;
	kind: "page" | "inline";
	open?: (page: Page) => Promise<void>;
	group?: boolean;
	visitor?: boolean;
	withMessage?: boolean;
	phoneOnly?: boolean;
	noBot?: boolean;
	personChat?: boolean;
	desktopOnly?: boolean;
	/** A scenario whose surface is retired: the test records the fact and skips. */
	skip?: string;
};
const getButton = (label: string) => (page: Page) => page.getByRole("button", { name: label, exact: true }).click();
const openConnectorDevices = async (page: Page) => {
	await page.locator("[data-connector-directory]").getByRole("button", { name: "设备应用权限", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/connectors\/devices$/);
};
const status = (page: Page) => page.getByRole("dialog", { name: "助理状态", exact: true });
const forward = async (page: Page) => {
	await page.locator(".message-bubble").filter({ hasText: "转发入口测试" }).click({ button: "right", timeout: 3000 });
	await page.getByRole("menuitem", { name: "转发", exact: true }).click({ timeout: 3000 });
	await page.getByRole("button", { name: "选择聊天" }).click();
	await page.getByRole("searchbox", { name: /^搜索/ }).fill("无匹配的会话");
};
const scenarios: Scenario[] = [
	{ id: "ai", path: "/ai", label: "还没有消息", kind: "page" },
	// `/ai/visits` folds back to `/ai` (a91a09a5c); the empty visit list has no live route.
	{ id: "ai-visits", path: "/ai/visits", label: "还没有助理来访", kind: "inline", skip: "visits retired a91a09a5c" },
	{ id: "bot-activity", path: "/ai", label: "还没有动态", kind: "inline", open: openBotStatus },
	{
		id: "memory",
		path: "/memory?view=recall&mode=files",
		label: "还没有记忆文件",
		kind: "inline",
		phoneOnly: true,
		open: (page) => page.getByRole("link", { name: "浏览目录" }).click(),
	},
	{ id: "memory-desktop", path: "/memory", label: "记下第一件小事", kind: "page", desktopOnly: true },
	{ id: "memory-timeline", path: "/memory/timeline", label: "尚未总结", kind: "page" },
	{ id: "memory-archive", path: "/memory/g/archived", label: "还没有记忆文件", kind: "page" },
	{ id: "memory-about", path: "/memory/about", label: "还没有内容", kind: "page" },
	{
		id: "legacy ideas links return to the empty main chat",
		path: "/ideas",
		label: "还没有消息",
		kind: "page",
		open: async (page) => {
			await expect(page).toHaveURL(/\/ai$/);
		},
	},
	{ id: "tasks", path: "/tasks", label: "还没有跟进中的事项", kind: "page" },
	{ id: "task-new", path: "/tasks/new", label: "还没有消息", kind: "page" },
	{ id: "task-goals", path: "/tasks/scheduled", label: "还没有跟进中的事项", kind: "page" },
	{
		id: "task-connectors",
		path: "/tasks",
		label: "还没有设备",
		kind: "inline",
		open: async (page) => {
			await getButton("管理连接器")(page);
			await openConnectorDevices(page);
		},
	},
	{
		id: "forward-empty",
		path: "/ai",
		label: "没有匹配的聊天",
		kind: "inline",
		withMessage: true,
		desktopOnly: true,
		open: forward,
	},
	{ id: "settings-account", path: "/me/account", label: "还没有登录设备", kind: "inline" },
	{ id: "settings-models", path: "/me/models/suppliers", label: "还没有可用模型或自定义供应商", kind: "inline" },
	{ id: "settings-devices", path: "/me/devices", label: "还没有设备", kind: "page" },
	{ id: "settings-bots", path: "/me/bots", label: "还没有助理", kind: "inline", noBot: true },
	{
		id: "settings-connectors",
		path: "/me/connectors",
		label: "还没有设备",
		kind: "inline",
		open: openConnectorDevices,
	},
	{
		id: "settings-quota",
		path: "/me/quota",
		label: "这段时间还没有用量",
		kind: "page",
		skip: "quota overview shows zero token totals instead of an empty state (ce6ff7096)",
	},
	{ id: "settings-quota-runs", path: "/me/quota/runs", label: "还没有用量记录", kind: "inline" },
	{ id: "settings-quota-ledger", path: "/me/quota/ledger", label: "还没有流水", kind: "inline" },
];
const peer = {
	memberId: "empty-peer",
	kind: "person" as const,
	displayName: "验收联系人",
	handle: "peer",
	avatarUrl: null,
};

async function noData(page: Page, scenario: Scenario) {
	await isolateChat(page, {
		items: scenario.withMessage ? [message("message-01", "转发入口测试", false)] : [],
		...(scenario.group ? { group: true } : {}),
	});
	if (scenario.noBot)
		await page.route("**/v1/me", (route) =>
			route.fulfill({ json: { member: person, bot: null, hasPassword: true, signInMethods: [] } }),
		);
	if (scenario.personChat || scenario.visitor)
		await page.route("**/v1/conversations", (route) =>
			route.fulfill({
				json: {
					items: [
						{
							...conversation,
							isPrimary: false,
							members: [
								conversation.members[0],
								scenario.visitor
									? { ...peer, kind: "bot", botOwner: { memberId: "peer-owner", displayName: "对方", handle: "owner" } }
									: peer,
							],
						},
					],
				},
			}),
		);
	await page.route("**/v1/**", async (route) => {
		const url = new URL(route.request().url());
		if (url.pathname.endsWith("/status") && url.pathname.startsWith(`/v1/bots/${bot.id}/`))
			return route.fulfill({ json: { items: [], activity: [], background: [], pending: [] } });
		if (url.pathname === "/v1/quota/config")
			return route.fulfill({ json: { version: 1, monthly: {}, signup: {}, rules: {}, invite: {}, toolUnits: {} } });
		if (url.pathname === "/v1/quota/rates") return route.fulfill({ json: { quotaPerYuan: 1000000, items: [] } });
		if (url.pathname === "/v1/billing/catalog") return route.fulfill({ json: { products: [] } });
		if (url.pathname === "/v1/me/social/library")
			return route.fulfill({ json: { folders: [], documents: [], drafts: [] } });
		if (url.pathname === "/v1/memory/files/content")
			return route.fulfill({ json: { path: url.searchParams.get("path"), content: "" } });
		if (url.pathname === "/v1/usage/overview")
			return route.fulfill({
				json: {
					range: { kind: "cycle", start: "2026-12-01", end: "2026-12-06" },
					totals: { cost: 0, calls: 0, runs: 0, inputTokens: 0, outputTokens: 0 },
					daily: [],
					byPool: {},
					byPurpose: [],
					topConversations: [],
				},
			});
		if (url.pathname === "/v1/contacts") return route.fulfill({ json: { items: [] } });
		return route.fallback();
	});
}

for (const layout of ["desktop", "phone"] as const) {
	test.describe(layout, () => {
		const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
		test.use({
			...(layout === "phone" ? phone : { viewport: { width: 1440, height: 900 } }),
			deviceScaleFactor: 1,
			reducedMotion: "reduce",
		});
		test("bot-todo opens its original message", async ({ page }) => {
			const source = message("pending-01", "确认明早九点开会吗？");
			const pending: BotStatusEntry = {
				id: "pending",
				kind: "question",
				title: "确认会议时间",
				at: source.createdAt,
				botId: bot.id,
				conversationId: conversation.id,
				messageId: source.id,
			};
			await isolateChat(page, { items: [source] });
			await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
				route.fulfill({ json: { items: [], activity: [], pending: [pending] } }),
			);
			await page.goto("/ai");
			await openBotStatus(page);
			await expect(status(page).getByRole("radio", { name: "动态" })).toBeChecked();
			const question = status(page).getByRole("button", { name: /确认会议时间.*等你确认/ });
			await expect(question).toHaveCount(1);
			await question.click();
			await expect(status(page)).toBeHidden();
			await expect(page.locator(`[data-message-id="${source.id}"]`)).toHaveAttribute("data-message-highlighted");
		});

		test("bot-reminders opens a one-off reminder", async ({ page }) => {
			const schedule: Schedule = {
				id: "walk",
				conversationId: conversation.id,
				goalId: null,
				title: "晚间散步",
				instruction: "散步提醒",
				action: "reminder",
				message: "出去走一走吧",
				kind: "once",
				at: "2030-01-02T11:00:00Z",
				weekdays: [],
				timezone: "Asia/Shanghai",
				status: "active",
				nextRunAt: "2030-01-02T11:00:00Z",
				lastRunAt: null,
				lastResult: null,
				createdBy: "user",
				recentRuns: [],
				createdAt: "2026-12-01T00:00:00Z",
				version: 1,
			};
			await isolateChat(page, { items: [] });
			const items = [
				schedule,
				{ ...schedule, id: "archived", title: "已归档散步", archived: true },
				{ ...schedule, id: "finished", title: "无下次运行", status: "ended", nextRunAt: null },
				{ ...schedule, id: "paused", title: "已暂停散步", status: "paused", nextRunAt: null },
			];
			await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items } }));
			await page.route("**/v1/watches", (route) =>
				route.fulfill({ json: { connectors: [], schedules: items, goals: [] } }),
			);
			await page.route(`**/v1/schedules/${schedule.id}`, (route) => route.fulfill({ json: schedule }));
			// Plans are managed in 跟进. Bot activity links directly to a reported run.
			await page.goto("/tasks/scheduled");
			await expect(page.getByRole("button", { name: /已暂停散步/ })).toBeVisible();
			await expect(page.getByRole("button", { name: /散步/ })).toHaveCount(2);
			await expect(page.getByText(/已归档散步|无下次运行/)).toHaveCount(0);
			const event: BotStatusEntry = {
				id: "walk-run",
				kind: "schedule",
				title: schedule.title,
				targetId: schedule.id,
				state: "reported",
				at: new Date().toISOString(),
				botId: bot.id,
				conversationId: conversation.id,
			};
			const run: ItemDetail = {
				id: event.id,
				source: "schedule_run",
				title: schedule.title,
				state: "completed",
				botMemberId: event.botId,
				conversationId: event.conversationId,
				startedAt: event.at,
				endedAt: event.at,
				instruction: schedule.instruction,
				result: schedule.message,
				relatedMessages: [{ ...message("reminder-01", schedule.message), createdAt: event.at }],
				steps: [],
				failureReason: null,
				cancellable: false,
				pausable: false,
			};
			await page.route(`**/v1/items/${run.id}`, (route) => route.fulfill({ json: run }));
			await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
				route.fulfill({ json: { items: [], activity: [event], pending: [] } }),
			);
			await page.goto("/ai");
			await openBotStatus(page);
			await expect(status(page).getByRole("radio", { name: "动态" })).toBeChecked();
			await status(page)
				.getByRole("button", { name: /晚间散步/ })
				.click();
			await expect(status(page)).toBeHidden();
			await expect(page).toHaveURL(`/ai?activity=items&focus=${run.id}`);
			await expect(page.locator("[data-item-focus]").getByText("出去走一走吧", { exact: true })).toBeVisible();
		});

		for (const s of scenarios.filter((item) => (layout === "desktop" ? !item.phoneOnly : !item.desktopOnly))) {
			test(s.id, async ({ page }, info) => {
				test.skip(Boolean(s.skip), s.skip);
				await noData(page, s);
				await page.goto(s.path);
				await s.open?.(page);
				if (before) {
					if (["memory-timeline", "memory-desktop", "people-unselected"].includes(s.id)) {
						await page.locator("[data-frame-scroll]").first().waitFor({ state: "attached", timeout: 3500 });
					} else {
						await expect(
							page.getByText(s.id === "forward-empty" ? "没有找到联系人" : s.label, { exact: true }).first(),
						).toBeVisible({ timeout: 3500 });
					}
					await page.waitForTimeout(350);
				} else {
					const timeline = s.id === "memory-timeline";
					const empty =
						s.id === "memory-desktop"
							? page.locator(".record-blank")
							: timeline
								? page.locator(".tl-now")
								: page.locator(`[data-empty-state="${s.kind}"]`).filter({ hasText: s.label }).first();
					await expect(empty).toBeVisible({ timeout: 3500 });
					expect(await empty.textContent()).toContain(s.label);
					if (s.id === "bot-activity") {
						await expect(status(page).locator("summary")).toHaveCount(0);
						await expect(status(page).getByRole("radio", { name: "动态" })).toBeChecked();
						await expect(status(page).getByRole("radio", { name: "设定" })).toBeVisible();
						await expect(status(page).getByRole("button", { name: "基本资料" })).toBeVisible();
					}
					if (timeline) {
						await expect(page.locator("[data-day]")).toHaveCount(1);
						await expect(empty.locator("time")).toHaveText(/现在 \d\d:\d\d/u);
						await expect(page.locator(".tl-card, .tl-day-summary")).toHaveCount(0);
					}
					expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
						page.viewportSize()?.width ?? 1440,
					);
				}
				if (process.env.EMPTY_STATE_REVIEW) {
					await page.evaluate(() => document.fonts.ready.then(() => true));
					await page.screenshot({ path: info.outputPath(`${layout}-${s.id}.png`), animations: "disabled" });
				}
			});
		}
	});
}

test("an empty timeline keeps today's clock in view at narrow desktop width", async ({ page }) => {
	await page.setViewportSize({ width: 850, height: 900 });
	await noData(page, { id: "memory-narrow", path: "/memory/timeline", label: "尚未总结", kind: "page" });
	await page.goto("/memory/timeline");
	await expect(page.getByText("尚未总结")).toBeInViewport();
	await expect(page.locator(".tl-now time")).toBeInViewport();
});

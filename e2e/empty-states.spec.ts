import { devices, expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";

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
};
const getButton = (label: string) => (page: Page) => page.getByRole("button", { name: label, exact: true }).click();
const status = async (page: Page) => {
	await getButton("Bot 状态")(page);
};
const statusTab = (name: string) => async (page: Page) => {
	await status(page);
	await page.getByRole("radio", { name, exact: true }).press("Space", { timeout: 3000 });
};
const launchChatAction = (name: string) => async (page: Page) => {
	await getButton("发起聊天")(page);
	await page.getByRole("menuitem", { name, exact: true }).click({ timeout: 3000 });
};
const contactSearch = async (page: Page) => {
	const search = page.getByPlaceholder("搜索 ID 或手机号");
	await search.fill("no-such-person");
	await search.press("Enter");
};
const forward = async (page: Page) => {
	await page.locator(".message-bubble").filter({ hasText: "转发入口测试" }).click({ button: "right", timeout: 3000 });
	await page.getByRole("menuitem", { name: "转发", exact: true }).click({ timeout: 3000 });
	await page.getByRole("searchbox", { name: "搜索会话" }).fill("无匹配的会话");
};
const scenarios: Scenario[] = [
	{ id: "ai", path: "/ai", label: "还没有消息", kind: "page" },
	{ id: "ai-visits", path: "/ai/visits", label: "还没有 Bot 来访", kind: "inline" },
	{ id: "bot-activity", path: "/ai", label: "还没有动态", kind: "inline", open: status },
	{ id: "bot-todo", path: "/ai", label: "暂无待办", kind: "inline", open: statusTab("待办") },
	{ id: "bot-reminders", path: "/ai", label: "没有待运行的提醒或定时任务", kind: "inline", open: statusTab("提醒") },
	{ id: "memory", path: "/memory", label: "还没有记忆文件", kind: "inline", phoneOnly: true },
	{ id: "memory-desktop", path: "/memory", label: "暂无时间线条目", kind: "page", desktopOnly: true },
	{ id: "memory-timeline", path: "/memory/timeline", label: "暂无时间线条目", kind: "page" },
	{ id: "memory-archive", path: "/memory/g/archived", label: "还没有记忆文件", kind: "page" },
	{ id: "memory-about", path: "/memory/about", label: "还没有内容", kind: "page" },
	{
		id: "ideas",
		path: "/ideas",
		label: "还没有灵感。Bot 发现值得做的事，会放在这里。",
		kind: "inline",
	},
	{ id: "tasks", path: "/tasks", label: "还没有事项", kind: "page" },
	{ id: "task-new", path: "/tasks/new", label: "还没有消息", kind: "page" },
	{ id: "task-goals", path: "/tasks/scheduled", label: "还没有目标", kind: "page" },
	{ id: "task-archive", path: "/tasks", label: "没有已归档的事项", kind: "inline", open: getButton("已归档") },
	{ id: "people", path: "/people", label: "还没有聊天", kind: "inline" },
	{ id: "people-unselected", path: "/people", label: "还没有聊天", kind: "page", desktopOnly: true },
	{ id: "people-contacts", path: "/people/contacts", label: "还没有联系人", kind: "inline" },
	{ id: "friend-requests", path: "/people/contacts/requests", label: "暂无好友申请", kind: "page" },
	{ id: "chat-person", path: "/people/chat-route-check", label: "还没有消息", kind: "page", personChat: true },
	{ id: "chat-group", path: "/people/chat-route-check", label: "还没有消息", kind: "page", group: true },
	{ id: "chat-visitor-bot", path: "/people/chat-route-check", label: "还没有消息", kind: "page", visitor: true },
	{ id: "contact-search", path: "/contacts/add", label: "没有找到联系人", kind: "inline", open: contactSearch },
	{ id: "create-group", path: "/people", label: "还没有联系人", kind: "inline", open: launchChatAction("创建群聊") },
	{
		id: "forward-empty",
		path: "/ai",
		label: "没有匹配的聊天",
		kind: "inline",
		withMessage: true,
		desktopOnly: true,
		open: forward,
	},
	{ id: "settings-channels", path: "/me/channels", label: "还没有 Bot", kind: "inline", noBot: true },
	{ id: "settings-account", path: "/me/account", label: "还没有登录设备", kind: "inline" },
	{ id: "settings-models", path: "/me/models/suppliers", label: "还没有可用模型或自定义供应商", kind: "inline" },
	{ id: "settings-skills", path: "/me/skills", label: "还没有技能", kind: "inline" },
	{ id: "settings-devices", path: "/me/devices", label: "还没有设备", kind: "page" },
	{ id: "settings-bots", path: "/me/bots", label: "还没有 Bot", kind: "inline", noBot: true },
	{ id: "settings-reception-drafts", path: "/me/reception/drafts", label: "当前没有待审核草稿。", kind: "page" },
	{ id: "settings-connectors", path: "/me/connectors", label: "还没有设备", kind: "inline" },
	{ id: "settings-quota", path: "/me/quota", label: "这段时间还没有用量", kind: "page" },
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
		for (const s of scenarios.filter((item) => (layout === "desktop" ? !item.phoneOnly : !item.desktopOnly))) {
			test(s.id, async ({ page }, info) => {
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
					const empty = page.locator(`[data-empty-state="${s.kind}"]`).filter({ hasText: s.label }).first();
					await expect(empty).toBeVisible({ timeout: 3500 });
					expect(await empty.textContent()).toContain(s.label);
					if (s.id === "memory-timeline" || s.id === "memory-desktop") {
						await expect(page.locator("[data-day], .tl-now, .memory-pin, .memory-rail")).toHaveCount(0);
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

test("memory empty timeline has no date at narrow desktop width", async ({ page }) => {
	await page.setViewportSize({ width: 850, height: 900 });
	await noData(page, { id: "memory-narrow", path: "/memory/timeline", label: "暂无时间线条目", kind: "page" });
	await page.goto("/memory/timeline");
	await expect(page.getByRole("heading", { name: "暂无时间线条目" })).toBeVisible();
	await expect(page.locator("[data-day], .tl-now, .memory-pin, .memory-rail")).toHaveCount(0);
});

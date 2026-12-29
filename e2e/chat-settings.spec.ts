import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";
import { linkedReply } from "./fixtures/task-links.ts";

const recent = { ...person, id: "recent-contact", handle: "recentfriend", displayName: "最近聊过的好友" };
const botContact = {
	...person,
	id: "other-bot",
	kind: "bot",
	handle: "remotehelper",
	displayName: "可邀请的 Bot",
	ownerId: recent.id,
	isDefault: true,
} satisfies Member;

function participant(member: Member): ConversationMember {
	return {
		memberId: member.id,
		kind: member.kind,
		displayName: member.displayName,
		handle: member.handle,
		avatarUrl: member.avatarUrl,
	};
}

const recentChat: Conversation = {
	...conversation,
	id: "recent-direct",
	isPrimary: false,
	members: [person, recent].map(participant),
	lastMessageAt: "2026-11-18T14:00:00Z",
};

/** The AI tab shows a Bot's own chat, so every route starts on `/ai`. */
const chatPath = "/ai";
const settingsButton = (page: Page) => page.getByRole("button", { name: "Bot 状态", exact: true });
const pane = (page: Page) => page.locator("[data-detail-pane]");
const tabBody = (page: Page) => pane(page).locator("[data-detail-tab-panel]:visible");

const sideBack = (page: Page) => pane(page).getByRole("button", { name: "返回", exact: true });
const memberPicker = (page: Page) => page.getByRole("dialog", { name: "添加成员", exact: true });

/** A group chat's member list: the row opens the list in the pane (or its own page on a phone). */
async function expectMembersChevron(panel: Locator) {
	const entry = panel.getByRole("button", { name: "全部成员", exact: true });
	await expect(entry.locator("svg.lucide-chevron-right")).toBeVisible();
	return entry;
}

async function expectMemberListAndBack(page: Page, entry: Locator, phone = false) {
	const frame = phone ? page.getByRole("dialog", { name: "全部成员", exact: true }) : tabBody(page);
	const list = frame.getByRole("region", { name: "全部成员", exact: true });
	await expect(list.getByRole("listitem")).toHaveCount(2);
	await frame.getByRole("button", { name: "返回", exact: true }).click();
	await expect(list).toHaveCount(0);
	await expect(entry).toBeVisible();
}

async function expectBottomAction(panel: Locator) {
	const footer = panel.getByRole("button", { name: "解散群聊", exact: true });
	await expect(footer).toBeInViewport();
	await expect(panel.getByRole("button", { name: "添加成员", exact: true })).toBeVisible();
}

/** A group chat with the owner as its creator; the members POST records the accepted ids. */
async function openGroupChat(page: Page, title = "聊天设置验收群") {
	await isolateChat(page, { items: [] });
	let group: Conversation = {
		...conversation,
		kind: "group",
		title,
		isPrimary: false,
		ownerId: person.id,
		groupBotPayer: "mentioner",
	};
	const added: string[][] = [];
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [group, recentChat] } }));
	await page.route(`**/v1/conversations/${group.id}/members`, (route) => {
		const { memberIds } = route.request().postDataJSON() as { memberIds: string[] };
		added.push(memberIds);
		group = {
			...group,
			members: [
				...group.members,
				...[recent, botContact].filter((member) => memberIds.includes(member.id)).map(participant),
			],
			version: group.version + 1,
		};
		return route.fulfill({ json: group });
	});
	await page.goto(`/ai/${group.id}`);
	return added;
}

test("a Bot chat's status opens Bot details with separate settings pages", async ({ page }, info) => {
	await isolateChat(page, { items: [] });
	let ownBot: Member = { ...bot, ownerId: person.id, isDefault: true };
	await page.route("**/v1/me", (route) =>
		route.fulfill({ json: { member: person, bot: ownBot, settings: { locale: "zh-CN", theme: "light" } } }),
	);
	const rename = "栗子助理";
	await page.route(`**/v1/bots/${bot.id}`, (route) => {
		expect(route.request().method()).toBe("PATCH");
		expect(route.request().postDataJSON()).toEqual({ displayName: rename, avatarColor: "3" });
		ownBot = { ...ownBot, displayName: rename, avatarColor: "3", version: 2 };
		return route.fulfill({ json: ownBot });
	});
	let channelReads = 0;
	await page.route("**/v1/channels", (route) => {
		channelReads++;
		return route.fulfill({ json: { available: true, wechatAvailable: true, items: [] } });
	});
	const capture = async (panel: Locator, name: string) => {
		await expect
			.poll(() => panel.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41))
			.toBeCloseTo(0, 0);
		await page.screenshot({ path: info.outputPath(name) });
	};
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, recentChat] } }));
	await page.goto(chatPath);
	await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toBeVisible();
	// The header's status control opens Bot status; the preferences tab links to advanced settings.
	await settingsButton(page).click();
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(status).toBeVisible();
	await status.getByRole("radio", { name: "设定" }).click();
	const detail = status;
	await expect(detail.getByRole("button", { name: "基本资料", exact: true })).toHaveCount(1);
	await expect(detail.getByRole("button", { name: "更多设置" })).toHaveCount(0);
	await expect(detail.getByRole("button", { name: "删除 Bot" })).toHaveCount(0);
	expect(channelReads).toBeGreaterThanOrEqual(1);
	await detail.getByRole("button", { name: /^基本资料/ }).click();
	const edit = pane(page).getByRole("region", { name: "基本资料" });
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
	await capture(edit, "desktop-bot-edit.png");
	await edit.getByRole("textbox", { name: "名字", exact: true }).fill("未提交的名字");
	const discard = page.getByRole("dialog", { name: "放弃更改", exact: true });
	await sideBack(page).click();
	await discard.getByRole("button", { name: "取消" }).click();
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue("未提交的名字");
	await sideBack(page).click();
	await discard.getByRole("button", { name: "放弃更改" }).click();
	await expect(edit).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
	await detail.getByRole("button", { name: /^基本资料/ }).click();
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
	await edit.getByRole("textbox", { name: "名字", exact: true }).fill(rename);
	await edit.getByRole("button", { name: "更换头像" }).click();
	const avatar = page.getByRole("dialog", { name: "更换头像" });
	await avatar.getByRole("button", { name: "沙色" }).click();
	await avatar.getByRole("button", { name: "完成" }).click();
	await edit.getByRole("button", { name: "保存资料", exact: true }).click();
	await expect(edit).toHaveCount(0);
	await expect(status.getByRole("radio", { name: "设定" })).toBeChecked();
	await expect(status.getByText(rename, { exact: true })).toBeVisible();
	await detail.getByRole("button", { name: /^渠道/ }).click();
	const channels = pane(page).getByRole("region", { name: "消息渠道" });
	const feishu = channels.getByRole("button", { name: "飞书 连接", exact: true });
	await expect(feishu).toBeVisible();
	await expect(channels.getByRole("button", { name: "微信 iLink 连接", exact: true })).toBeVisible();
	await expect(channels.getByRole("button", { name: "QQ 暂不可用", exact: true })).toBeVisible();
	await capture(channels, "desktop-bot-channels.png");
	await feishu.click();
	const channel = pane(page).getByRole("region", { name: "飞书", exact: true });
	await expect(channel.getByRole("button", { name: "连接飞书", exact: true })).toBeVisible();
	await sideBack(page).click();
	await expect(channel).toHaveCount(0);
	await expect(feishu).toBeFocused();
	await sideBack(page).click();
	await expect(channels).toHaveCount(0);
	await expect(detail.getByRole("button", { name: /^渠道/ })).toBeInViewport();
	await status.getByRole("button", { name: "清空历史聊天" }).click();
	await page.getByRole("button", { name: "取消", exact: true }).click();
	await expect(status.getByRole("radio", { name: "设定" })).toBeChecked();
});

// A visitor's Bot chat has no entry any more: `/ai/visits` and `/messages/bot-visits/*` are refolded to
// `/ai` (a91a09a5c) and a visitor chat selected by id renders blank. Left off as a regression probe.
test.fixme("a public Bot visitor reaches only the existing public identity or status", async ({ page }, info) => {
	const visitChat: Conversation = {
		...recentChat,
		id: "remote-bot-visit",
		members: [person, recent, botContact].map(participant),
		visit: { id: "remote-visit", role: "visitor", state: "open", trialSent: 0, trialLimit: 5, botId: botContact.id },
	};
	await isolateChat(page, { items: [] });
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [conversation, recentChat, visitChat] } }),
	);
	await page.route(`**/v1/members/${botContact.handle}`, (route) =>
		route.fulfill({ json: { card: { ...botContact, owner: null }, relation: "none", conversationId: visitChat.id } }),
	);
	await page.goto(`/ai/visits/${visitChat.id}`);
	const visitHeader = page.locator('[data-page-layer="detail"] [data-floating-frame-header]');
	await expect(visitHeader.locator("[data-chat-agent-avatar] [data-avatar-fallback]")).toHaveCSS(
		"border-radius",
		"9999px",
	);
	await expect(visitHeader.locator("[data-chat-agent-name]")).toHaveCSS("box-shadow", /rgba?\(/);
	await expect(visitHeader.locator("[data-bot-display-name]")).toHaveText(botContact.displayName);
	await page.screenshot({ path: info.outputPath("desktop-public-bot-header.png"), animations: "disabled" });
	// The ellipsis opens Bot status directly and shows no owner settings to visitors.
	await openBotStatus(page);
	await expect(tabBody(page).getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(tabBody(page).getByRole("button", { name: "Bot 设置", exact: true })).toHaveCount(0);
});

test("Bot settings has no page header of its own when opened from status", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 820 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [] });
	await page.goto(chatPath);
	await openBotStatus(page);
	const side = pane(page);
	const popover = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	const profile = popover.getByRole("button", { name: "基本资料", exact: true });
	const settings = side.getByRole("region", { name: "基本资料", exact: true });
	await expect(popover.getByRole("button", { name: "关闭", exact: true })).toHaveCount(0);
	const avatar = profile.locator("[data-avatar-fallback]");
	const before = await avatar.boundingBox();
	const row = await profile.boundingBox();
	if (!before || !row) throw new Error("Expected the Bot row and avatar");
	expect(before.x - row.x).toBeGreaterThan(4);
	await profile.hover();
	await expect(profile).toHaveCSS("background-color", /^(?!rgba\(0, 0, 0, 0\)$).+$/);
	expect(await avatar.boundingBox()).toEqual(before);
	await expect(profile.getByText("AI", { exact: true })).toHaveCount(0);
	await popover.screenshot({ path: info.outputPath("bot-status-hover-inset.png") });
	await popover.getByRole("radio", { name: "设定" }).click();
	await profile.click();
	await expect(settings.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
	await expect(sideBack(page)).toBeVisible();
	await side.screenshot({ path: info.outputPath("bot-settings-minimal-header.png") });
	// The chat's single right toggle collapses it back to the chat; the status panel is not reopened.
	await page.getByRole("button", { name: "收起详情", exact: true }).click();
	await expect(side.getByRole("region", { name: bot.displayName, exact: true })).toHaveCount(0);
	await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toBeVisible();
	await expect(popover).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
});
const goal = {
	id: "goal_events",
	botId: bot.id,
	conversationId: conversation.id,
	title: "跟进项目里程碑",
	outcome: "每周整理进度与待确认事项",
	progress: null,
	nextStep: null,
	state: "active",
	system: null,
	changedAt: "2026-11-20T09:00:00Z",
};
const schedule = {
	id: "sch_1",
	conversationId: conversation.id,
	title: "每日安排摘要",
	instruction: "整理当天安排",
	action: "task",
	message: null,
	kind: "daily",
	at: "09:00",
	weekdays: [],
	timezone: "Asia/Shanghai",
	status: "active",
	nextRunAt: null,
	lastRunAt: null,
	lastResult: null,
	createdBy: "user",
	recentRuns: [],
	createdAt: "2026-11-01T00:00:00Z",
	version: 1,
	goalId: null,
	archived: false,
};

test("goal and schedule references replace one another beside their chat", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const question = message("links-01", "查看目标和提醒", true);
	await isolateChat(page, {
		items: [question, linkedReply(question, { ...goal, kind: "goal" }, { ...schedule, kind: "schedule" })],
	});
	await page.route("**/v1/goals", (route) =>
		route.fulfill({ json: { items: [goal], onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.route("**/v1/schedules/sch_1", (route) => route.fulfill({ json: schedule }));
	let pinned = false;
	await page.route("**/v1/memory/personal-records/item%3Asch_1", (route) => {
		if (route.request().method() === "PATCH") {
			pinned = route.request().postDataJSON().pinned;
			return route.fulfill({ json: { ok: true } });
		}
		return route.fulfill({ json: { id: "item:sch_1", kind: "item", schedule, pinned, saved: false } });
	});
	await page.goto("/ai");
	await page.getByRole("button", { name: /跟进项目里程碑/ }).click();
	await expect(tabBody(page)).toContainText(goal.outcome);
	await page.screenshot({ path: info.outputPath("desktop-goal-detail.png"), animations: "disabled" });
	await expect(pane(page).getByRole("heading", { name: goal.title, level: 1 })).toBeVisible();
	await sideBack(page).click();
	await page
		.getByRole("button", { name: /每日安排摘要/ })
		.first()
		.click();
	await expect(pane(page).getByRole("heading", { name: goal.title, level: 1 })).toHaveCount(0);
	await expect(tabBody(page)).not.toContainText(goal.outcome);
	await expect(pane(page).getByRole("heading", { name: "每日安排摘要", exact: true, level: 1 })).toBeVisible();
	await expect(tabBody(page)).toContainText("Asia/Shanghai");
	await page.screenshot({ path: info.outputPath("desktop-goal-and-schedule-tabs.png"), animations: "disabled" });
	const more = pane(page).getByRole("button", { name: "更多", exact: true });
	await more.click();
	await page.getByRole("menuitem", { name: "置顶到「记录」首页" }).click();
	await expect.poll(() => pinned).toBe(true);
	await more.click();
	await page.getByRole("menuitem", { name: "取消在「记录」首页置顶" }).click();
	await expect.poll(() => pinned).toBe(false);
});

test.describe("phone chat settings", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});

	test("Bot settings unwind to the original tab through back buttons and browser Back", async ({ page }) => {
		await isolateChat(page, { items: [] });
		await page.route("**/v1/channels", (r) => r.fulfill({ json: { available: true, items: [] } }));
		await page.route(`**/v1/bots/${bot.id}/soul`, (r) => r.fulfill({ json: { content: "简洁" } }));
		await page.goto(chatPath);
		const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		await openBotStatus(page);
		await status.getByRole("button", { name: "基本资料" }).click();
		await page.getByRole("button", { name: "返回", exact: true }).click();
		await expect(status.getByRole("radio", { name: "动态" })).toBeChecked();
		const preferences = status.getByRole("radio", { name: "设定" });
		await preferences.click();
		for (const label of [/^角色设定/, /^模型/, /^渠道/]) {
			await status.getByRole("button", { name: label }).click();
			await expect(page.getByRole("button", { name: "返回", exact: true })).toBeVisible();
			await page.goBack();
			await expect(preferences).toBeChecked();
		}
		await page.goBack();
		await expect(status).toHaveCount(0);
		await expect(settingsButton(page)).toBeVisible();
		await expect(page).toHaveURL(/\/ai$/);
	});
	test("browser Back respects the unsaved Bot form in one phone detail", async ({ page }, info) => {
		await isolateChat(page, { items: [] });
		await page.goto(chatPath);
		await openBotStatus(page);
		await page.getByRole("radio", { name: "设定" }).click();
		const overview = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		const editRow = overview.getByRole("button", { name: /^基本资料/ });
		await editRow.click();
		const edit = page.getByRole("dialog", { name: "基本资料", exact: true });
		const field = edit.getByRole("textbox", { name: "名字", exact: true });
		await field.fill("保留的草稿");
		await expect(edit.locator("header button")).toHaveCount(1);
		await expect(page.getByRole("tablist", { name: "详情", exact: true })).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("phone-bot-draft-detail.png"), animations: "disabled" });
		// The selected page moves alone. A blocked swipe must restore the form before browser Back.
		await expect(edit).toHaveCSS("transform", "none");
		// Focusing the name during the slide must not scroll the whole app sideways.
		expect(await page.locator("[data-layout-mode]").evaluate((shell) => shell.scrollLeft)).toBe(0);
		await page.mouse.move(6, 370);
		await page.mouse.down();
		await page.mouse.move(186, 370, { steps: 6 });
		await expect.poll(() => edit.evaluate((el) => Math.round(el.getBoundingClientRect().x))).toBe(180);
		await page.mouse.up();

		const discard = page.getByRole("dialog", { name: "放弃更改", exact: true });
		await discard.getByRole("button", { name: "取消" }).click();
		await expect(field).toHaveValue("保留的草稿");
		await page.goBack();
		await discard.getByRole("button", { name: "放弃更改" }).click();
		await expect(edit).toHaveCount(0);
		await expect(overview.getByRole("radio", { name: "设定" })).toBeChecked();
		await page.goBack();
		await expect(overview).toHaveCount(0);
		await expect(settingsButton(page)).toBeFocused();
		await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toHaveCount(0);
		await expect(page).toHaveURL(/\/ai$/);
	});

	// Group chats were paused with People and Contacts (a91a09a5c): no entry, and `/ai/:id` falls back to /ai.
	test.skip("long title, shared page back, and selection from recent and full contact lists", async ({
		page,
	}, info) => {
		const title = "一段很长的中文群聊名称用于检查标题与两个导航按钮".repeat(3);
		const added = await openGroupChat(page, title);
		const more = settingsButton(page);
		await expect(more).toBeVisible();
		const detail = page.locator('[data-page-layer="detail"]');
		await expect
			.poll(() => detail.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41))
			.toBeCloseTo(0, 2);
		const header = detail.locator("[data-shell-topbar]");
		const backBox = await header.getByRole("button", { name: "返回", exact: true }).boundingBox();
		const moreBox = await more.boundingBox();
		const titleBox = await header.getByText(title, { exact: true }).boundingBox();
		if (!backBox || !moreBox || !titleBox) throw new Error("The top bar should show its title and both controls");
		expect(backBox.x).toBeGreaterThanOrEqual(0);
		expect(backBox.x + backBox.width).toBeLessThanOrEqual(titleBox.x);
		expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(moreBox.x);
		expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(390);
		await more.press("Enter");

		const panel = page.getByRole("dialog", { name: title, exact: true });
		await expect(panel).toHaveAttribute("data-page-side", "right");
		await expect.poll(() => panel.evaluate((node) => Math.round(node.getBoundingClientRect().left))).toBe(0);
		const titleRow = panel.getByRole("button", { name: "修改群名" });
		await expect(titleRow.locator("[data-avatar-fallback]")).toHaveCount(2);
		await expect(titleRow.locator("xpath=ancestor::ul[1]")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expectBottomAction(panel);
		await page.screenshot({ path: info.outputPath("phone-group-settings.png") });
		const members = await expectMembersChevron(panel);
		await members.tap();
		await expectMemberListAndBack(page, members, true);

		const add = panel.getByRole("button", { name: "添加成员", exact: true });
		await add.press("Enter");
		const picker = memberPicker(page);
		await expect(picker).toHaveAttribute("data-page-side", "right");
		await expect.poll(() => picker.evaluate((node) => Math.round(node.getBoundingClientRect().left))).toBe(0);
		await expect(picker).toBeFocused();
		await picker.getByRole("button", { name: "返回", exact: true }).click();
		await expect(picker).toHaveCount(0);
		await expect(add).toBeFocused();
		await add.press("Enter");

		const recentList = picker.getByRole("group", { name: "最近联系人" });
		const all = picker.getByRole("group", { name: "全部联系人" });
		await expect(recentList.getByRole("checkbox", { name: recent.displayName })).toBeVisible();
		await expect.poll(() => picker.evaluate((node) => Math.round(node.getBoundingClientRect().left))).toBe(0);
		await page.screenshot({ path: info.outputPath("phone-add-members.png") });
		await recentList.getByText(recent.displayName).click();
		await expect(all.getByRole("checkbox", { name: recent.displayName })).toBeChecked();
		await all.getByText(botContact.displayName).click();
		await picker.getByRole("button", { name: "添加", exact: true }).click();
		expect(added).toEqual([[recent.id, botContact.id]]);
		await expect(picker).toHaveCount(0);
		await expect(panel).toBeVisible();
		await panel.getByRole("button", { name: "返回", exact: true }).click();
		await expect(panel).toHaveCount(0);
		await expect(more).toBeFocused();
	});
});

import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { bot, conversation, isolateChat, openBotStatus, person } from "./chat-fixture.ts";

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
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [group, recentChat] } }));
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [person, bot, recent, botContact] } }));
	const added: string[][] = [];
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
	await page.goto(`/messages/${group.id}`);
	return added;
}

const settingsButton = (page: Page) => page.getByRole("button", { name: "聊天设置", exact: true });
const chatIdentity = (page: Page) => page.locator("[data-chat-identity]");
const botDetails = async (page: Page) => {
	await page.locator("[data-chat-agent-identity]").click();
};
const pane = (page: Page) => page.locator("[data-detail-pane]");
const tabBody = (page: Page) => pane(page).locator("[data-detail-tab-panel]:visible");
const memberPicker = (page: Page) => page.getByRole("dialog", { name: "添加成员", exact: true });

async function expectCloseOnly(panel: Locator) {
	const header = panel.locator(":scope > [data-shell-topbar]");
	await expect(header.getByRole("button")).toHaveCount(1);
	await expect(header.getByRole("button", { name: "关闭", exact: true })).toBeVisible();
	await expect(header.getByRole("tablist")).toHaveCount(0);
	await expect(header).toHaveCSS("border-bottom-width", "0px");
}

async function expectMembersChevron(panel: Locator) {
	const entry = panel.getByRole("button", { name: "全部成员", exact: true });
	await expect(entry.locator("svg.lucide-chevron-right")).toBeVisible();
	await expect(entry).toHaveText("");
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
	const panelBox = await panel.boundingBox();
	const footerBox = await footer.boundingBox();
	if (!panelBox || !footerBox) throw new Error("The group view and its dissolve action must be visible");
	expect(panelBox.y + panelBox.height - footerBox.y - footerBox.height).toBeLessThanOrEqual(48);
}

test("private chat identity opens the peer card and Bot details with separate settings pages", async ({
	page,
}, info) => {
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
	const visitChat: Conversation = {
		...recentChat,
		id: "remote-bot-visit",
		members: [person, recent, botContact].map(participant),
		visit: { id: "remote-visit", role: "visitor", state: "open", trialSent: 0, trialLimit: 5, botId: botContact.id },
	};
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [conversation, recentChat, visitChat] } }),
	);
	await page.route(`**/v1/members/${recent.handle}`, (route) =>
		route.fulfill({ json: { card: { ...recent, owner: null }, relation: "contact", conversationId: recentChat.id } }),
	);
	await page.route(`**/v1/members/${botContact.handle}`, (route) =>
		route.fulfill({ json: { card: { ...botContact, owner: null }, relation: "none", conversationId: visitChat.id } }),
	);
	await page.goto(`/messages/${recentChat.id}`);
	// The chat title and ellipsis both open the same private-chat card.
	await chatIdentity(page).click();
	const card = tabBody(page);
	await expect(card.getByRole("heading", { name: recent.displayName })).toBeVisible();
	await pane(page)
		.getByRole("button", { name: `关闭 ${recent.displayName}`, exact: true })
		.click();
	await expect(card).toHaveCount(0);
	await settingsButton(page).click();
	await expect(card.getByRole("heading", { name: recent.displayName })).toBeVisible();
	await expect(card.getByRole("switch", { name: "消息免打扰" })).toBeVisible();
	await page.goto("/messages/main");
	await botDetails(page);
	const detail = tabBody(page);
	await expect(detail.getByRole("heading", { name: "Bot 设置", exact: true })).toBeVisible();
	await expect(detail.getByRole("textbox")).toHaveCount(0);
	await expect(detail.getByRole("button", { name: "删除 Bot" })).toHaveCount(0);
	expect(channelReads).toBe(0);
	await capture(detail, "desktop-bot-detail.png");
	await detail.getByRole("button", { name: /^基本资料/ }).click();
	const edit = pane(page).getByRole("region", { name: "基本资料" });
	const sideBack = pane(page).getByRole("button", { name: "返回", exact: true });
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
	await capture(edit, "desktop-bot-edit.png");
	await edit.getByRole("textbox", { name: "名字", exact: true }).fill("未提交的名字");
	const discard = page.getByRole("dialog", { name: "放弃更改", exact: true });
	await sideBack.click();
	await discard.getByRole("button", { name: "取消" }).click();
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue("未提交的名字");
	await sideBack.click();
	await discard.getByRole("button", { name: "放弃更改" }).click();
	await expect(edit).toHaveCount(0);
	await expect(page).toHaveURL(/\/messages\/main$/);
	await detail.getByRole("button", { name: /^基本资料/ }).click();
	await expect(edit.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
	await edit.getByRole("textbox", { name: "名字", exact: true }).fill(rename);
	await edit.getByRole("button", { name: "沙色" }).click();
	await edit.getByRole("button", { name: "保存资料", exact: true }).click();
	await expect(edit).toHaveCount(0);
	// The rename lands on the identity detail without opening Bot status.
	await expectCloseOnly(pane(page));
	await expect(detail.getByRole("region", { name: rename, exact: true })).toBeVisible();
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
	await sideBack.click();
	await expect(channel).toHaveCount(0);
	await expect(feishu).toBeFocused();
	await sideBack.click();
	await expect(channels).toHaveCount(0);
	await expect(detail.getByRole("button", { name: /^渠道/ })).toBeFocused();
	await page.goto(`/messages/${visitChat.id}`);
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

for (const width of [1440, 600]) {
	test(`Bot settings at ${width}px has only untitled Back and Close when opened from status`, async ({
		page,
	}, info) => {
		await page.setViewportSize({ width, height: 820 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await isolateChat(page, { items: [] });
		await page.goto("/messages/main");
		await openBotStatus(page);
		const side = pane(page);
		const header = side.locator(":scope > [data-shell-topbar]");
		const popover = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		const profile = popover.getByRole("button", { name: "Bot 设置", exact: true });
		const settings = side.getByRole("region", { name: bot.displayName, exact: true });
		await expect(popover.getByRole("button", { name: "关闭", exact: true })).toBeVisible();
		const avatar = profile.locator("[data-avatar-fallback]");
		const before = await avatar.boundingBox();
		const row = await profile.boundingBox();
		if (!before || !row) throw new Error("Expected the Bot row and avatar");
		expect(before.x - row.x).toBeGreaterThan(4);
		await profile.hover();
		await expect(profile).toHaveCSS("background-color", /^(?!rgba\(0, 0, 0, 0\)$).+$/);
		expect(await avatar.boundingBox()).toEqual(before);
		await expect(profile.getByText("AI", { exact: true })).toHaveCSS("white-space", "nowrap");
		if (width === 1440) {
			await popover.screenshot({ path: info.outputPath("bot-status-hover-inset.png") });
		}
		await profile.click();
		await expect(settings.getByRole("button", { name: /^基本资料/ })).toBeVisible();
		await expect(settings.getByText(bot.displayName, { exact: true })).toBeVisible();
		await expect(header.getByRole("button")).toHaveCount(2);
		await expect(header.getByRole("tablist")).toHaveCount(0);
		await expect(header).toHaveText("");
		await expect(header).toHaveCSS("border-bottom-width", "0px");
		await expect(side.locator("[data-frame-header]:visible")).toHaveCount(0);
		await side.screenshot({ path: info.outputPath(`bot-settings-minimal-header-${width}.png`) });
		await header.getByRole("button", { name: "返回", exact: true }).click();
		await expect(popover).toBeVisible();
		await expect(popover.locator(":focus")).toHaveCount(1);
		await profile.click();
		await header.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(settings).toHaveCount(0);
		await expect(page).toHaveURL(/\/messages\/main$/);
	});
}

for (const width of [1440, 600]) {
	test(`desktop ${width}px preserves the detail and a centered contact picker`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		await openGroupChat(page);
		await expect(settingsButton(page)).toBeVisible();
		if (width === 1440) await page.screenshot({ path: info.outputPath("desktop-chat-header.png") });
		await settingsButton(page).click();
		const panel = tabBody(page);
		await expect(panel).toBeVisible();
		await expect(panel.getByRole("switch", { name: "消息免打扰" })).toBeVisible();
		await expect
			.poll(() =>
				pane(page).evaluate((node) => {
					const parent = node.parentElement;
					if (!parent) return Number.POSITIVE_INFINITY;
					return Math.abs(
						innerWidth - node.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(parent).paddingRight),
					);
				}),
			)
			.toBeLessThan(0.5);
		const titleRow = panel.getByRole("button", { name: "修改群名" });
		await expect(titleRow.locator("[data-avatar-fallback]")).toHaveCount(2);
		await expect(titleRow.locator("xpath=ancestor::ul[1]")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expectBottomAction(panel);
		await expectCloseOnly(pane(page));
		if (width === 1440) await pane(page).screenshot({ path: info.outputPath("yonder-group-panel.png") });
		await page.screenshot({
			path: info.outputPath(width === 1440 ? "desktop-group-settings.png" : "desktop-narrow-group-settings.png"),
			animations: "disabled",
		});

		const members = await expectMembersChevron(panel);
		await members.press("Enter");
		await expectMemberListAndBack(page, members);

		await panel.getByRole("button", { name: "添加成员", exact: true }).click();
		const picker = memberPicker(page);
		await expect(picker.getByRole("heading", { name: "添加成员", exact: true })).toBeVisible();
		const center = await picker.evaluate((node) => {
			const { left, right } = node.getBoundingClientRect();
			return (left + right) / 2;
		});
		expect(center).toBeCloseTo(width / 2, 0);
		await expect(picker.getByRole("group", { name: "最近联系人" }).getByText(recent.displayName)).toBeVisible();
		await expect(picker.getByRole("group", { name: "全部联系人" }).getByText(botContact.displayName)).toBeVisible();
		await expect(picker.getByText(bot.displayName, { exact: true })).toHaveCount(0);
		if (width === 1440) await page.screenshot({ path: info.outputPath("desktop-add-members.png") });

		await picker.getByRole("button", { name: "关闭", exact: true }).click();
		await expect(picker).toHaveCount(0);
		if (width === 1440) {
			const main = page.locator('[data-page-layer="detail"]');
			await expect(main).not.toHaveAttribute("inert");
			const bounds = await Promise.all([main.locator("main").boundingBox(), pane(page).boundingBox()]);
			const [chatBounds, paneBounds] = bounds;
			if (!chatBounds || !paneBounds) throw new Error("Both desktop cards must be visible");
			expect(chatBounds.y).toBe(paneBounds.y);
			expect(chatBounds.height).toBe(paneBounds.height);
			expect(chatBounds.x + chatBounds.width).toBeLessThan(paneBounds.x);
			await expect(pane(page)).toHaveCSS(
				"border-top-left-radius",
				await main.locator("main").evaluate((node) => getComputedStyle(node).borderTopLeftRadius),
			);
			const splitter = page.getByRole("separator", { name: "调整详情窗格宽度" });
			const widthBefore = Number(await splitter.getAttribute("aria-valuenow"));
			await splitter.press("ArrowLeft");
			await expect(splitter).toHaveAttribute("aria-valuenow", String(widthBefore + 16));
			await panel.getByRole("button", { name: "全部成员", exact: true }).click();
			await panel.getByRole("button", { name: `${bot.displayName} @${bot.handle}`, exact: true }).click();
			// A member Bot's status opens within the group and keeps the child-page Back control.
			await expect(pane(page).getByRole("button", { name: "Bot 设置", exact: true })).toBeVisible();
			await expectCloseOnly(pane(page));
			await page.screenshot({ path: info.outputPath("desktop-group-and-bot-tabs.png"), animations: "disabled" });
			await pane(page).getByRole("button", { name: "返回", exact: true }).click();
			await expect(panel.getByRole("region", { name: "全部成员", exact: true })).toBeVisible();
			await pane(page).getByRole("button", { name: "返回", exact: true }).click();
		}
		await expectCloseOnly(pane(page));
		await pane(page).locator(":scope > [data-shell-topbar]").getByRole("button", { name: "关闭", exact: true }).click();
		await expect(tabBody(page)).toHaveCount(0);
		await chatIdentity(page).click();
		await expectCloseOnly(pane(page));
	});
}

test("goal and schedule details remain separate tabs beside their task list", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await isolateChat(page, { items: [] });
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
	await page.route("**/v1/goals", (route) =>
		route.fulfill({ json: { items: [goal], onboarding: { version: 1, disabled: false } } }),
	);
	await page.route("**/v1/schedules", (route) => route.fulfill({ json: { items: [schedule] } }));
	await page.route("**/v1/schedules/sch_1", (route) => route.fulfill({ json: schedule }));
	await page.goto("/tasks/scheduled");
	await page.getByRole("button", { name: /跟进项目里程碑/ }).click();
	await expect(tabBody(page)).toContainText(goal.outcome);
	await page.screenshot({ path: info.outputPath("desktop-goal-detail.png"), animations: "disabled" });
	await page
		.getByRole("button", { name: /每日安排摘要/ })
		.first()
		.click();
	await expect(pane(page).getByRole("tab")).toHaveCount(2);
	await expect(pane(page).getByRole("tab", { name: "每日安排摘要", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(tabBody(page)).toContainText("Asia/Shanghai");
	await page.screenshot({ path: info.outputPath("desktop-goal-and-schedule-tabs.png"), animations: "disabled" });
});

test.describe("phone chat settings", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});

	test("browser Back respects the unsaved Bot form in one phone detail", async ({ page }, info) => {
		await isolateChat(page, { items: [] });
		await page.goto("/messages/main");
		const entry = page.locator("[data-chat-agent-identity]");
		await entry.click();
		const overview = page.getByRole("dialog", { name: bot.displayName, exact: true });
		const editRow = overview.getByRole("button", { name: /^基本资料/ });
		await editRow.click();
		const edit = page.getByRole("dialog", { name: "基本资料", exact: true });
		const field = edit.getByRole("textbox", { name: "名字", exact: true });
		await field.fill("保留的草稿");
		await expect(edit.locator("header button")).toHaveCount(1);
		await expect(page.getByRole("tablist", { name: "详情", exact: true })).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("phone-bot-draft-detail.png"), animations: "disabled" });
		await page.goBack();
		const discard = page.getByRole("dialog", { name: "放弃更改", exact: true });
		await discard.getByRole("button", { name: "取消" }).click();
		await expect(field).toHaveValue("保留的草稿");
		await page.goBack();
		await discard.getByRole("button", { name: "放弃更改" }).click();
		await expect(edit).toHaveCount(0);
		await expect(editRow).toBeFocused();
		await page.goBack();
		await expect(overview).toHaveCount(0);
		await expect(page.getByRole("dialog", { name: "Bot 状态", exact: true })).toHaveCount(0);
		await expect(entry).toBeFocused();
		await expect(page).toHaveURL(/\/messages\/main$/);
	});

	test("a public Bot visitor reaches only the existing public identity or status", async ({ page }, info) => {
		const visit = {
			...recentChat,
			id: "public-bot-visit",
			members: [person, recent, botContact].map(participant),
			visit: { id: "public-visit", role: "visitor", state: "open", trialSent: 0, trialLimit: 5, botId: botContact.id },
		} satisfies Conversation;
		await isolateChat(page, { items: [] });
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, visit] } }));
		await page.route(`**/v1/members/${botContact.handle}`, (route) =>
			route.fulfill({ json: { card: { ...botContact, owner: null }, relation: "none", conversationId: visit.id } }),
		);
		await page.goto(`/messages/${visit.id}`);
		const header = page.locator('[data-page-layer="detail"] [data-floating-frame-header]');
		await expect(header.locator("[data-chat-agent-name]")).toHaveCSS("box-shadow", /rgba?\(/);
		await page.screenshot({ path: info.outputPath("phone-public-bot-header.png"), animations: "disabled" });
		// A visitor's Bot chat opens Bot status from the header; the Bot's own card is inside it.
		const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
		await openBotStatus(page);
		await expect(status.getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
		await expect(status.getByRole("button", { name: "Bot 设置", exact: true })).toHaveCount(0);
		await status.getByRole("button", { name: "资料", exact: true }).click();
		const card = page.getByRole("dialog", { name: botContact.displayName, exact: true });
		await expect(card.getByRole("heading", { name: botContact.displayName })).toBeVisible();
		await expect(card.getByRole("button", { name: /基本资料|删除 Bot|重启 Bot|清空历史聊天/ })).toHaveCount(0);
		await page.screenshot({ path: info.outputPath("phone-public-bot-card.png"), animations: "disabled" });
	});

	test("long title, shared page back, and selection from recent and full contact lists", async ({ page }, info) => {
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

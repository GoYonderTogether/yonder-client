import { expect, type Page, test } from "@playwright/test";
import type { Conversation, ConversationMember, Message } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

const now = new Date("2026-12-05T10:00:00Z");
const [me, ownBot] = conversation.members;
if (!me || !ownBot) throw new Error("Expected the fixture owner and Bot");
const friend = {
	memberId: "menu-context-friend",
	kind: "person",
	handle: "fixturefriend",
	displayName: "测试联系人",
	avatarUrl: null,
} satisfies ConversationMember;
const visitingBot: ConversationMember = {
	...ownBot,
	memberId: "menu-context-visited-bot",
	handle: "fixturevisitbot",
	displayName: "测试接待 Bot",
	botOwner: { handle: friend.handle, displayName: friend.displayName },
};
const direct = (peer: ConversationMember): Conversation => ({
	...conversation,
	isPrimary: false,
	members: [me, peer],
});
const group = (ownerId: string): Conversation => ({
	...direct(friend),
	kind: "group",
	title: "消息菜单测试群",
	members: [me, ownBot, friend],
	ownerId,
});
const visiting: Conversation = {
	...direct(visitingBot),
	visit: {
		id: "menu-context-visit",
		role: "visitor",
		state: "open",
		trialSent: 0,
		trialLimit: 5,
		botId: visitingBot.memberId,
	},
};

const item = (suffix: string, author: ConversationMember, recent = false): Message => ({
	...message(`context-${suffix}`, `测试消息 ${suffix}`, author.memberId === person.id),
	senderId: author.memberId,
	senderKind: author.kind,
	createdAt: new Date(now.getTime() - (recent ? 60_000 : 600_000)).toISOString(),
});

interface MenuCase {
	item: Message;
	mention?: boolean;
	feedback?: boolean;
	recall?: boolean;
	deleteForBoth?: boolean;
}

const scenarios: { title: string; chat: Conversation; cases: MenuCase[] }[] = [
	{
		title: "owned Bot direct chat",
		chat: conversation,
		cases: [
			{ item: item("01", ownBot), feedback: true, deleteForBoth: true },
			{ item: item("02", me, true), deleteForBoth: true },
		],
	},
	{
		title: "other user's Bot visit",
		chat: visiting,
		cases: [{ item: item("03", visitingBot), feedback: true }, { item: item("04", me, true) }],
	},
	{
		title: "human direct chat",
		chat: direct(friend),
		cases: [{ item: item("05", friend) }, { item: item("06", me, true), recall: true }, { item: item("07", me) }],
	},
	{
		title: "group owner",
		chat: group(person.id),
		cases: [
			{ item: item("08", friend), mention: true, recall: true },
			{ item: item("09", ownBot), mention: true, feedback: true, recall: true },
			{ item: item("10", me), recall: true },
		],
	},
	{
		title: "group member",
		chat: group(friend.memberId),
		cases: [
			{ item: item("11", friend), mention: true },
			{ item: item("12", ownBot), mention: true, feedback: true },
			{ item: item("13", me, true), recall: true },
			{ item: item("14", me) },
		],
	},
];

async function expectMenu(page: Page, scenario: MenuCase, screenshot?: string) {
	const bubble = page.getByRole("log").locator(`[data-message-id="${scenario.item.id}"] .message-bubble`);
	await bubble.click({ button: "right" });
	const menu = page.getByRole("menu", { name: "消息菜单" });
	const groups = menu.locator("[data-message-menu-group]");
	const expected: [name: string, actions: string[]][] = [
		["content", ["复制"]],
		["conversation", ["引用", ...(scenario.mention ? ["@Ta"] : [])]],
		["organize", ["转发", "多选"]],
		...(scenario.feedback ? [["feedback", ["点赞", "点踩"]] as [string, string[]]] : []),
		["manage", [...(scenario.recall ? ["撤回"] : []), scenario.deleteForBoth ? "删除" : "仅为我删除"]],
	];
	await expect(menu.getByRole("menuitem")).toHaveText(expected.flatMap(([, actions]) => actions));
	await expect(groups).toHaveCount(expected.length);
	for (const [index, [name, actions]] of expected.entries()) {
		await expect(groups.nth(index)).toHaveAttribute("data-message-menu-group", name);
		await expect(groups.nth(index).getByRole("menuitem")).toHaveText(actions);
	}
	if (scenario.mention) {
		await expect(
			menu.getByRole("menuitem", { name: "@Ta", exact: true }).locator(".message-context-icon-slot"),
		).toBeEmpty();
	}
	if (screenshot) await page.screenshot({ path: screenshot, animations: "disabled" });
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
}

for (const { chat, cases, title } of scenarios) {
	test(`message menu groups preserve permissions in ${title}`, async ({ page }, info) => {
		await page.clock.setFixedTime(now);
		await isolateChat(page, { items: cases.map((entry) => entry.item), locale: "zh-CN" });
		await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [chat] } }));
		await page.goto(`/messages/${chat.id}`);
		for (const entry of cases) {
			await expectMenu(
				page,
				entry,
				entry.item.id === "context-09" ? info.outputPath("grouped-desktop-menu.png") : undefined,
			);
		}
	});
}

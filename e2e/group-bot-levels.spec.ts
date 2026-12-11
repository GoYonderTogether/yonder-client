import { expect, type Page, test } from "@playwright/test";
import type { Conversation, ConversationMember, Member } from "@yonder/protocol";
import { bot, isolateChat, person } from "./chat-fixture.ts";

// The other side of the group: a person and the two Bots they brought in.
const lin: Member = {
	...person,
	id: "chat-lin",
	handle: "xiaolin",
	displayName: "小林",
};
const linActive: Member = {
	...person,
	id: "chat-lin-active",
	kind: "bot",
	handle: "xiaolin-bot",
	displayName: "小林助理",
	ownerId: lin.id,
	isDefault: true,
};
const linQuiet: Member = {
	...person,
	id: "chat-lin-quiet",
	kind: "bot",
	handle: "xiaolin-notes",
	displayName: "小林的记事 Bot",
	ownerId: lin.id,
};

const otherCandidate = { ...bot, id: "chat-owner-extra", handle: "owner-extra", displayName: "群主的另一个 Bot" };

const pane = (page: Page) => page.locator("[data-detail-pane]");
const settingsButton = (page: Page) => page.locator("[data-chat-identity]");
const ownSwitch = (page: Page, name = bot.displayName) => page.getByRole("switch", { name: `${name} 主动参与` });

function seat(member: Member): ConversationMember {
	return {
		memberId: member.id,
		kind: member.kind,
		handle: member.handle,
		displayName: member.displayName,
		avatarUrl: member.avatarUrl,
	};
}

/** A Bot that belongs to someone else, the only case the server puts an owner on the seat for. */
const foreign = (owner: Member) => ({
	botOwner: { handle: owner.handle, displayName: owner.displayName },
});

/**
 * The group as one member sees it. The server names a Bot's owner on the seat only when it belongs to
 * someone else, so the viewer's own Bot carries no `botOwner` — that is exactly the rule the panel uses.
 */
function groupFor(viewer: Member, ownBotLevel: "high" | "normal" = "normal"): Conversation {
	const mine = viewer.id === person.id;
	return {
		id: "chat-weekend",
		kind: "group",
		isPrimary: false,
		title: "周末旅行群",
		ownerId: person.id,
		members: [
			{ ...seat(person), role: "owner" },
			{
				...seat(bot),
				role: "member",
				groupLevel: mine ? ownBotLevel : "high",
				...(mine ? {} : foreign(person)),
			},
			{ ...seat(lin), role: "member" },
			{
				...seat(linActive),
				role: "member",
				groupLevel: "high",
				...(viewer.id === lin.id ? {} : foreign(lin)),
			},
		],
		lastMessageAt: "2026-11-30T10:00:00Z",
		unreadCount: 0,
		pinned: false,
		version: 3,
		groupBotPayer: "mentioner",
	};
}

/**
 * Opens the group's 群资料 on an isolated API. The level call answers with the conversation the server
 * would return, so the switch follows the record rather than the click; `onLevel` may refuse it instead.
 */
async function openGroupInfo(
	page: Page,
	options: { me?: Member; group?: Conversation; onLevel?: () => Promise<{ status: number; json: unknown }> } = {},
) {
	// Group chats and the People surfaces were paused in a91a09a5c; the frame resolves only own-Bot
	// direct chats, so a group has no route at /ai/:id. Covered per-member Bot levels in a group's 群资料.
	test.skip(true, "Group chats paused in a91a09a5c: a group conversation renders 这个页面不存在");
	const me = options.me ?? person;
	let current = options.group ?? groupFor(me);
	await isolateChat(page, { items: [] });
	const levels: { botMemberId: string; level: string }[] = [];
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [current] } }));
	// A Bot the viewer owns but has not brought into this group; 添加我的 Bot only exists while one is left.
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({ json: { items: [person, bot, lin, linActive, linQuiet, otherCandidate] } }),
	);
	await page.route("**/v1/me", (route) =>
		route.fulfill({
			json: {
				member: me,
				bot: me.id === person.id ? bot : linActive,
				hasPassword: true,
				signInMethods: [],
				settings: { locale: "zh-CN", theme: "light" },
			},
		}),
	);
	await page.route("**/v1/conversations/*/members/*/level", async (route) => {
		expect(route.request().method()).toBe("PUT");
		const botMemberId = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		const { level } = route.request().postDataJSON() as { level: "high" | "normal" };
		levels.push({ botMemberId, level });
		const refused = await options.onLevel?.();
		if (refused) return route.fulfill({ status: refused.status, json: refused.json });
		current = {
			...current,
			members: current.members.map((member) =>
				member.memberId === botMemberId ? { ...member, groupLevel: level } : member,
			),
			version: current.version + 1,
		};
		return route.fulfill({ json: current });
	});
	await page.goto(`/messages/${current.id}`);
	await settingsButton(page).click();
	await expect(pane(page)).toBeVisible();
	return { levels, group: () => current };
}

for (const width of [1440, 390]) {
	test.describe(`${width}px group Bot levels`, () => {
		test.use({
			viewport: { width, height: width === 390 ? 844 : 900 },
			isMobile: width === 390,
			hasTouch: width === 390,
		});

		test("the owner raises their own Bot only after confirming, and lowers it at once", async ({ page }) => {
			const { levels } = await openGroupInfo(page);
			const toggle = ownSwitch(page);
			await expect(toggle).toHaveCount(1);
			await expect(toggle).not.toBeChecked();

			await toggle.click();
			const dialog = page.getByRole("dialog", { name: `让 ${bot.displayName} 主动参与这个群？` });
			await expect(dialog).toBeVisible();
			await expect(dialog).toContainText("私人记忆");
			// Nothing is saved until the owner says so.
			expect(levels).toEqual([]);

			await dialog.getByRole("button", { name: "取消", exact: true }).click();
			await expect(dialog).toHaveCount(0);
			await expect(toggle).not.toBeChecked();
			expect(levels).toEqual([]);

			await toggle.click();
			await page
				.getByRole("dialog", { name: `让 ${bot.displayName} 主动参与这个群？` })
				.getByRole("button", { name: "开启", exact: true })
				.click();
			await expect(toggle).toBeChecked();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			expect(levels).toEqual([{ botMemberId: bot.id, level: "high" }]);

			// Turning it off is an ordinary save: no second confirmation.
			await toggle.click();
			await expect(toggle).not.toBeChecked();
			await expect(page.getByRole("dialog")).toHaveCount(0);
			expect(levels).toEqual([
				{ botMemberId: bot.id, level: "high" },
				{ botMemberId: bot.id, level: "normal" },
			]);
		});

		test("a failed save keeps the server's level and says why under the row", async ({ page }) => {
			const { levels } = await openGroupInfo(page, {
				group: groupFor(person, "high"),
				onLevel: async () => ({
					status: 409,
					json: { error: { code: "conversation_closed", message: "the group is closed" } },
				}),
			});
			const toggle = ownSwitch(page);
			await expect(toggle).toBeChecked();
			await toggle.click();
			await expect(page.getByRole("alert")).toHaveText("这个群聊已关闭，不能发消息。");
			await expect(toggle).toBeChecked();
			expect(levels).toEqual([{ botMemberId: bot.id, level: "normal" }]);
		});

		test("a plain member switches only their own Bot, never someone else's", async ({ page }, info) => {
			const { levels } = await openGroupInfo(page, { me: lin, group: groupFor(lin) });
			const titleRow = pane(page).getByText("周末旅行群", { exact: true });
			await expect(titleRow.locator("xpath=ancestor::ul[1]")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			if (width === 1440)
				await pane(page).screenshot({ path: info.outputPath("group-info-title-no-fill.png"), animations: "disabled" });
			// The owner's Bot sits in the group with an active level; the viewer still gets no switch for it.
			await expect(ownSwitch(page, bot.displayName)).toHaveCount(0);
			await expect(ownSwitch(page, linActive.displayName)).toHaveCount(1);
			await expect(ownSwitch(page, linQuiet.displayName)).toHaveCount(0);
			const add = pane(page).getByRole("button", { name: "添加我的 Bot", exact: true });
			await expect(add).toBeVisible();
			await expect(pane(page).getByText("群管理", { exact: true })).toHaveCount(0);
			await expect(pane(page).getByRole("button", { name: "转让群主", exact: true })).toHaveCount(0);
			await expect(pane(page).getByRole("button", { name: "退出群聊", exact: true })).toBeVisible();
			await expect(pane(page).getByRole("button", { name: "解散群聊", exact: true })).toHaveCount(0);

			// The member's Bot already takes part actively, so turning it back on is a lowering, then a raise.
			await expect(ownSwitch(page, linActive.displayName)).toBeChecked();
			await ownSwitch(page, linActive.displayName).click();
			await expect(ownSwitch(page, linActive.displayName)).not.toBeChecked();
			expect(levels).toEqual([{ botMemberId: linActive.id, level: "normal" }]);
			await add.click();
			await expect(page.getByRole("checkbox", { name: linQuiet.displayName, exact: true })).toBeVisible();
			await expect(page.getByRole("checkbox", { name: otherCandidate.displayName, exact: true })).toHaveCount(0);
		});

		test("全部成员 marks every active Bot and leaves the rest plain", async ({ page }) => {
			await openGroupInfo(page, { group: groupFor(person, "high") });
			await page.getByRole("button", { name: "全部成员", exact: true }).click();
			const list = page.getByRole("region", { name: "全部成员" });
			await expect(list).toBeVisible();
			const row = (name: string) => list.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
			await expect(row(person.displayName)).toContainText("群主 · 你");
			await expect(row(bot.displayName)).toContainText("主动参与");
			await expect(row(linActive.displayName)).toContainText("主动参与");
			await expect(row(lin.displayName)).not.toContainText("主动参与");
		});
	});
}

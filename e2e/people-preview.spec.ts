import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation, FriendRequest, Message } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { peopleShell } from "./fixtures/people-shell.ts";

const lin = { ...person, id: "friend-a", displayName: "林晓", handle: "linxiao" };
const chen = { ...person, id: "friend-b", displayName: "陈悦", handle: "chenyue" };
const direct: Conversation = {
	...conversation,
	id: "friend-chat",
	isPrimary: false,
	pinned: false,
	members: [
		{ ...person, memberId: person.id },
		{ ...lin, memberId: lin.id },
	],
};
const group: Conversation = {
	...direct,
	id: "group-chat",
	kind: "group",
	title: null,
	ownerId: person.id,
	members: [...direct.members, { ...chen, memberId: chen.id }],
};
const bodyText = "确认后才转发的内容";
const source = message("source-01", bodyText);
const sendText = "只发给当前会话";
async function isolatePeople(page: Page, pending = false, noContacts = false) {
	await peopleShell(page);
	const api = await isolateChat(page, { items: [source] });
	const messages: Message[] = [];
	const posted: string[] = [];
	const forwarded: string[] = [];
	let created = false;
	let request: FriendRequest = {
		id: "application",
		sender: lin,
		recipient: person,
		status: pending ? "pending" : "accepted",
		createdAt: lin.createdAt,
		acceptedAt: pending ? null : lin.createdAt,
		version: 1,
	};
	await page.route("**/v1/contacts", (route) =>
		route.fulfill({
			json: { items: noContacts ? [bot] : [bot, chen, ...(request.status === "accepted" ? [lin] : [])] },
		}),
	);
	function summary(chat: Conversation): Conversation {
		const last = messages.findLast((m) => m.conversationId === chat.id);
		if (!last) return chat;
		return {
			...chat,
			lastMessageAt: last.createdAt,
			lastMessage: { body: last.body, senderKind: last.senderKind, createdAt: last.createdAt },
		};
	}
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({
			json: {
				items: [
					conversation,
					...(request.status === "accepted" ? [summary(direct)] : []),
					...(created ? [summary(group)] : []),
				],
			},
		}),
	);
	await page.route("**/v1/friend-requests**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/application/accept")) {
			request = { ...request, status: "accepted", acceptedAt: lin.createdAt, version: 2 };
			return route.fulfill({ json: { request, conversation: direct } });
		}
		return route.fulfill({ json: path.endsWith("/application") ? { request } : { items: [request] } });
	});
	await page.route("**/v1/conversations/groups", (route) => {
		created = true;
		return route.fulfill({ json: group });
	});
	await page.route("**/v1/conversations/*/messages*", (route) => {
		const id = new URL(route.request().url()).pathname.split("/")[3] ?? "";
		if (route.request().method() === "POST") {
			posted.push(id);
			const { body, clientNonce } = route.request().postDataJSON();
			const saved = { ...message("sent-02", body, true), conversationId: id, clientNonce };
			messages.push(saved);
			return route.fulfill({ json: { message: saved, clientNonce } });
		}
		if (id === conversation.id) return route.fallback();
		return route.fulfill({
			json: { items: messages.filter((m) => m.conversationId === id), nextCursor: null, hasMore: false },
		});
	});
	await page.route("**/v1/messages/source-01/forward", (route) => {
		const { conversationId, clientNonce } = route.request().postDataJSON();
		forwarded.push(conversationId);
		const saved = { ...message("copy-03", source.body, true), conversationId, clientNonce };
		messages.push(saved);
		return route.fulfill({ json: { message: saved, clientNonce } });
	});
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	return { api, posted, forwarded };
}

const actionPage = (page: Page, title: string) =>
	page
		.locator("[data-shell-frame]")
		.filter({ has: page.locator("[data-shell-topbar]").getByText(title, { exact: true }) });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function send(page: Page, id: string, posted: string[]) {
	await expect(page).toHaveURL(new RegExp(`/people/${id}$`));
	await page.locator("textarea.composer-text").fill(sendText);
	const saved = page.waitForResponse(
		(r) => r.url().endsWith(`/v1/conversations/${id}/messages`) && r.request().method() === "POST",
	);
	await button(page, "发送").click();
	expect((await saved).ok()).toBeTruthy();
	await expect(page.getByRole("log").getByText(sendText, { exact: true })).toBeVisible();
	expect(posted).toEqual([id]);
	await page.reload();
	await expect(page.getByRole("log").getByText(sendText, { exact: true })).toBeVisible();
	await expect(page.getByRole("log").getByText(bodyText)).toHaveCount(0);
}

for (const mobile of [false, true]) {
	test.describe(mobile ? "Phone people" : "Desktop people", () => {
		test.use(
			mobile
				? {
						viewport: { width: 390, height: 844 },
						hasTouch: true,
						isMobile: true,
						userAgent: devices["iPhone 15"].userAgent,
					}
				: { viewport: { width: 1180, height: 760 } },
		);
		test("accept a friend, send to them, reload and receive a live reply", async ({ page }) => {
			const { api, posted } = await isolatePeople(page, true);
			await button(page, "人").click();
			await expect(
				page.locator("[data-shell-topbar]").getByRole("radiogroup", { name: "人" }).getByText("1", { exact: true }),
			).toBeVisible();
			await page.getByRole("radio", { name: "联系人" }).click();
			await page.getByRole("button", { name: /新的朋友/ }).click();
			await page.getByRole("button", { name: /林晓/ }).click();
			await button(page, "同意").click();
			await button(page, "去聊天").click();
			await send(page, direct.id, posted);
			await expect.poll(api.connected).toBe(true);
			api.create({
				...message("reply-04", "收到单聊"),
				conversationId: direct.id,
				senderId: lin.id,
				senderKind: "person",
			});
			await expect(page.getByRole("log").getByText("收到单聊")).toBeVisible();
			await page.goto("/people");
			const search = page.getByRole("searchbox", { name: "搜索人和群聊" });
			await search.fill("unknown");
			await expect(page.getByText("没有匹配的聊天")).toBeVisible();
			await search.fill("");
			await expect(page.getByRole("list", { name: "人" }).getByText(lin.displayName, { exact: true })).toBeVisible();
			await page.goto("/messages/friend-chat");
			await expect(page).toHaveURL(/\/people\/friend-chat$/);
		});
		test("search a person by exact public ID, show my ID and request friendship", async ({ page }) => {
			await isolatePeople(page);
			const stranger = { ...lin, id: "friend-c", handle: "qiu", displayName: "秋" };
			await page.route("**/v1/contacts/search?*", (route) =>
				route.fulfill({
					json: { items: new URL(route.request().url()).searchParams.get("q") === stranger.handle ? [stranger] : [] },
				}),
			);
			const outgoing: FriendRequest = {
				id: "outgoing",
				sender: person,
				recipient: stranger,
				status: "pending",
				createdAt: person.createdAt,
				acceptedAt: null,
				version: 1,
			};
			let sent = false;
			await page.route("**/v1/friend-requests", (route) => {
				if (route.request().method() === "POST") {
					sent = true;
					return route.fulfill({ json: { request: outgoing } });
				}
				return sent ? route.fulfill({ json: { items: [outgoing] } }) : route.fallback();
			});
			await button(page, "人").click();
			await button(page, "发起聊天").click();
			await page.getByRole("menuitem", { name: "添加好友" }).click();
			await expect(page).toHaveURL(/\/people\/add$/);
			const form = actionPage(page, "添加好友");
			await expect(form.getByText(`@${person.handle}`, { exact: true })).toBeVisible();
			await form.getByRole("searchbox").fill("unknown");
			await form.getByRole("button", { name: "搜索", exact: true }).click();
			await expect(form.getByText("没有找到联系人")).toBeVisible();
			await expect(form.getByRole("button", { name: /邀请好友/ })).toHaveCount(0);
			await form.getByRole("searchbox").fill(`@${stranger.handle}`);
			await form.getByRole("button", { name: "搜索", exact: true }).click();
			await expect(form.getByRole("paragraph").filter({ hasText: stranger.displayName })).toBeVisible();
			await expect(form.getByText(/双方主 Bot 可查聊天/)).toBeVisible();
			const created = page.waitForRequest((r) => r.url().endsWith("/v1/friend-requests") && r.method() === "POST");
			await form.getByRole("button", { name: "添加", exact: true }).click();
			expect((await created).postDataJSON()).toEqual({ memberId: stranger.id });
			await expect(form.getByText("已发送申请")).toBeVisible();
		});
		test("invite returns to add then to the contacts segment", async ({ page }) => {
			if (mobile) await page.setViewportSize({ width: 320, height: 640 });
			await isolatePeople(page);
			await button(page, "人").click();
			await expect(page.getByText("还没有聊天")).toBeVisible();
			await button(page, "联系人").click();
			await button(page, "发起聊天").click();
			await page.getByRole("menuitem", { name: "添加好友" }).click();
			const add = actionPage(page, "添加好友");
			await expect(page).toHaveURL(/\/people\/contacts\/add$/);
			await expect(page.getByRole("dialog")).toHaveCount(0);
			await add.getByRole("button", { name: /邀请好友/ }).click();
			await expect(page).toHaveURL(/\/people\/contacts\/add\/invite$/);
			const invite = actionPage(page, "邀请好友");
			await expect(invite.getByText("isolated-invite")).toBeVisible();
			await expect(invite.locator("[data-shell-frame]")).toHaveCount(0);
			await expect(invite.getByRole("button", { name: "返回" })).toHaveCount(1);
			await expect(invite.getByText(/仍需扫码或搜索账号添加好友/)).toBeVisible();
			await expect(invite.getByRole("button", { name: "复制邀请码" })).toBeVisible();
			await expect(invite.getByRole("button", { name: /复制邀请说明|立即分享/ })).toBeVisible();
			expect(
				await invite.evaluate((node) => {
					const frame = node.getBoundingClientRect();
					return Array.from(node.querySelectorAll("button, [data-selectable]")).every((item) => {
						const box = item.getBoundingClientRect();
						return !box.width || (box.left >= frame.left - 1 && box.right <= frame.right + 1);
					});
				}),
			).toBe(true);
			await invite.getByRole("button", { name: "返回" }).click();
			await expect(page).toHaveURL(/\/people\/contacts\/add$/);
			await expect(add.getByText(`@${person.handle}`, { exact: true })).toBeVisible();
			await add.getByRole("button", { name: "返回" }).click();
			await expect(page).toHaveURL(/\/people\/contacts$/);
			await expect(page.getByRole("radio", { name: "联系人" })).toBeChecked();
		});
		test("no friends offers add instead of an unusable group form", async ({ page }) => {
			await isolatePeople(page, true, true);
			await button(page, "人").click();
			await expect(page.getByText("还没有聊天")).toBeVisible();
			await expect(button(page, "添加好友")).toBeVisible();
			await expect(page.getByRole("searchbox", { name: "搜索人和群聊" })).toHaveCount(0);
			await button(page, "发起聊天").click();
			await page.getByRole("menuitem", { name: "创建群聊" }).click();
			const group = actionPage(page, "创建群聊");
			await expect(group.getByText("还没有好友")).toBeVisible();
			await expect(group.getByRole("textbox")).toHaveCount(0);
			await expect(group.getByRole("button", { name: "完成" })).toHaveCount(0);
			await group.getByRole("button", { name: "添加好友" }).click();
			await expect(page).toHaveURL(/\/people\/group\/add$/);
			await expect(actionPage(page, "添加好友").getByText(`@${person.handle}`, { exact: true })).toBeVisible();
			if (mobile) await page.goBack();
			else await page.keyboard.press("Escape");
			await expect(page).toHaveURL(/\/people\/group$/);
			await expect(group.getByText("还没有好友")).toBeVisible();
		});
		test("create a human group with two contacts and send only to it", async ({ page }) => {
			const { posted } = await isolatePeople(page);
			await button(page, "人").click();
			await button(page, "发起聊天").click();
			await page.getByRole("menuitem", { name: "创建群聊" }).click();
			await expect(page).toHaveURL(/\/people\/group$/);
			const form = actionPage(page, "创建群聊");
			await expect(form.getByRole("checkbox", { name: bot.displayName })).toHaveCount(0);
			const search = form.getByRole("searchbox");
			await expect(form.getByRole("textbox", { name: "群聊名称" })).toHaveCount(0);
			await search.fill("@linxiao");
			await form.getByText(lin.displayName, { exact: true }).click();
			await expect(search).toHaveValue("");
			const done = page.getByRole("button", { name: /^完成/ });
			if (mobile)
				await expect(form.locator("[data-shell-topbar]").getByRole("button", { name: /^完成/ })).toBeVisible();
			await expect(done).toBeDisabled();
			await expect(done).toHaveText("完成（1）");
			await search.fill(chen.displayName);
			await expect(form.getByRole("checkbox", { name: lin.displayName })).toHaveCount(0);
			await form.getByRole("checkbox", { name: chen.displayName }).click();
			await expect(search).toHaveValue("");
			await expect(done).toHaveText("完成（2）");
			const create = page.waitForRequest((r) => r.url().endsWith("/v1/conversations/groups"));
			await done.click();
			expect((await create).postDataJSON()).toEqual({ memberIds: [lin.id, chen.id] });
			await send(page, group.id, posted);
		});
	});
}
test("an AI reply is only forwarded to the selected person after confirmation", async ({ page }) => {
	const { forwarded } = await isolatePeople(page);
	await page.locator(".message-bubble").filter({ hasText: bodyText }).click({ button: "right" });
	await page.getByRole("menuitem", { name: "转发", exact: true }).click();
	await page.getByRole("button", { name: "选择聊天", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "转发消息" });
	await dialog.getByRole("checkbox", { name: lin.displayName }).click();
	expect(forwarded).toEqual([]);
	await dialog.getByRole("button", { name: "转发", exact: true }).click();
	await expect(dialog).toBeHidden();
	expect(forwarded).toEqual([direct.id]);
	await page.goto("/people/friend-chat");
	await expect(page.getByRole("log").getByText(bodyText)).toBeVisible();
});

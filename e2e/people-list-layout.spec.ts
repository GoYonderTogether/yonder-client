import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { peopleShell } from "./fixtures/people-shell.ts";

const longName = "很长很长的协作项目参与者名字用于核对省略号";
async function sample(page: Page, count: number, pending = 0, locale: "zh-CN" | "en" = "zh-CN") {
	await peopleShell(page);
	await isolateChat(page, { locale });
	const friends = Array.from({ length: count }, (_, i) => ({
		...person,
		id: `friend-${i}`,
		handle: `friend${i}`,
		displayName: i === 1 ? longName : `好友${i + 1}`,
		avatarUrl: i === 0 ? "/missing-avatar.png" : null,
	}));
	const chats: Conversation[] = friends.map((friend) => ({
		...conversation,
		isPrimary: false,
		pinned: false,
		id: `chat-${friend.id}`,
		lastMessageAt: friend.createdAt,
		lastMessage: { body: "测试消息", senderKind: "person", createdAt: friend.createdAt },
		unreadCount: friend.displayName === longName ? 150 : 0,
		members: [person, friend].map((member) => ({ ...member, memberId: member.id })),
	}));
	for (const size of [3, 4]) {
		if (friends.length < size - 1) continue;
		chats.push({
			...conversation,
			kind: "group",
			id: `group-${size}`,
			title: `${size}人群`,
			isPrimary: false,
			ownerId: person.id,
			members: [person, ...friends.slice(0, size - 1)].map((member) => ({ ...member, memberId: member.id })),
		});
	}
	await page.route("**/missing-avatar.png", (route) => route.fulfill({ status: 404 }));
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [bot, ...friends] } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, ...chats] } }));
	const requests = Array.from({ length: pending }, (_, i) => ({
		id: `request-${i}`,
		sender: { ...person, id: `sender-${i}`, handle: `sender${i}` },
		recipient: person,
		status: "pending",
		createdAt: person.createdAt,
		acceptedAt: null,
		version: 1,
	}));
	await page.route("**/v1/friend-requests**", (route) => route.fulfill({ json: { items: requests } }));
	await page.goto("/people");
	await skipDeviceWelcome(page);
}

test("desktop People can fold and restore beside either placeholder and after returning from a detail", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	await sample(page, 0);
	const fold = page.getByRole("button", { name: "收起列表", exact: true });
	const restore = page.getByRole("button", { name: "显示列表", exact: true });
	const seam = page.getByRole("separator", { name: "拖动调整列表宽度" });
	const list = page.locator('[data-work-views-area="list"]');
	async function toggle(title: string) {
		const empty = page.getByText(title, { exact: true });
		await expect(empty).toBeVisible();
		const url = page.url();
		await fold.click();
		await expect(list).toBeHidden();
		await expect(restore).toBeFocused();
		await expect(empty).toBeVisible();
		await restore.click();
		await expect(seam).toBeFocused();
		await expect(fold).toBeVisible();
		await expect(page).toHaveURL(url);
	}
	await toggle("还没有聊天");
	await page.getByRole("radio", { name: "通讯录" }).click();
	await toggle("还没有联系人");
	await page.getByRole("button", { name: "新的朋友" }).click();
	await expect(page).toHaveURL(/\/contacts\/requests$/);
	await expect(fold).toBeVisible();
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/people\/contacts$/);
	await toggle("还没有联系人");
});

async function origins(list: Locator) {
	const name = list.getByText("好友1", { exact: true });
	await expect(name).toBeVisible();
	const avatar = list
		.getByRole("button")
		.filter({ has: list.page().getByText("好友1", { exact: true }) })
		.locator("[data-avatar-fallback]");
	await expect(avatar).toHaveText("好");
	return Promise.all([avatar, name].map((item) => item.evaluate((node) => Math.round(node.getBoundingClientRect().x))));
}

async function expectWithinPane(items: Locator) {
	await expect(items.first()).toBeVisible();
	expect(
		await items.evaluateAll((nodes) =>
			nodes.every((item) => {
				const frame = item.closest("[data-frame-scroll]");
				if (!frame || frame.scrollWidth > frame.clientWidth) return false;
				const bounds = frame.getBoundingClientRect();
				const box = item.getBoundingClientRect();
				return box.left >= Math.max(0, bounds.left) - 0.5 && box.right <= Math.min(innerWidth, bounds.right) + 0.5;
			}),
		),
	).toBe(true);
}

async function box(item: Locator) {
	await expect(item).toBeInViewport({ ratio: 1 });
	const bounds = await item.boundingBox();
	if (!bounds) throw new Error("Missing visible header item");
	return bounds;
}

async function pageSwitcher(page: Page, desktop: boolean) {
	const group = page.getByRole("radiogroup", { name: "联系人", exact: true });
	const badge = group.getByRole("img", { name: /100 条未读消息/ });
	await expect(badge).toHaveText("99+");
	const standard = await group.evaluate((node) => {
		const probe = document.createElement("div");
		probe.style.cssText = "position:absolute;visibility:hidden;height:var(--control-md);font-size:var(--text-body)";
		node.appendChild(probe);
		const size = { height: probe.getBoundingClientRect().height, font: getComputedStyle(probe).fontSize };
		probe.remove();
		return size;
	});
	const track = await box(group);
	expect(track.height).toBeCloseTo(standard.height, 1);
	const [chat, contacts] = await Promise.all(
		["消息", "通讯录"].map(async (name) => {
			const text = group.getByText(name, { exact: true });
			await expect(text).toHaveCSS("font-size", standard.font);
			expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
			return box(group.getByRole("radio", { name: new RegExp(`^${name}`) }));
		}),
	);
	if (!chat || !contacts) throw new Error("Missing People segments");
	expect(Math.abs(chat.width - contacts.width)).toBeLessThan(1);
	expect(chat.x + chat.width).toBeLessThanOrEqual(contacts.x);
	if (!desktop) expect(Math.min(chat.height, contacts.height)).toBeGreaterThanOrEqual(44);
	const count = await box(badge);
	expect(count.x).toBeGreaterThanOrEqual(contacts.x);
	expect(count.x + count.width).toBeLessThanOrEqual(track.x + track.width + 0.5);
	const menu = await box(page.getByRole("button", { name: "发起聊天", exact: true }));
	const fold = desktop ? await box(page.getByRole("button", { name: "收起列表", exact: true })) : null;
	expect(fold ? fold.x + fold.width : 0).toBeLessThanOrEqual(track.x);
	expect(track.x + track.width).toBeLessThanOrEqual(menu.x);
	return { track, menu, fold };
}

test("English People labels stay readable at 150% at default and minimum desktop list widths", async ({ page }) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await sample(page, 2, 0, "en");
	const list = page.locator('[data-work-views-area="list"]');
	const group = list.getByRole("radiogroup", { name: "Contacts" });
	await expect(group).toBeVisible();
	await page.evaluate(() => document.documentElement.style.setProperty("--web-ui-size-ratio", "1.5", "important"));
	async function checkHeader() {
		const pane = await box(list);
		const track = await box(group);
		expect(track.x).toBeGreaterThanOrEqual(pane.x);
		expect(track.x + track.width).toBeLessThanOrEqual(pane.x + pane.width);
		for (const name of ["Inbox", "Directory"]) {
			const text = group.getByText(name, { exact: true });
			await expect(text).toBeInViewport({ ratio: 1 });
			expect(
				await text.evaluate((node) => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight),
			).toBe(true);
		}
		for (const name of ["Hide the list", "New chat"]) {
			const action = await box(list.getByRole("button", { name, exact: true }));
			expect(
				action.y + action.height <= track.y ||
					track.y + track.height <= action.y ||
					action.x + action.width <= track.x ||
					track.x + track.width <= action.x,
			).toBe(true);
		}
	}
	await checkHeader();
	const splitter = list.getByRole("separator", { name: "Resize the list" });
	await splitter.press("Home");
	const min = Number(await splitter.getAttribute("aria-valuemin"));
	await expect.poll(async () => Math.round((await box(list)).width)).toBe(min);
	await checkHeader();
});

for (const width of [320, 390, 1180]) {
	test.describe(`People at ${width}px`, () => {
		test.use(
			width < 600
				? {
						viewport: { width, height: width === 320 ? 568 : 844 },
						isMobile: true,
						hasTouch: true,
						userAgent: devices["iPhone 15"].userAgent,
					}
				: { viewport: { width, height: 760 } },
		);
		test("People uses equal page segments and keeps header actions fixed during keyboard navigation", async ({
			page,
		}) => {
			await sample(page, 2, 100);
			const chat = page.getByRole("radio", { name: "消息", exact: true });
			const contacts = page.getByRole("radio", { name: /通讯录/ });
			const before = await pageSwitcher(page, width >= 600);
			await chat.press("ArrowRight");
			await expect(contacts).toBeChecked();
			await expect(contacts).toBeFocused();
			await expect(page).toHaveURL(/\/people\/contacts$/);
			expect(await pageSwitcher(page, width >= 600)).toEqual(before);
			await contacts.press("ArrowLeft");
			await expect(chat).toBeChecked();
			await expect(chat).toBeFocused();
			await expect(page).toHaveURL(/\/people$/);
		});
		test("opening friends and groups preserves the originating list and selection", async ({ page }) => {
			const phone = width < 600;
			await sample(page, 36);
			const directText = "周六见面时间不变";
			const groupText = "读书会安排已经发到群里";
			for (const [id, body] of [
				["chat-friend-34", directText],
				["group-3", groupText],
			] as const) {
				await page.route(`**/v1/conversations/${id}/messages*`, (r) =>
					r.fulfill({
						json: {
							items: [{ ...message(`${id}-01`, body, true), conversationId: id }],
							hasMore: false,
							nextCursor: null,
						},
					}),
				);
			}
			const contacts = page.getByRole("radio", { name: "通讯录" });
			const chats = page.getByRole("radio", { name: "消息", exact: true });
			const back = page.getByRole("button", { name: "返回", exact: true });
			const row = (list: string, name: string) =>
				page
					.getByRole("list", { name: list, exact: true })
					.getByRole("button")
					.filter({ has: page.getByText(name, { exact: true }) });
			const friend = row("好友", "好友35");
			const group = row("群聊", "3人群");
			const thread = page.getByRole("log");
			await contacts.click();
			await expect(friend).not.toBeInViewport();
			for (const [target, other, body] of [
				[friend, group, directText],
				[group, friend, groupText],
			] as const) {
				await target.scrollIntoViewIfNeeded();
				const before = await box(target);
				if (phone) await target.tap();
				else await target.click();
				await expect(thread.getByText(body, { exact: true })).toBeVisible();
				if (phone) {
					await back.tap();
					await expect(target).toBeInViewport({ ratio: 1 });
					await expect.poll(async () => Math.abs(((await target.boundingBox())?.y ?? -1) - before.y)).toBeLessThan(2);
				} else {
					await expect(target).toHaveAttribute("aria-current", "true");
					await expect(other).not.toHaveAttribute("aria-current", "true");
				}
				await expect(contacts).toBeChecked();
			}
			await chats.click();
			const recent = row("消息", "好友35");
			await recent.click();
			await expect(thread.getByText(directText, { exact: true })).toBeVisible();
			if (phone) await back.tap();
			await expect(chats).toBeChecked();
			await expect(recent).toBeVisible();
		});
		for (const count of width === 390 ? [0, 1, 2, 36] : [0, 36]) {
			test(`${count} friends`, async ({ page }) => {
				await sample(page, count);
				const chats = page.getByRole("list", { name: "消息", exact: true });
				const initial = count ? await origins(chats) : null;
				if (count >= 2) {
					await expect(chats.getByText("99+", { exact: true })).toBeVisible();
					expect(await chats.getByText(longName).evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
					for (const size of count > 2 ? [3, 4] : [3]) {
						const faces = chats
							.getByRole("button")
							.filter({ hasText: `${size}人群` })
							.locator("[data-conversation-avatar-slot] > span > span");
						await expect(faces).toHaveCount(size);
						const xs = await faces.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().x));
						expect(new Set(xs).size).toBe(size === 3 ? 3 : 2);
					}
				}
				await page.getByRole("radio", { name: "通讯录" }).click();
				await expectWithinPane(page.getByRole("button", { name: /新的朋友/ }));
				if (!count) {
					const add = page.getByRole("button", { name: "添加好友", exact: true });
					await expect(add).toHaveCount(1);
					await expectWithinPane(add);
					await add.click();
					await expect(page).toHaveURL(/\/people\/contacts\/add$/);
					await page.goto("/people/contacts");
				} else {
					await expectWithinPane(page.locator("[data-list-group] button"));
					expect(
						await origins(
							page
								.locator("[data-list-group]")
								.filter({ has: page.getByRole("heading", { name: "好友", exact: true }) }),
						),
					).toEqual(initial);
				}
				await page.getByRole("button", { name: "发起聊天", exact: true }).click();
				await page.getByRole("menuitem", { name: "创建群聊" }).click();
				if (count < 2) {
					await expect(page.getByText(count ? "再添加一位好友" : "还没有好友", { exact: true })).toBeVisible();
					return;
				}
				const list = page.getByRole("group", { name: "选择联系人" });
				const done = page.getByRole("button", { name: /^完成/ });
				await expect(done).toBeInViewport({ ratio: 1 });
				await expect(list).toBeVisible();
				await list.getByRole("checkbox", { name: "好友1", exact: true }).check();
				await list.getByRole("checkbox", { name: longName }).check();
				await expect(done).toBeEnabled();
				if (count > 2) {
					const before = await done.boundingBox();
					await list.getByRole("checkbox", { name: `好友${count}`, exact: true }).scrollIntoViewIfNeeded();
					expect(await list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
					expect(await done.boundingBox()).toEqual(before);
					if (!before) throw new Error("Missing submit button");
					const bounds = await list.evaluate((node) => node.getBoundingClientRect().toJSON());
					if (width < 600) expect(before.y + before.height).toBeLessThanOrEqual(bounds.top);
					else expect(bounds.bottom).toBeLessThanOrEqual(before.y);
				}
				const search = page.getByRole("searchbox", { name: "搜索联系人" });
				const removeFirst = page.getByRole("button", { name: "移出 好友1", exact: true });
				const removeBox = await removeFirst.boundingBox();
				const searchBox = await search.boundingBox();
				if (!removeBox || !searchBox) throw new Error("Missing selection or search");
				if (width < 600) {
					expect(removeBox.x + removeBox.width).toBeLessThanOrEqual(searchBox.x);
					expect(searchBox.y).toBeLessThan(removeBox.y + removeBox.height);
					await expect(removeFirst.getByText("好友1", { exact: true })).toBeHidden();
				} else {
					expect(removeBox.x).toBeGreaterThan(searchBox.x + searchBox.width);
					await expect(removeFirst.getByText("好友1", { exact: true })).toBeVisible();
				}
				await search.fill("none");
				await expect(page.getByText("没有找到联系人")).toBeVisible();
				await expect(done).toBeEnabled();
				await removeFirst.click();
				await expect(done).toBeDisabled();
				await search.fill("");
				await expect(list.getByRole("checkbox", { name: longName })).toBeChecked();
				await expect(list.getByRole("checkbox", { name: "好友1", exact: true })).not.toBeChecked();
			});
		}
	});
}

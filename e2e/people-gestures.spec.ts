import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { peopleShell } from "./fixtures/people-shell.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function setup(page: Page, path = "/people") {
	await peopleShell(page);
	await isolateChat(page);
	const peers = ["林晓", "陈悦"].map((displayName, i) => ({
		...person,
		id: `friend${i}`,
		handle: `friend${i}`,
		displayName,
	}));
	const chats = peers.map(
		(peer): Conversation => ({
			...conversation,
			id: peer.id,
			pinned: false,
			isPrimary: false,
			members: [
				{ ...person, memberId: person.id },
				{ ...peer, memberId: peer.id },
			],
			lastMessage: { body: "昨日记录", senderKind: "person", createdAt: "2026-11-15T00:00:01Z" },
			lastMessageAt: "2026-11-15T00:00:01Z",
		}),
	);
	const direct = chats[0];
	if (!direct) throw new Error("Missing test conversation");
	const mixed: Conversation = {
		...direct,
		kind: "group",
		id: "mixed",
		title: "历史群",
		members: [...direct.members, { ...bot, memberId: bot.id }],
	};
	const sent: string[] = [];
	await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: [bot, ...peers] } }));
	await page.route("**/v1/conversations", (r) => r.fulfill({ json: { items: [conversation, ...chats, mixed] } }));
	await page.route("**/v1/conversations/*/messages*", (r) => {
		const id = new URL(r.request().url()).pathname.split("/")[3] ?? "";
		if (r.request().method() === "POST") sent.push(id);
		return r.fulfill({
			json: {
				items: [{ ...message("incoming01", "昨日记录"), conversationId: id, senderKind: "person", senderId: id }],
				hasMore: false,
				nextCursor: null,
			},
		});
	});
	for (const action of ["read", "unread", "preferences"])
		await page.route(`**/v1/conversations/friend0/${action}`, (r) => {
			if (action === "preferences") direct.pinned = r.request().postDataJSON().pinned;
			else direct.unreadCount = action === "read" ? 0 : 1;
			return r.fulfill({ json: { ok: true, changed: true } });
		});
	await page.goto(path);
	await skipDeviceWelcome(page);
	return { direct, sent };
}

async function slide(page: Page, x: number, y: number, dx: number, dy = 0) {
	const session = await page.context().newCDPSession(page);
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
	for (let step = 1; step <= 10; step++)
		await session.send("Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [{ x: x + (dx * step) / 10, y: y + (dy * step) / 10 }],
		});
	// Release from rest so a short drag cannot qualify as a flick.
	await page.waitForTimeout(100);
	await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await session.detach();
}
test.describe("Phone people gestures", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		userAgent: devices["iPhone 15"].userAgent,
	});
	test("short edge drag stays, long edge drag returns one page", async ({ page }) => {
		await setup(page, "/people/contacts/add/invite");
		await expect(page.getByText("isolated-invite")).toBeVisible();
		await slide(page, 7, 385, 40);
		await page.waitForTimeout(320);
		await expect(page).toHaveURL(/\/invite$/);
		await slide(page, 7, 385, 212);
		await expect(page).toHaveURL(/\/people\/contacts\/add$/);
	});
	test("swipe offers only pin and read state and never opens the conversation", async ({ page }) => {
		const { direct } = await setup(page);
		const row = page.getByRole("list", { name: "消息" }).getByRole("button", { name: /林晓/ });
		await expect(row).toBeVisible();
		async function swipe(dx = -190, dy = 0) {
			const box = await row.boundingBox();
			if (!box) throw new Error("Missing swipe target");
			await slide(page, 260, box.y + box.height / 2, dx, dy);
		}
		await swipe(-28);
		await expect(button(page, "置顶会话")).toHaveCount(0);
		await swipe(-12, 95);
		await expect(button(page, "置顶会话")).toHaveCount(0);
		await swipe();
		await expect(button(page, "删除会话")).toHaveCount(0);
		await button(page, "置顶会话").tap({ timeout: 3000 });
		await expect.poll(() => direct.pinned).toBe(true);
		await swipe();
		await button(page, "标为未读").tap({ timeout: 3000 });
		await expect.poll(() => direct.unreadCount).toBe(1);
		await swipe();
		await button(page, "标为已读").tap({ timeout: 3000 });
		await expect.poll(() => direct.unreadCount).toBe(0);
		await expect(page).toHaveURL(/\/people$/);
		const touch = await page.context().newCDPSession(page);
		const center = await row.evaluate((el) => el.getBoundingClientRect().top + el.clientHeight / 2);
		await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 145, y: center }] });
		await expect(page.getByRole("menuitem", { name: /删除/ })).toBeVisible();
		await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await touch.detach();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menuitem", { name: /删除/ })).toHaveCount(0);
		await row.press("Shift+F10");
		await expect(page.getByRole("menuitem", { name: /删除/ })).toBeVisible();
	});
});

test("desktop image drops follow the destination draft and do not send", async ({ page }) => {
	const { sent } = await setup(page, "/people/friend1");
	const editor = page.locator("textarea.composer-text");
	await editor.fill("保留原草稿");
	const row = page.getByRole("list", { name: "消息" }).getByRole("button", { name: /林晓/ });
	const dropped = button(page, "移除 check.png");
	const transfer = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		const canvas = document.createElement("canvas");
		const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1] ?? ""), (c) => c.charCodeAt(0));
		data.items.add(new File([bytes], "check.png", { type: "image/png" }));
		data.items.add(new File(["text"], "skip.txt", { type: "text/plain" }));
		return data;
	});
	await row.dispatchEvent("dragenter", { dataTransfer: transfer });
	await expect(row).toHaveAttribute("data-image-drag-over", "true");
	await row.dispatchEvent("drop", { dataTransfer: transfer });
	await expect(page).toHaveURL(/\/people\/friend0$/);
	await expect(dropped).toBeVisible();
	await expect(button(page, "移除 skip.txt")).toHaveCount(0);
	await page.getByRole("button", { name: /陈悦/ }).click();
	await expect(editor).toHaveValue("保留原草稿");
	await expect(dropped).toHaveCount(0);
	const history = page.getByRole("button", { name: /历史群/ });
	await expect(history).toBeVisible();
	await history.dispatchEvent("drop", { dataTransfer: transfer });
	await expect(page).toHaveURL(/\/people\/friend1$/);
	await expect(dropped).toHaveCount(0);
	await row.click();
	await expect(dropped).toBeVisible();
	await row.dispatchEvent("drop", { dataTransfer: transfer });
	await expect(dropped).toHaveCount(2);
	expect(sent).toEqual([]);
});

import { devices, expect, type Page, test } from "@playwright/test";
import type { Conversation } from "@yonder/protocol";
import { bot, conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { peopleShell } from "./fixtures/people-shell.ts";

const friend = { ...person, id: "friend", displayName: "陈悦", handle: "chenyue" };
const second = { ...person, id: "second", displayName: "林晓", handle: "linxiao" };
const groupTitle = "读书小组每周线下读书与新书推荐交流活动讨论群";
const group: Conversation = {
	...conversation,
	kind: "group",
	id: "mixed-history",
	title: groupTitle,
	isPrimary: false,
	pinned: false,
	members: [...conversation.members, { ...friend, memberId: friend.id }],
};
const direct: Conversation = {
	...group,
	id: "direct",
	kind: "direct",
	title: null,
	members: group.members.filter((m) => m.kind === "person"),
};
const history = { ...message("old-01", "上次一起读到第三章"), conversationId: group.id };
const historyItems = [
	history,
	...Array.from({ length: 30 }, (_, i) => ({
		...message(`old-${i + 10}`, `第 ${i + 4} 章读书笔记`),
		conversationId: group.id,
	})),
];
const source = message("source-02", "检查转发目标");
async function setup(page: Page) {
	await peopleShell(page);
	await isolateChat(page, { items: [source] });
	const writes: string[] = [];
	page.on("request", (req) => {
		const path = new URL(req.url()).pathname;
		if (req.method() !== "GET" && /^\/v1\/(conversations|messages)\//.test(path) && !path.endsWith("/read"))
			writes.push(path);
	});
	await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: [bot, friend, second] } }));
	await page.route("**/v1/conversations", (r) =>
		r.fulfill({
			json: {
				items: [
					conversation,
					direct,
					group,
					{ ...group, id: "removed", title: "已退出", closedReason: "removed" },
					{ ...group, id: "dissolved", title: "已解散", closedReason: "dissolved" },
					{ ...group, id: "not-mine", title: "未加入", members: group.members.filter((m) => m.memberId !== person.id) },
				],
			},
		}),
	);
	await page.route("**/v1/conversations/mixed-history/messages*", (r) =>
		r.fulfill({ json: { items: historyItems, nextCursor: null, hasMore: false } }),
	);
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	return writes;
}

for (const mobile of [false, true]) {
	test.describe(mobile ? "Phone history" : "Desktop history", () => {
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
		test("mixed groups open as history with no message actions, draft or automatic invite", async ({ page }) => {
			const writes = await setup(page);
			await page.getByRole("button", { name: "人", exact: true }).click();
			const forbidden = page.getByText(/^(已退出|已解散|未加入)$/);
			await page.getByText(groupTitle, { exact: true }).click();
			await expect(page).toHaveURL(/\/people\/mixed-history$/);
			await expect(forbidden).toHaveCount(0);
			await page.reload();
			const old = page.locator('[data-source-message-id="old-01"]');
			await expect(old).toContainText("上次一起读到第三章");
			await expect(page.getByText(/发消息可能唤醒 Bot/)).toBeVisible();
			await expect(page.locator("textarea.composer-text")).toHaveCount(0);
			const bubble = old.locator(".message-bubble");
			if (mobile) {
				// A reload can still be laying out the history when the first message appears.
				await bubble.tap({ trial: true });
				const box = await bubble.boundingBox();
				if (!box) throw new Error("Missing history bubble");
				const touch = await page.context().newCDPSession(page);
				await touch.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
				});
				await expect(page.getByRole("menuitem", { name: "复制" })).toBeVisible();
				await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await touch.detach();
			} else await bubble.click({ button: "right" });
			await expect(page.getByRole("menuitem")).toHaveText(mobile ? ["复制", "选取文字"] : ["复制"]);
			await page.keyboard.press("Escape");
			await expect(page.getByRole("menuitem")).toHaveCount(0);
			await page.keyboard.press("Control+Enter");
			const create = page.getByRole("button", { name: "新建真人群" });
			await page.locator('[data-source-message-id="old-39"]').scrollIntoViewIfNeeded();
			await expect(page.getByText(/发消息可能唤醒 Bot/)).toBeInViewport();
			await expect(create).toBeInViewport({ ratio: 1 });
			// Coarse-pointer buttons extend their hit area with ::after, which also enlarges scrollWidth.
			const metrics = await create.evaluate((button) => {
				const box = button.getBoundingClientRect();
				const label = document.createRange();
				label.selectNodeContents(button.querySelector("span") ?? button);
				const text = label.getBoundingClientRect();
				const x = box.left + box.width / 2;
				const y = box.top + box.height / 2;
				return {
					lines: label.getClientRects().length,
					fits: text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom,
					touchTarget: Array.from({ length: 44 }, (_, i) => y - 21.5 + i).every((point) =>
						button.contains(document.elementFromPoint(x, point)),
					),
				};
			});
			expect(metrics.lines).toBe(1);
			expect(metrics.fits).toBe(true);
			if (mobile) expect(metrics.touchTarget).toBe(true);
			await create.click();
			await expect(page).toHaveURL(/\/people\/group$/);
			const choice = page.getByRole("checkbox", { name: friend.displayName });
			await expect(choice).toBeVisible();
			await expect(choice).not.toBeChecked();
			await expect(page.getByRole("checkbox", { name: bot.displayName })).toHaveCount(0);
			await page.goto("/people/contacts");
			await expect(page.getByText(groupTitle, { exact: true })).toBeVisible();
			await expect(forbidden).toHaveCount(0);
			const historyRow = page
				.getByRole("list", { name: "群聊", exact: true })
				.getByRole("button", { name: new RegExp(groupTitle) });
			await historyRow.click();
			await expect(old).toBeVisible();
			await expect(page.getByText(/发消息可能唤醒 Bot/)).toBeVisible();
			if (mobile) await page.getByRole("button", { name: "返回", exact: true }).click();
			else await expect(historyRow).toHaveAttribute("aria-current", "true");
			await expect(page.getByRole("radio", { name: "联系人" })).toBeChecked();
			await expect(historyRow).toBeVisible();
			expect(writes).toEqual([]);
		});
	});
}
test("mixed groups are absent from the forwarding picker", async ({ page }) => {
	const writes = await setup(page);
	await page
		.locator(".message-bubble")
		.filter({ hasText: source.body as string })
		.click({ button: "right" });
	await page.getByRole("menuitem", { name: "转发", exact: true }).click();
	await page.getByRole("button", { name: "选择聊天", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "转发消息" });
	await expect(dialog.getByRole("checkbox", { name: friend.displayName })).toBeVisible();
	await expect(dialog.getByText(groupTitle)).toHaveCount(0);
	expect(writes).toEqual([]);
});

test("a legacy link opens history while unavailable groups never fetch messages", async ({ page }) => {
	const writes = await setup(page);
	const requested: string[] = [];
	page.on("request", (r) => {
		const path = new URL(r.url()).pathname;
		if (/^\/v1\/conversations\/(removed|dissolved|not-mine)\/messages$/.test(path)) requested.push(path);
	});
	await page.goto("/messages/mixed-history");
	await expect(page).toHaveURL(/\/people\/mixed-history$/);
	await expect(page.locator('[data-source-message-id="old-01"]')).toBeVisible();
	for (const id of ["removed", "dissolved", "not-mine"]) {
		await page.goto(`/people/${id}`);
		await expect(page.getByRole("heading", { name: "这个页面不存在" })).toBeVisible();
		await expect(page.locator("textarea.composer-text")).toHaveCount(0);
	}
	expect(requested).toEqual([]);
	expect(writes).toEqual([]);
});

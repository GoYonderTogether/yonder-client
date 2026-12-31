import { devices, expect, type Page, test } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const own = message("review-01", "把周末计划整理一下，我想转给群里。", true);
const short = message("review-02", "整理好了，计划和附件都在下面。");
const long = message(
	"review-03",
	"周六上午去市场补货，下午留两小时完成设计稿。周日对照清单检查一遍，把没完成的事项移到下周。",
);
const members = conversation.members.map((m) => ({ ...m, kind: "person" as const }));
const destinations = [
	{ ...conversation, members, id: "design-review", title: "设计评审群", kind: "group", isPrimary: false },
	{ ...conversation, members, id: "weekend-group", title: "周末计划群", kind: "group", isPrimary: false },
];

const entry = (page: Page, item: Message) => page.locator(`[data-message-id="${item.id}"]`);
const bubble = (page: Page, item: Message) => entry(page, item).locator(".message-bubble");
const menu = (page: Page) => page.getByRole("menu", { name: "消息菜单" });

async function setup(page: Page, items: Message[]) {
	await isolateChat(page, { items });
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [conversation, ...destinations] } }),
	);
	await page.goto(`/messages/${conversation.id}`);
}

for (const width of [1200, 390]) {
	test.describe(`width ${width}`, () => {
		if (width === 390) test.use({ userAgent: devices["iPhone 15"].userAgent, isMobile: true, hasTouch: true });
		test(`select a recipient at ${width}px`, async ({ page }, info) => {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ reducedMotion: "reduce" });
			await setup(page, [own, short, long]);
			if (width === 390) {
				const box = await bubble(page, long).boundingBox();
				if (!box) throw new Error("missing");
				const session = await page.context().newCDPSession(page);
				await session.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x: box.x + 30, y: box.y + 12 }],
				});
				await expect(menu(page)).toBeVisible();
				await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await session.detach();
			} else await bubble(page, long).click({ button: "right" });
			await page.getByRole("menuitem", { name: "转发", exact: true }).click();
			await page.getByRole("button", { name: "选择聊天", exact: true }).click();
			await page.getByRole("checkbox", { name: "设计评审群", exact: true }).click();
			await page.waitForTimeout(300);
			await page.screenshot({ path: info.outputPath("forward.png") });
		});
	});
}
test("system share only receives selected text and a failed note retries without resending the copy", async ({
	page,
}) => {
	await page.addInitScript(() =>
		Object.defineProperty(navigator, "share", {
			value: async ({ text }: { text: string }) => {
				document.documentElement.dataset.sentText = text;
			},
		}),
	);
	await setup(page, [own, short, long]);
	const sends: string[] = [];
	const notes: string[] = [];
	await page.route("**/v1/messages/*/forward", (route) => {
		const { clientNonce, conversationId } = route.request().postDataJSON();
		sends.push(conversationId);
		return route.fulfill({
			json: { clientNonce, message: { ...long, conversationId, id: "forwarded-01", clientNonce } },
		});
	});
	await page.route("**/v1/conversations/design-review/messages", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const { clientNonce, body } = route.request().postDataJSON();
		expect(body).toBe("请看周六的安排");
		notes.push(clientNonce);
		if (notes.length === 1) return route.fulfill({ status: 403, json: { error: "not_allowed" } });
		return route.fulfill({
			json: { clientNonce, message: { ...own, conversationId: "design-review", id: "note-01", clientNonce, body } },
		});
	});
	await bubble(page, long).click({ button: "right" });
	await page.getByRole("menuitem", { name: "转发", exact: true }).click();
	await page.getByRole("button", { name: "选择聊天", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "转发消息" });
	await dialog.getByRole("button", { name: "系统分享" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-sent-text", long.body ?? "");
	expect(sends).toEqual([]);
	await dialog.getByRole("checkbox", { name: "设计评审群" }).click();
	await dialog.getByPlaceholder("给对方留言").fill("请看周六的安排");
	await dialog.getByRole("button", { name: "转发", exact: true }).click();
	await dialog.getByRole("button", { name: /重试/ }).click();
	await expect(dialog).toBeHidden();
	expect(sends).toEqual(["design-review"]);
	expect(notes).toHaveLength(2);
	expect(notes[0]).toBe(notes[1]);
	await page.getByRole("button", { name: "查看消息" }).click();
	await expect(page).toHaveURL(/\/people\/design-review/);
});

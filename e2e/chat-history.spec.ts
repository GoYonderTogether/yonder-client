import { devices, expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const historyRows = () =>
	Array.from({ length: 50 }, (_, index) => {
		const number = String(index).padStart(2, "0");
		return message(`message-${number}`, `消息 ${number}，还有一行补充说明。\n\n第 ${number} 条。`, index % 2 === 0);
	});

test("the opening count survives its read receipt and loads only the pages needed to reach the first unread row", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1100, height: 700 });
	const history = historyRows();
	history[31] = message("message-31", null, false, true);
	history[33] = message("message-33", "");
	const api = await isolateChat(page);
	let unreadCount = 15;
	const cursors: string[] = [];
	const reads: string[] = [];
	const { promise: delayed, resolve: release } = Promise.withResolvers<void>();
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount }] } }),
	);
	await page.route("**/v1/conversations/*/read", (route) => {
		reads.push(route.request().postDataJSON().messageId);
		unreadCount = 0;
		return route.fulfill({ json: { ok: true } });
	});
	await page.route(`**/v1/conversations/${conversation.id}/messages?*`, async (route) => {
		const cursor = new URL(route.request().url()).searchParams.get("cursor");
		if (cursor) cursors.push(cursor);
		if (cursor === "20") await delayed;
		const start = cursor ? Number(cursor) : 30;
		const items = history.slice(start, cursor ? start + 10 : undefined);
		const nextCursor = start > 0 ? String(start - 10) : null;
		return route.fulfill({ json: { items, nextCursor, hasMore: nextCursor !== null } });
	});
	await page.goto("/ai");
	const entry = page.locator("[data-chat-jump-unread]");
	await expect(page.locator('[data-message-id="message-49"]')).toBeInViewport();
	await expect.poll(() => reads).toEqual(["message-49"]);
	await expect(entry).toHaveText("15 条新消息");
	expect(cursors).toEqual([]);
	await page.screenshot({ path: info.outputPath("opening-unread.png"), animations: "disabled" });
	api.create(message("message-50", "打开后才收到的消息"));
	await expect(page.locator('[data-message-id="message-50"]')).toBeInViewport();
	// Scrolling while a page is pending cancels the jump, without losing the shortcut or reading more pages.
	await entry.click();
	await expect.poll(() => cursors).toEqual(["20"]);
	const scroll = page.locator("[data-conversation-scroll]");
	await scroll.evaluate((el) => {
		el.dispatchEvent(new WheelEvent("wheel", { deltaY: -500 }));
		el.scrollTop -= 500;
	});
	release();
	await expect(page.locator('[data-message-id="message-20"]')).toBeAttached();
	await expect(entry).toBeVisible();
	expect(cursors).toEqual(["20"]);
	await entry.click();
	const first = page.locator('[data-message-id="message-17"]');
	await expect(first).toHaveAttribute("data-message-highlighted", "jump");
	await expect(first).toBeInViewport();
	await expect(entry).toHaveCount(0);
	expect(cursors).toEqual(["20", "10"]);
});

for (const previous of [0, 3]) {
	test(`a warm launch verifies a cached count of ${previous} once and manual reading dismisses the shortcut`, async ({
		browser,
	}, info) => {
		const page = await browser.newPage({ ...devices["iPhone 13"], viewport: { width: 320, height: 700 } });
		try {
			const items = historyRows().slice(0, 26);
			await isolateChat(page, { dark: true, items });
			let unreadCount = previous;
			await page.route("**/v1/conversations", (route) =>
				route.fulfill({ json: { items: [{ ...conversation, unreadCount }] } }),
			);
			await page.route("**/v1/conversations/*/read", (route) => {
				if (unreadCount === 12) unreadCount = 0;
				return route.fulfill({ json: { ok: true } });
			});
			await page.goto("/ai");
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem("yonder.yonder.query-cache")?.includes("message-25")))
				.toBe(true);
			items.push(...historyRows().slice(26));
			unreadCount = 12;
			const { promise, resolve } = Promise.withResolvers<void>();
			await page.route(`**/v1/conversations/${conversation.id}/messages?*`, async (route) => {
				if (previous) await promise;
				await route.fallback();
			});
			const fresh = page.waitForResponse("**/v1/conversations");
			await page.reload();
			await fresh;
			resolve();
			const entry = page.locator("[data-chat-jump-unread]");
			await expect.poll(() => unreadCount).toBe(0);
			await expect(entry).toHaveText("12 条新消息");
			const header = await page.locator("[data-frame-header]:has([data-chat-jump-unread])").boundingBox();
			expect((await entry.boundingBox())?.y).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));
			await page.screenshot({ path: info.outputPath("warm-unread.png"), animations: "disabled" });
			await page.locator('[data-message-id="message-27"]').evaluate((row) => row.scrollIntoView({ block: "center" }));
			await expect(entry).toHaveCount(0);
			const nav = page.getByRole("navigation", { name: "主导航" });
			await nav.getByRole("button", { name: "持续关注", exact: true }).click();
			await expect(page).toHaveURL(/\/tasks$/);
			await nav.getByRole("button", { name: "聊天", exact: true }).click();
			await expect(page.locator('[data-message-id="message-49"]')).toBeInViewport();
			await expect(entry).toHaveCount(0);
		} finally {
			await page.close();
		}
	});
}

for (const phone of [false, true]) {
	test(`${phone ? "phone" : "desktop"} chat loads older pages at the top and preserves the reading position`, async ({
		browser,
	}, info) => {
		const page = await browser.newPage(phone ? devices["iPhone 13"] : { viewport: { width: 1100, height: 700 } });
		const history = Array.from({ length: 45 }, (_, index) => {
			const number = String(index).padStart(2, "0");
			return message(`message-${number}`, `历史消息 ${number}`, index % 2 === 0);
		});
		const api = await isolateChat(page);
		const requests: string[] = [];
		let releasePage: () => void = () => {};
		const waitForRelease = new Promise<void>((resolve) => {
			releasePage = resolve;
		});
		await page.route(`**/v1/conversations/${conversation.id}/messages?*`, async (route) => {
			const cursor = new URL(route.request().url()).searchParams.get("cursor");
			if (cursor) requests.push(cursor);
			if (cursor === "middle") await waitForRelease;
			if (cursor === "oldest" && requests.filter((value) => value === "oldest").length === 1) {
				await route.fulfill({ status: 500, json: { error: { code: "internal", message: "temporary failure" } } });
				return;
			}
			const items =
				cursor === "oldest" ? history.slice(0, 15) : cursor === "middle" ? history.slice(15, 30) : history.slice(30);
			const nextCursor = cursor === "oldest" ? null : cursor === "middle" ? "oldest" : "middle";
			await route.fulfill({ json: { items, nextCursor, hasMore: nextCursor !== null } });
		});
		try {
			await page.goto(`/messages/${conversation.id}`);
			const log = page.getByRole("log");
			const scroll = log.locator("xpath=../..");
			await expect(log.getByText("历史消息 44")).toBeInViewport();
			expect(requests).toEqual([]);
			const first = log.getByText("历史消息 30");
			await scroll.evaluate((element) => {
				element.scrollTop = 0;
			});
			const loading = log.getByRole("status", { name: "正在加载更早的消息…" });
			await expect(loading).toBeVisible();
			await scroll.dispatchEvent("scroll");
			await scroll.dispatchEvent("scroll");
			expect(requests).toEqual(["middle"]);
			const before = await first.boundingBox();
			await page.screenshot({ path: info.outputPath("loading-earlier.png"), animations: "disabled" });
			api.create(message("message-45", "翻页时收到的新消息"));
			await expect(log.getByText("翻页时收到的新消息")).toBeAttached();
			releasePage();
			await expect(log.getByText("历史消息 15")).toBeAttached();
			await expect(first).toBeInViewport();
			expect((await first.boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0);
			await scroll.evaluate((element) => {
				element.scrollTop = 0;
			});
			const retry = log.getByRole("button", { name: "重试加载更早的消息" });
			await expect(retry).toBeVisible();
			await scroll.dispatchEvent("scroll");
			expect(requests).toEqual(["middle", "oldest"]);
			await retry.click();
			await expect(log.getByText("历史消息 00")).toBeAttached();
			await expect(log.getByText("历史消息 15")).toBeInViewport();
			await scroll.evaluate((element) => {
				element.scrollTop = 0;
			});
			await expect(log.getByText("历史消息 00")).toBeInViewport();
			await expect(loading).toHaveCount(0);
			expect(requests).toEqual(["middle", "oldest", "oldest"]);
		} finally {
			releasePage();
			await page.close();
		}
	});
}

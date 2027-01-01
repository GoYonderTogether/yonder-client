import { devices, expect, test } from "@playwright/test";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

test.use({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 1280, height: 820 } });

const original = message("msg-09", "评审改到几点？", true);
const reply = {
	...message("msg-29", "周末的设计评审改到下午两点。"),
	replyToId: original.id,
	replyTo: { id: original.id, senderId: original.senderId, snippet: original.body ?? "" },
};
const items = Array.from({ length: 42 }, (_, i) => {
	if (i === 8) return original;
	if (i === 28) return reply;
	return message(`msg-${String(i + 1).padStart(2, "0")}`, `讨论记录 ${i + 1}`);
});
const quote = '[data-message-id="msg-29"] [data-message-quote]';
const target = '[role="log"] [data-message-id="msg-09"]';

test("keyboard jump returns to the same quote and reading offset after loading older messages", async ({ page }) => {
	const latest = items.slice(15);
	await isolateChat(page, { items: latest });
	let failed = true;
	await page.route(`**/v1/conversations/${conversation.id}/messages*`, (route) => {
		if (!new URL(route.request().url()).searchParams.has("cursor"))
			return route.fulfill({ json: { items: latest, nextCursor: "older", hasMore: true } });
		if (failed) return route.fulfill({ status: 503, json: { error: { code: "unavailable" } } });
		return route.fulfill({ json: { items: items.slice(0, 15), nextCursor: null, hasMore: false } });
	});
	await page.goto("/ai");
	const button = page.locator(quote);
	await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
	await button.focus();
	await expect(button).toBeInViewport();
	const offset = () => button.evaluate((el) => Math.round(el.getBoundingClientRect().top));
	const y = await offset();
	await button.press("Enter");
	const retry = page.locator(".app-notice-action");
	await expect(retry).toBeVisible();
	const hitArea = await retry.boundingBox();
	expect(hitArea?.width).toBeGreaterThanOrEqual(44);
	expect(hitArea?.height).toBeGreaterThanOrEqual(44);
	failed = false;
	await retry.press("Enter");
	const row = page.locator(target);
	await expect(row).toHaveAttribute("data-message-highlighted");
	await expect(row.locator(".message-bubble")).toBeFocused();
	await expect(page.locator("[data-chat-jump-latest]")).toBeVisible();
	await expect(page.locator("[data-chat-jump-back]")).toBeVisible();
	await page.locator("[data-chat-jump-back]").press("Enter");
	await expect(button).toBeFocused();
	await expect.poll(offset).toBeCloseTo(y, 0);
	await page.locator("[data-chat-jump-latest]").click();
	await expect(page.locator("[data-chat-jump-back]")).toHaveCount(0);
});

test("a related reply can open its original outside the focused subset", async ({ page }) => {
	await isolateChat(page, { items });
	await page.route("**/v1/items/task-01", (route) =>
		route.fulfill({
			json: {
				id: "task-01",
				title: "整理周末安排",
				source: "subtask",
				state: "completed",
				botMemberId: bot.id,
				conversationId: conversation.id,
				startedAt: reply.createdAt,
				endedAt: reply.createdAt,
				result: "确认时间",
				failureReason: null,
				relatedMessages: [reply],
				activity: [],
				events: [],
				steps: [],
			},
		}),
	);
	await page.goto("/ai?focus=task-01");
	const focus = page.locator("[data-item-focus]");
	const header = focus.locator("[data-task-chat]");
	await expect(header.getByRole("heading", { name: "整理周末安排" })).toBeVisible();
	await expect(header).toContainText("本次执行结束");
	await expect(header.locator("time")).toHaveAttribute("datetime", reply.createdAt);
	await expect(page.locator("[data-task-pane-reader]")).toHaveCount(0);
	await expect(focus.locator(quote)).toBeVisible();
	await expect(focus.locator('[data-message-id="msg-09"]')).toHaveCount(0);
	for (let visit = 0; visit < 2; visit++) {
		await focus.locator(quote).press("Enter");
		await expect(focus).toHaveCount(0);
		await expect(page.locator(target).locator(".message-bubble")).toBeFocused();
		await expect(page.locator(target)).toBeInViewport();
		await page.goBack();
		await expect(page).toHaveURL(/\/ai\?focus=task-01$/);
		await expect(focus.locator(quote)).toBeVisible();
	}
});

test("a product reference to the same message can be used twice without adding history", async ({ page }) => {
	await isolateChat(page, {
		items: [...items, message("msg-43", "[回到原话](https://yonderbot.net/open/chat/chat-route-check/msg-09)")],
	});
	await page.goto("/ai");
	const link = page.getByText("回到原话", { exact: true });
	await expect(link).toBeVisible();
	const length = await page.evaluate(() => history.length);
	for (let i = 0; i < 2; i++) {
		await link.click();
		await expect(page.locator(target)).toHaveAttribute("data-message-highlighted");
		await expect(page.locator(target)).toBeInViewport();
		await page.locator("[data-chat-jump-latest]").click();
		await expect(link).toBeInViewport();
	}
	expect(await page.evaluate(() => history.length)).toBe(length);
});

test("nearby and unavailable quotes preserve the way back until the reader reaches the end", async ({ page }) => {
	const thread = [...items];
	thread[9] = { ...message("msg-10", "再确认一下。"), replyToId: original.id, replyTo: reply.replyTo };
	thread[10] = {
		...message("msg-11", "还有之前的安排。"),
		replyToId: "missing",
		replyTo: { id: "missing", senderId: bot.id, snippet: "上周的安排" },
	};
	await isolateChat(page, { items: thread });
	await page.goto("/ai");
	const button = page.locator(quote);
	const back = page.locator("[data-chat-jump-back]");
	await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
	const offset = () => button.evaluate((el) => Math.round(el.getBoundingClientRect().top));
	const sourceY = await offset();
	await button.click();
	const row = page.locator(target);
	await expect(row).toHaveAttribute("data-message-highlighted");
	await expect(back).toBeVisible();
	const y = await row.evaluate((el) => el.getBoundingClientRect().top);
	await page.locator('[data-message-id="msg-10"] [data-message-quote]').press("Enter");
	await expect(row.locator(".message-bubble")).toBeFocused();
	await expect(back).toBeVisible();
	expect(await row.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(y, 0);
	await page.locator('[data-message-id="msg-11"] [data-message-quote]').click();
	await expect(page.locator('.app-notice[data-tone="error"]')).toBeVisible();
	await back.click();
	await expect.poll(offset).toBeCloseTo(sourceY, 0);
	await expect(back).toHaveCount(0);
	await button.click();
	await expect(back).toBeVisible();
	await page.locator('[data-message-id="msg-42"]').evaluate((el) => el.scrollIntoView({ block: "end" }));
	await expect(page.locator("[data-chat-jump-latest]")).toHaveCount(0);
	await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
	await expect(page.locator("[data-chat-jump-latest]")).toBeVisible();
	await expect(back).toHaveCount(0);
});

test.describe("phone quote reader", () => {
	const { userAgent, hasTouch, isMobile, viewport } = devices["iPhone 13"];
	test.use({ userAgent, hasTouch, isMobile, viewport });

	test("tap reads beyond the snippet and dismissing keeps the chat in place", async ({ page }) => {
		const body = `${"周末评审的安排如下。".repeat(12)}\n请带上设计稿。`;
		await isolateChat(page, {
			items: items.map((m) =>
				m === original
					? { ...m, body }
					: m === reply
						? { ...m, replyTo: { ...reply.replyTo, snippet: body.slice(0, 80) } }
						: m,
			),
		});
		await page.goto("/ai");
		const button = page.locator(quote);
		await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
		const top = () => button.evaluate((el) => el.getBoundingClientRect().top);
		const before = await top();
		await button.tap();
		const reader = page.getByRole("dialog");
		await expect(reader.locator("p")).toHaveText(body);
		await expect(reader.getByRole("button", { name: "定位到聊天位置" })).toBeInViewport();
		await reader.locator("p").tap();
		await expect(reader).toHaveCount(0);
		await expect.poll(top).toBeCloseTo(before, 0);
		await expect(page.locator(target)).not.toHaveAttribute("data-message-highlighted");
	});

	test("a selected excerpt in a collapsed message is revealed and highlighted without tinting the full bubble", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const excerpt = "唯一需要核对的时间是周六下午两点。";
		const long = { ...original, body: "这段内容在展开前很长。".repeat(95) + excerpt + "最后一段。".repeat(18) };
		const reference = { ...reply, body: `> 「${excerpt}」\n\n再核对一下。` };
		await isolateChat(page, {
			items: items.map((m) => (m.id === long.id ? long : m.id === reference.id ? reference : m)),
		});
		await page.goto("/ai");
		const row = page.locator(target);
		await expect(row.locator("[data-long-message-collapsed]")).toHaveCount(1);
		await page.locator(quote).click();
		const reader = page.getByRole("dialog");
		await expect(reader.locator("p")).toHaveText(excerpt);
		await reader.getByRole("button", { name: "定位到聊天位置" }).click();
		await expect(row).toHaveAttribute("data-message-highlighted");
		await expect(row.locator("[data-long-message-collapsed], [data-message-jump-target]")).toHaveCount(0);
		const mark = await page.evaluate(() => {
			const range = CSS.highlights.get("message-jump-excerpt")?.values().next().value as Range | undefined;
			return {
				text: range?.toString(),
				top: range?.getBoundingClientRect().top,
				bottom: range?.getBoundingClientRect().bottom,
				limit: document.querySelector("[data-chat-jump-latest]")?.getBoundingClientRect().top,
			};
		});
		expect(mark.text).toBe(excerpt);
		expect(mark.top).toBeGreaterThan(0);
		expect(mark.bottom).toBeLessThan(mark.limit ?? 0);
	});
});

test("a late history page cannot replace a newer jump", async ({ page }) => {
	const second = {
		...message("msg-30", "核对第二个时间。"),
		replyToId: "msg-16",
		replyTo: { id: "msg-16", senderId: bot.id, snippet: "讨论记录 16" },
	};
	const latest = items.slice(15).map((m) => (m.id === second.id ? second : m));
	await isolateChat(page, { items: latest });
	const { promise, resolve } = Promise.withResolvers<void>();
	let loading = false;
	await page.route(`**/v1/conversations/${conversation.id}/messages*`, async (route) => {
		if (!new URL(route.request().url()).searchParams.has("cursor"))
			return route.fulfill({ json: { items: latest, nextCursor: "older", hasMore: true } });
		loading = true;
		await promise;
		return route.fulfill({ json: { items: items.slice(0, 15), nextCursor: null, hasMore: false } });
	});
	await page.goto("/ai");
	await page.locator(quote).click();
	await expect.poll(() => loading).toBe(true);
	await page.locator('[data-message-id="msg-30"] [data-message-quote]').click();
	const newer = page.locator('[data-message-id="msg-16"]');
	await expect(newer).toHaveAttribute("data-message-highlighted");
	resolve();
	await expect(page.locator(target)).toHaveCount(1);
	await expect(newer).toBeInViewport();
	await expect(page.locator(target)).not.toHaveAttribute("data-message-highlighted");
});

test("a quote at the end has one return shortcut and restores the original offset", async ({ page }) => {
	await isolateChat(page, { items: items.slice(0, 29) });
	await page.goto("/ai");
	const button = page.locator(quote);
	await expect(button).toBeInViewport();
	const offset = () => button.evaluate((el) => el.getBoundingClientRect().top);
	const before = await offset();
	await button.click();
	const back = page.getByRole("button", { name: "回到引用位置" });
	await expect(back).toBeInViewport();
	await expect(page.locator("[data-chat-jump-latest]")).toHaveCount(0);
	await back.click();
	await expect(button).toHaveAttribute("data-message-jump-target");
	await expect.poll(offset).toBeCloseTo(before, 0);
	await expect(back).toHaveCount(0);
});

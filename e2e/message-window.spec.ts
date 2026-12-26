import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

test.use({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 1180, height: 780 } });

function history() {
	const items = Array.from({ length: 150 }, (_, i) => ({
		...message(`window-${i}`, `会议 **记录** ${i}。`, i % 2 === 0),
		createdAt: new Date(Date.UTC(2026, 11, 25, 10, 0, i)).toISOString(),
	}));
	const original = items[6];
	if (!original || !items[119]) throw new Error("Missing quote fixture");
	items[119] = {
		...items[119],
		replyToId: original.id,
		replyTo: { id: original.id, senderId: original.senderId, snippet: original.body ?? "" },
	};
	return items;
}

test("long chats keep real anchors across offscreen jumps, keyboard return and native find", async ({ page }) => {
	await isolateChat(page, { items: history() });
	await page.goto("/ai");
	const log = page.locator("main [data-conversation-scroll]").first();
	const target = log.locator('[data-message-id="window-6"]');
	const latest = log.locator('[data-message-id="window-149"]');
	const quote = log.locator('[data-message-id="window-119"] [data-message-quote]');
	await expect(latest).toBeInViewport();
	await expect(target).toHaveAttribute("data-message-placeholder");
	const fullHeight = () => log.evaluate((row) => row.scrollHeight);
	const before = await fullHeight();
	await page.keyboard.press("Control+f");
	await expect(log.locator("[data-message-placeholder]")).toHaveCount(0);
	await expect(target.locator("strong")).toHaveText("记录");
	expect(await fullHeight()).toBe(before);
	await page.keyboard.press("Escape");
	await expect(target).toHaveAttribute("data-message-placeholder");
	await quote.evaluate((button) => button.scrollIntoView({ block: "center" }));
	await quote.focus();
	await expect(quote).toBeInViewport();
	const offset = () => quote.evaluate((button) => Math.round(button.getBoundingClientRect().top));
	const top = await offset();
	await quote.press("Enter");
	await expect(target.locator(".message-bubble")).toBeFocused();
	await expect(target).toBeInViewport();
	await expect(latest).toHaveAttribute("data-message-placeholder");
	await page.locator("[data-chat-jump-back]").press("Enter");
	await expect(quote).toBeFocused();
	await expect.poll(offset).toBe(top);
	await expect(target).toHaveAttribute("data-message-placeholder");
	expect(await fullHeight()).toBe(before);
});

test("offscreen keyboard focus and text selections survive scrolling to the latest reply", async ({ page }) => {
	const items = history();
	await isolateChat(page, { items });
	await page.goto("/ai");
	const log = page.locator("main [data-conversation-scroll]").first();
	const first = log.locator('[data-message-id="window-0"]');
	const latest = log.locator('[data-message-id="window-149"]');
	await expect(latest).toBeInViewport();
	await expect(first).toHaveAttribute("data-message-placeholder");
	await first.evaluate((row) => row.scrollIntoView({ block: "start" }));
	const bubble = first.locator(".message-bubble");
	await expect(bubble).toBeInViewport();
	await bubble.focus();
	const selected = log.locator('[data-message-id="window-1"] .message-content');
	await selected.evaluate((node) => window.getSelection()?.selectAllChildren(node));
	await latest.evaluate((row) => row.scrollIntoView({ block: "end" }));
	await expect(latest.locator("strong")).toBeInViewport();
	await expect(bubble).toBeFocused();
	await expect(log.locator('[data-message-id="window-3"]')).toHaveAttribute("data-message-placeholder");
	expect(await page.evaluate(() => window.getSelection()?.toString())).toContain("记录");
});

test("rewrapping a long chat preserves the reading anchor and leaves replies below it", async ({ page }) => {
	const items = history().map((item) => ({
		...item,
		body: item.body + " 请按天整理会议记录，保留每个待办的日期、参与者和负责人。".repeat(4),
	}));
	const api = await isolateChat(page, { items });
	await page.goto("/ai");
	const log = page.locator("main [data-conversation-scroll]").first();
	const last = log.locator('[data-message-id="window-149"]');
	const anchor = log.locator('[data-message-id="window-70"]');
	await expect(last).toBeInViewport();
	await expect.poll(api.connected).toBe(true);
	await expect(anchor).toHaveAttribute("data-message-placeholder");
	await anchor.evaluate((row) => {
		const scroll = row.closest<HTMLElement>("[data-conversation-scroll]");
		if (!scroll) throw new Error("Missing chat scroller");
		scroll.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
		row.scrollIntoView({ block: "start" });
		// Stay clear of fractional scroll padding: the reader anchors the first fully visible row.
		scroll.scrollTop -= 8;
	});
	await expect(anchor.locator("strong")).toBeInViewport();
	const y = () => anchor.evaluate((row) => Math.round(row.getBoundingClientRect().top));
	const top = await y();
	const readingStart = await log.evaluate(
		(scroll) => scroll.getBoundingClientRect().top + parseFloat(getComputedStyle(scroll).paddingTop),
	);
	expect(top - readingStart).toBeGreaterThan(1);
	expect(top - readingStart).toBeLessThan(12);
	await page.setViewportSize({ width: 970, height: 780 });
	await page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
	);
	await expect(last).toHaveAttribute("data-message-placeholder");
	await expect.poll(async () => Math.abs((await y()) - top)).toBeLessThanOrEqual(1);
	api.create({ ...message("new-reply", "新的回复"), createdAt: "2026-11-25T10:30:00Z" });
	await expect(log.locator('[data-message-id="new-reply"]')).toHaveAttribute("data-message-placeholder");
	await expect.poll(async () => Math.abs((await y()) - top)).toBeLessThanOrEqual(1);
});

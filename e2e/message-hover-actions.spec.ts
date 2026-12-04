import { devices, expect, type Locator, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const short = message("hover-01", "这是一条简短的 Bot 回复。");
const wrapped = message(
	"hover-02",
	`${"这是一条会在窄窗口内换行的 Bot 回复。".repeat(4)}\n\n右侧的按钮和最后一行齐平。`,
);
const own = message("hover-03", "这是用户自己的消息。", true);
const streaming = message("hover-04", "还在接收的回复。", false, true);
const labels = ["复制", "引用", "转发"] as const;

function position(locator: Locator) {
	return locator.boundingBox().then((box) => {
		if (!box) throw new Error("Expected a laid-out chat element");
		return box;
	});
}

test("Bot reply shortcuts stay beside the last line and share the existing actions", async ({ page }, info) => {
	await page.setViewportSize({ width: 1280, height: 820 });
	await isolateChat(page, { items: [short, wrapped, own, streaming] });
	await page.addInitScript(() => {
		Object.defineProperty(navigator.clipboard, "writeText", {
			value: async (text: string) => sessionStorage.setItem("copied-for-test", text),
		});
	});
	await page.goto(`/messages/${conversation.id}`);
	const log = page.getByRole("log");
	const item = log.locator(`[data-message-id="${short.id}"]`);
	const strip = item.locator("[data-message-quick-actions]");
	await expect(strip).toHaveCSS("opacity", "0");
	await expect(strip.getByRole("button")).toHaveCount(0);
	await expect(item.locator(".message-bubble")).toHaveText(short.body ?? "");
	await expect(log.locator(`[data-message-id="${own.id}"] [data-message-quick-actions]`)).toHaveCount(0);
	await expect(log.locator(`[data-message-id="${streaming.id}"] [data-message-quick-actions]`)).toHaveCount(0);

	const row = await position(item);
	await page.mouse.move(row.x + row.width - 3, row.y + row.height / 2);
	await expect(strip).toHaveCSS("opacity", "1");
	await expect(strip.getByRole("button")).toHaveCount(3);
	for (const [index, label] of labels.entries()) {
		const button = strip.getByRole("button").nth(index);
		await expect(button).toHaveAccessibleName(label);
		await button.hover();
		const tip = button.locator(".message-quick-action-tip");
		await expect(tip).toBeVisible();
		const [tipBox, buttonBox] = await Promise.all([position(tip), position(button)]);
		expect(tipBox.y + tipBox.height).toBeLessThan(buttonBox.y);
	}
	await strip.getByRole("button", { name: "引用", exact: true }).hover();
	await page.screenshot({ path: info.outputPath("bot-message-hover-actions.png"), animations: "disabled" });

	await page.setViewportSize({ width: 720, height: 780 });
	const longItem = log.locator(`[data-message-id="${wrapped.id}"]`);
	await longItem.getByText("右侧的按钮和最后一行齐平。", { exact: true }).hover();
	const [bubble, toolbar, entry, lastLine] = await Promise.all([
		position(longItem.locator(".message-bubble")),
		position(longItem.locator("[data-message-quick-actions]")),
		position(longItem),
		position(longItem.getByText("右侧的按钮和最后一行齐平。", { exact: true })),
	]);
	expect(toolbar.x).toBeGreaterThan(bubble.x + bubble.width);
	expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(entry.x + entry.width + 1);
	expect(Math.abs(toolbar.y + toolbar.height / 2 - (lastLine.y + lastLine.height / 2))).toBeLessThan(3);
	await longItem.getByRole("button", { name: "引用", exact: true }).hover();
	await page.screenshot({ path: info.outputPath("bot-message-hover-actions-narrow.png"), animations: "disabled" });
	await page.setViewportSize({ width: 1280, height: 820 });
	await item.hover();

	await strip.getByRole("button", { name: "复制", exact: true }).click();
	await expect.poll(() => page.evaluate(() => sessionStorage.getItem("copied-for-test"))).toBe(short.body);
	await strip.getByRole("button", { name: "引用", exact: true }).click();
	const quote = page.locator("[data-message-quote-draft]");
	await expect(quote).toContainText(short.body ?? "");
	await quote.getByRole("button", { name: "取消引用" }).click();
	await item.focus();
	await item.press("Tab");
	await expect(strip.getByRole("button", { name: "复制", exact: true })).toBeFocused();
	await expect(strip).toHaveCSS("opacity", "1");
	await strip.getByRole("button", { name: "转发", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "转发消息" })).toBeVisible();
	await page.keyboard.press("Escape");
});

test.describe("touch layout", () => {
	const { viewport, userAgent } = devices["iPhone 15"];
	test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

	test("desktop shortcuts stay hidden on touch", async ({ page }) => {
		await isolateChat(page, { items: [short] });
		await page.goto(`/messages/${conversation.id}`);
		await expect(page.getByText(short.body ?? "", { exact: true })).toBeVisible();
		await expect(page.locator("[data-message-quick-actions]")).toBeHidden();
	});
});

import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

/**
 * A finger opens the menu where it is, so anchoring the panel at the press point puts the first row
 * ("复制") underneath the thumb. On touch the panel is lifted clear of the finger; with a mouse it
 * still opens at the pointer, which is correct there.
 */
test.use({ screenshot: "off", trace: "off", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("a touch long press keeps the menu and its first row clear of the finger", async ({ page }) => {
	await isolateChat(page, {
		items: [message("t1", "请检查双方消息的气泡。", true), message("t2", "收到。这段 Bot 回复应该可以被选中复制。")],
	});
	await page.goto("/messages/chat-route-check");
	const bubble = page.locator('[data-message-id="t2"] .message-bubble');
	await expect(bubble).toBeVisible();
	// The column still settles onto the newest message after it mounts, so a box read here can be a
	// few dozen pixels stale by the time the finger lands — and the touch then hits the page root
	// instead of the bubble. Take the centre only once a touch there would land on the bubble.
	const pressPoint = () =>
		bubble.evaluate((node) => {
			const box = node.getBoundingClientRect();
			const x = box.x + box.width / 2;
			const y = box.y + box.height / 2;
			return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
		});
	await expect.poll(pressPoint).not.toBeNull();
	const point = await pressPoint();
	if (!point) throw new Error("the bubble never settled under its own centre");
	const { x: pressX, y: pressY } = point;

	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pressX, y: pressY }] });
	await page.waitForTimeout(700);
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();
	const menuBox = await menu.boundingBox();
	const firstRow = await menu.getByRole("menuitem").first().boundingBox();
	if (!menuBox || !firstRow) throw new Error("no menu box");
	// Above the finger when there is room, below it when there is not; never under it.
	const covers = (rect: { y: number; height: number }) => rect.y < pressY && pressY < rect.y + rect.height;
	expect(covers(menuBox)).toBe(false);
	expect(covers(firstRow)).toBe(false);
	expect(menuBox.y !== pressY).toBe(true);
});

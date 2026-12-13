import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";
import { expectSolidSurface } from "./fixtures/surface.ts";

/**
 * The message menu is one compact list: a rule only between kinds of action, a row you can hit on a
 * phone, and a panel that follows its labels instead of a fixed width that either pads or squeezes.
 */
async function openMenu(page: import("@playwright/test").Page, touch: boolean) {
	await isolateChat(page, {
		items: [message("d1", "请检查双方消息的气泡。", true), message("d2", "收到。这段 Bot 回复应该可以被选中复制。")],
	});
	await page.goto("/messages/chat-route-check");
	const bubble = page.locator('[data-message-id="d2"] .message-bubble');
	await expect(bubble).toBeVisible();
	const box = await bubble.boundingBox();
	if (!box) throw new Error("no bubble");
	if (touch) {
		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
		});
		await page.waitForTimeout(700);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} else {
		await bubble.click({ button: "right" });
	}
	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();
	await expectSolidSurface(menu);
	return menu;
}

async function measure(menu: import("@playwright/test").Locator) {
	return menu.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const rows = [...el.querySelectorAll<HTMLElement>('[role="menuitem"]')];
		return {
			width: Math.round(box.width),
			rows: rows.map((row) => Math.round(row.getBoundingClientRect().height)),
			groups: el.querySelectorAll("[data-message-menu-group]").length,
			viewportWidth: window.innerWidth,
		};
	});
}

test.describe("pointer", () => {
	test.use({ viewport: { width: 1280, height: 820 } });
	test("the menu is one list with a rule between kinds of action only", async ({ page }) => {
		const facts = await measure(await openMenu(page, false));
		// copy/quote/forward/select | like/dislike | delete — three groups, so two rules.
		expect(facts.groups).toBeLessThanOrEqual(3);
		expect(facts.rows).toHaveLength(7);
		for (const height of facts.rows) expect(height).toBeLessThanOrEqual(36);
		expect(facts.width).toBeLessThanOrEqual(200);
	});
});

test.describe("touch", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test("a touch row keeps a 44px target while the panel stays narrower than half the screen", async ({ page }) => {
		const facts = await measure(await openMenu(page, true));
		expect(facts.groups).toBeLessThanOrEqual(3);
		for (const height of facts.rows) expect(height).toBeGreaterThanOrEqual(44);
		expect(facts.width).toBeLessThanOrEqual(Math.round(facts.viewportWidth / 2));
	});
});

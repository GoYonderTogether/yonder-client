import { expect, test } from "@playwright/test";
import { bot, isolateChat } from "./chat-fixture.ts";

test("narrow desktop Back keeps the newly revealed conversation list stationary", async ({ page }) => {
	await page.setViewportSize({ width: 600, height: 780 });
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await isolateChat(page);
	await page.goto("/messages");
	const list = page.locator('[data-work-views-area="list"]');
	const detail = page.locator('[data-page-layer="detail"]');
	await expect(list).toBeVisible();
	const rest = await list.evaluate((node) => node.getBoundingClientRect().left);
	await list.getByRole("button", { name: /界面验收 BOT/ }).click();
	await expect(page).toHaveURL(/\/messages\/main$/);
	await expect(detail).toBeVisible();
	await expect(list).toBeHidden();
	await expect
		.poll(() => detail.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41))
		.toBe(0);
	await page.getByRole("textbox", { name: /^对 界面验收/ }).fill("返回时不丢草稿");
	await list.evaluate((node) => {
		node.setAttribute("data-observed-transform", "");
		new MutationObserver(() => {
			if (node.style.transform) node.setAttribute("data-observed-transform", node.style.transform);
		}).observe(node, { attributes: true, attributeFilter: ["style"] });
	});
	await detail.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/messages$/);
	await expect(list).toBeVisible();
	await expect(detail).toBeHidden();
	await expect(list).toHaveAttribute("data-observed-transform", "");
	expect(await list.evaluate((node) => node.getBoundingClientRect().left)).toBeCloseTo(rest, 0);
	await list.getByRole("button", { name: /界面验收 BOT/ }).click();
	await expect(page.getByRole("textbox", { name: /^对 界面验收/ })).toHaveValue("返回时不丢草稿");
});

test("the wide desktop gives chat space, folds the list at its edge and restores the same detail after resizing", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1320, height: 800 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page);
	await page.goto("/messages/main");
	const list = page.locator('[data-work-views-area="list"]');
	const main = page.locator('main[data-work-views-area="content"]');
	const dock = page.locator("[data-detail-dock]");
	const reply = page.getByRole("log");
	const axis = page.getByRole("separator", { name: "拖动调整列表宽度" });
	const width = (node: HTMLElement | SVGElement) => Math.round(node.getBoundingClientRect().width);
	await expect(reply).toBeVisible();
	await expect.poll(() => reply.evaluate(width)).toBe(840);
	await expect.poll(() => main.locator("[data-native-composer] > div").evaluate(width)).toBe(840);
	await expect.poll(() => list.evaluate(width)).toBe(260);
	const status = page.getByRole("button", { name: "Bot 状态", exact: true });
	await status.click();
	await expect.poll(() => dock.evaluate(width)).toBe(320);
	const start = await axis.boundingBox();
	if (!start) throw new Error("Desktop list divider is not visible");
	const x = start.x + start.width / 2;
	await page.mouse.move(x, start.y + 85);
	await page.mouse.down();
	await page.mouse.move(x - 200, start.y + 85, { steps: 10 });
	await page.mouse.up();
	await expect(list).toBeHidden();
	await expect(dock).toBeVisible();
	await expect.poll(() => main.evaluate(width)).toBeGreaterThan(720);
	await page.getByRole("button", { name: "显示列表", exact: true }).click();
	await expect(list).toBeVisible();
	await expect.poll(() => list.evaluate(width)).toBe(260);
	await page.setViewportSize({ width: 600, height: 780 });
	await expect(list).toBeHidden();
	await expect(page.locator("[data-detail-pane]")).not.toBeVisible();
	await expect(main).toBeVisible();
	await expect(page.getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await page.setViewportSize({ width: 1320, height: 800 });
	await expect(list).toBeVisible();
	await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(status).toHaveAttribute("aria-expanded", "true");
	await expect(page.getByRole("navigation")).toBeVisible();
	await expect(page.getByText(bot.displayName, { exact: true }).first()).toBeVisible();
});

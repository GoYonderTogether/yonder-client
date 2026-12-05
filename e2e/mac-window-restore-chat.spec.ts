import { expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, openBotStatus } from "./chat-fixture.ts";

async function simulateMacShell(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		let callback = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++callback,
				unregisterCallback() {},
				invoke: async (command: string) => (command === "get_desktop_refresh_token" ? "layout-fixture" : null),
			},
		});
	});
}

test("Mac narrow Bot status leaves the navigation rail and traffic-light zone unobstructed", async ({ page }, info) => {
	await page.setViewportSize({ width: 480, height: 810 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await simulateMacShell(page);
	await isolateChat(page);
	await page.goto("/messages/main");
	const rail = page.locator("nav").filter({ has: page.locator("header[data-tauri-drag-region]") });
	const dock = page.locator("[data-detail-dock]");
	await expect(rail).toBeVisible();
	const before = await rail.boundingBox();
	if (!before) throw new Error("Expected Mac navigation rail");
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(status).toBeVisible();
	await expect(rail).toBeVisible();
	await expect(rail.getByRole("button", { name: "任务" })).toBeEnabled();
	expect(await rail.boundingBox()).toEqual(before);
	for (const item of [dock, status, status.getByRole("button", { name: "返回", exact: true })]) {
		const box = await item.boundingBox();
		if (!box) throw new Error("Expected bounded details");
		expect(box.x).toBeGreaterThanOrEqual(before.x + before.width - 1);
	}
	expect(await page.evaluate(() => Boolean(document.elementFromPoint(20, 20)?.closest("nav")))).toBe(true);
	await page.screenshot({ path: info.outputPath("mac-narrow-status.png"), animations: "disabled" });
	await status.getByRole("button", { name: "返回", exact: true }).click();
	await expect(status).toBeHidden();
	await expect(page.getByRole("log")).toBeVisible();
});

test("returning from a narrow Mac chat and widening restores the last chat without widening its list", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 480, height: 780 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await simulateMacShell(page);
	await isolateChat(page);
	const other = { ...conversation, id: "other-recent-chat", isPrimary: false, pinned: false, title: "刚才打开的会话" };
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, other] } }));
	await page.goto(`/messages/${other.id}`);
	const list = page.locator('[data-work-views-area="list"]');
	const main = page.locator('[data-work-views-area="content"]');
	const width = (node: HTMLElement | SVGElement) => Math.round(node.getBoundingClientRect().width);
	await expect(main).toBeVisible();
	const input = main.getByRole("textbox", { name: new RegExp(other.title) });
	await input.fill("切换宽度时保留草稿");
	await main.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page).toHaveURL(/\/messages$/);
	await expect(list).toBeVisible();
	await expect(main).toBeHidden();
	await page.setViewportSize({ width: 900, height: 780 });
	await expect(main).toBeVisible();
	await expect(input).toHaveValue("切换宽度时保留草稿");
	await expect.poll(() => list.evaluate(width)).toBe(260);
	const axis = page.getByRole("separator", { name: "拖动调整列表宽度" });
	await page.setViewportSize({ width: 1320, height: 800 });
	await expect.poll(() => list.evaluate(width)).toBe(260);
	await axis.press("ArrowRight");
	await expect.poll(() => list.evaluate(width)).toBe(276);
	await page.setViewportSize({ width: 1460, height: 800 });
	await expect.poll(() => list.evaluate(width)).toBe(276);
	await expect(input).toHaveValue("切换宽度时保留草稿");
	await page.screenshot({ path: info.outputPath("mac-wide-restored-chat.png"), animations: "disabled" });
	const seam = await axis.boundingBox();
	if (!seam) throw new Error("Expected wide divider");
	await page.mouse.move(seam.x + seam.width / 2, seam.y + 92);
	await page.mouse.down();
	await page.mouse.move(seam.x - 37, seam.y + 92, { steps: 8 });
	await page.mouse.up();
	await expect(list).toBeHidden();
	await expect(main.getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await expect(input).toHaveValue("切换宽度时保留草稿");
	await main.getByRole("button", { name: "返回", exact: true }).click();
	await expect(main).toBeVisible();
	await expect(list).toBeVisible();
	await expect.poll(() => list.evaluate(width)).toBe(260);
	// The wide root shows the remembered chat without introducing another history entry.
	await expect(page).toHaveURL(/\/messages$/);
	await expect(input).toHaveValue("切换宽度时保留草稿");
	await page.setViewportSize({ width: 480, height: 780 });
	await expect(page.locator("[data-window-layout]")).toHaveAttribute("data-window-layout", "compact");
	await expect(main).toBeHidden();
	await expect(list).toBeVisible();
	await page.setViewportSize({ width: 900, height: 780 });
	await expect(input).toHaveValue("切换宽度时保留草稿");
	await expect(list.getByRole("button", { name: new RegExp(bot.displayName) })).toBeVisible();
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expect(page).toHaveURL(/\/me/);
	await expect(page.locator("[data-window-layout]")).toHaveAttribute("data-window-layout", "medium");
});

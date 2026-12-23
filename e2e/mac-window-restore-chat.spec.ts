import { expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, openBotStatus } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";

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
	await page.goto("/ai");
	await skipDeviceWelcome(page);
	const rail = page.locator("nav").filter({ has: page.locator("header[data-tauri-drag-region]") });
	const dock = page.locator("[data-detail-dock]");
	await expect(rail).toBeVisible();
	await page.reload();
	await expect(rail).toBeVisible();
	await expect(page.getByRole("heading", { name: "让 Yonder 在这台 Mac 上也能帮你" })).toHaveCount(0);
	const before = await rail.boundingBox();
	if (!before) throw new Error("Expected Mac navigation rail");
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(status).toBeVisible();
	await expect(rail).toBeVisible();
	await expect(rail.getByRole("button", { name: "持续关注" })).toBeEnabled();
	expect(await rail.boundingBox()).toEqual(before);
	await expect(dock).toHaveAttribute("aria-hidden", "true");
	for (const item of [status, status.getByRole("button", { name: "基本资料", exact: true })]) {
		const box = await item.boundingBox();
		if (!box) throw new Error("Expected bounded details");
		expect(box.x).toBeGreaterThanOrEqual(before.x + before.width - 1);
	}
	expect(await page.evaluate(() => Boolean(document.elementFromPoint(20, 20)?.closest("nav")))).toBe(true);
	await page.screenshot({ path: info.outputPath("mac-narrow-status.png"), animations: "disabled" });
	await page.keyboard.press("Escape");
	await expect(page.locator("[data-chat-agent-identity]")).toBeFocused();
	await expect(status).toBeHidden();
	await expect(page.getByRole("log")).toBeVisible();
});

test("Mac keeps a draft when switching Bots in a narrow window and restores the Memory list width", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 480, height: 780 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await simulateMacShell(page);
	await isolateChat(page);
	const secondary = {
		...bot,
		id: "secondary-bot",
		handle: "secondary",
		displayName: "刚才打开的会话",
		isDefault: false,
	};
	const other = {
		...conversation,
		id: "other-recent-chat",
		isPrimary: false,
		pinned: false,
		title: secondary.displayName,
		members: conversation.members.map((member) =>
			member.kind === "bot"
				? { ...member, memberId: secondary.id, handle: secondary.handle, displayName: secondary.displayName }
				: member,
		),
	};
	await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: [secondary] } }));
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, other] } }));
	// AI is the Bot chat itself; the list belongs to Memory, whose selection is the detail beside it.
	await page.goto(`/ai/${other.id}`);
	await expect(page.getByRole("log")).toBeVisible();
	const chatInput = page.getByRole("textbox", { name: new RegExp(other.title) });
	await chatInput.fill("切换宽度时保留草稿");
	const switchBot = async (name: string) => {
		await page.getByRole("button", { name: "设置", exact: true }).click();
		await page.getByRole("button", { name: "我的 Bot", exact: true }).click();
		await page.getByRole("button", { name: new RegExp(`^打开与 ${name}`) }).click();
	};
	await switchBot(bot.displayName);
	await expect(page).toHaveURL(/\/ai$/);
	await switchBot(secondary.displayName);
	await expect(chatInput).toHaveValue("切换宽度时保留草稿");

	await page.goto("/memory");
	const list = page.locator('[data-work-views-area="list"]');
	const main = page.locator('[data-work-views-area="content"]');
	const listWidth = (node: HTMLElement) => Math.round(node.getBoundingClientRect().width);
	await expect(list).toBeVisible();
	await expect(main).toBeHidden();
	// The narrow list is the whole home; the right-hand page has no selection yet.
	expect(await list.evaluate(listWidth)).toBe(396);
	await expect(page.getByRole("separator", { name: "拖动调整列表宽度" })).toHaveCount(0);
	await page.setViewportSize({ width: 900, height: 780 });
	await expect(page.locator("[data-window-layout]")).toHaveAttribute("data-window-layout", "medium");
	await expect.poll(() => list.evaluate(listWidth)).toBe(816);
	await page.setViewportSize({ width: 1320, height: 800 });
	const axis = page.getByRole("separator", { name: "拖动调整列表宽度" });
	await expect.poll(() => list.evaluate(listWidth)).toBe(260);
	await axis.press("ArrowRight");
	await expect.poll(() => list.evaluate(listWidth)).toBe(276);
	await page.setViewportSize({ width: 1460, height: 800 });
	await expect.poll(() => list.evaluate(listWidth)).toBe(276);
	await page.screenshot({ path: info.outputPath("mac-wide-restored-chat.png"), animations: "disabled" });

	// Dragging the seam past its stop folds the list; the content fills the window and keeps the list's width.
	const seam = await axis.boundingBox();
	if (!seam) throw new Error("Expected wide divider");
	await page.mouse.move(seam.x + seam.width / 2, seam.y + 92);
	await page.mouse.down();
	// Past 55% of the minimum width the list folds instead of clamping.
	await page.mouse.move(seam.x - 160, seam.y + 92, { steps: 12 });
	await page.mouse.up();
	await expect(list).toBeHidden();
	// Folding is scoped to the wide window; the header's list control brings it back at the width
	// the fold left it at (the drag clamps to the minimum before folding).
	await page.setViewportSize({ width: 1320, height: 800 });
	await page.getByRole("button", { name: "显示列表", exact: true }).click();
	await expect(list).toBeVisible();
	await expect.poll(() => list.evaluate(listWidth)).toBe(260);
	await page.setViewportSize({ width: 480, height: 780 });
	await expect(page.locator("[data-window-layout]")).toHaveAttribute("data-window-layout", "compact");
	await expect(list).toBeVisible();
	await expect(page.locator('[data-work-views-area="content"]')).toBeHidden();
	await page.screenshot({ path: info.outputPath("mac-compact-memory.png"), animations: "disabled" });

	// The narrow window puts settings over the frame; widening shows the medium window.
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await expect(page).toHaveURL(/\/me/);
	await page.setViewportSize({ width: 900, height: 780 });
	await expect(page.locator("[data-window-layout]")).toHaveAttribute("data-window-layout", "medium");
});

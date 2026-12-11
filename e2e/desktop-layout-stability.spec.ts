import { expect, test } from "@playwright/test";
import { bot, conversation, isolateChat, openBotStatus, person } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

test.beforeEach(({ page }) => simulateDesktopListHost(page));

test("narrow desktop Back keeps the newly revealed conversation list stationary", async ({ page }) => {
	// The legacy messages list split was retired in 3929b7829 (AI is a dedicated Bot chat workspace,
	// a91a09a5c redirects /messages to /ai). Covered list stillness, Back and draft across the split.
	test.skip(true, "Message list split retired in 3929b7829: /messages redirects to /ai, no list pane");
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
	await page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ }).fill("返回时不丢草稿");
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
	await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toHaveValue("返回时不丢草稿");
});

test("the wide desktop gives chat space and restores the same detail after resizing", async ({ page }) => {
	// 3929b7829 replaced the list+chat split with one Bot chat column (Bot switcher, not a list):
	// there is no 260px pane or list separator to measure. Covered wide layout and detail restore.
	test.skip(true, "Message list split retired in 3929b7829: /ai is a single Bot chat column");
	await page.setViewportSize({ width: 1320, height: 800 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page);
	await page.goto("/messages/main");
	const list = page.locator('[data-work-views-area="list"]');
	const main = page.locator('main[data-work-views-area="content"]');
	const dock = page.locator("[data-detail-dock]");
	const reply = page.getByRole("log");
	const width = (node: HTMLElement | SVGElement) => Math.round(node.getBoundingClientRect().width);
	await expect(reply).toBeVisible();
	await expect.poll(() => reply.evaluate(width)).toBe(840);
	await expect.poll(() => main.locator("[data-native-composer] > div").evaluate(width)).toBe(840);
	await expect.poll(() => list.evaluate(width)).toBe(260);
	await openBotStatus(page);
	await expect.poll(() => dock.evaluate(width)).toBe(320);
	await page.setViewportSize({ width: 600, height: 780 });
	await expect(list).toBeHidden();
	await expect(page.locator("[data-detail-pane]")).not.toBeVisible();
	await expect(main).toBeVisible();
	await expect(page.getByRole("button", { name: "返回", exact: true })).toBeVisible();
	await page.setViewportSize({ width: 1320, height: 800 });
	await expect(list).toBeVisible();
	await expect(page.getByRole("region", { name: "Bot 状态", exact: true })).toBeVisible();
	await expect(page.getByRole("navigation")).toBeVisible();
	await expect(page.getByText(bot.displayName, { exact: true }).first()).toBeVisible();
});

for (const rightOpen of [false, true]) {
	test(`dragging past the minimum enters single-page chat with right panel ${rightOpen ? "open" : "closed"}`, async ({
		page,
	}) => {
		// 3929b7829 retired the resizable list column; no 拖动调整列表宽度 separator exists on /ai.
		// Covered drag-to-fold, the Back control and draft survival through the split.
		test.skip(true, "Message list split retired in 3929b7829: no list separator to drag");
		await page.setViewportSize({ width: 1320, height: 800 });
		await page.emulateMedia({ reducedMotion: "no-preference" });
		await isolateChat(page);
		// On the wide list root the main Bot was implicit. Folding must keep that chat open.
		const path = rightOpen ? "/messages/main" : "/messages";
		await page.goto(path);
		const list = page.locator('[data-work-views-area="list"]');
		const detail = page.locator('[data-page-layer="detail"]');
		const axis = page.getByRole("separator", { name: "拖动调整列表宽度" });
		const back = detail.getByRole("button", { name: "返回", exact: true });
		const draft = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
		const width = (node: HTMLElement | SVGElement) => Math.round(node.getBoundingClientRect().width);
		await draft.fill("收起后仍保留我的草稿");
		const evidence = process.env.YONDER_E2E_EVIDENCE_DIR;
		if (evidence && !rightOpen) await page.screenshot({ path: `${evidence}/split-chat.png`, animations: "disabled" });
		const drag = async (delta: number) => {
			const box = await axis.boundingBox();
			if (!box) throw new Error("Message divider not visible");
			const x = box.x + box.width / 2;
			const y = box.y + 122;
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + delta, y, { steps: 10 });
		};
		await drag(48);
		await page.mouse.up();
		await expect.poll(() => list.evaluate(width)).toBe(308);
		await drag(-55);
		await expect.poll(() => list.evaluate(width)).toBe(260);
		await page.mouse.up();
		await expect.poll(() => list.evaluate(width)).toBe(260);
		if (rightOpen) {
			await openBotStatus(page);
			const right = page.getByRole("separator", { name: "调整详情窗格宽度" });
			await right.press("End");
			await expect.poll(() => page.locator("[data-detail-dock]").evaluate(width)).toBeGreaterThan(400);
		}
		await drag(-144);
		// The left column is gone before mouseup, rather than snapping back from under the mouse.
		await expect(list).toBeHidden();
		await expect(back).toBeVisible();
		await expect(page.getByRole("button", { name: "显示列表", exact: true })).toHaveCount(0);
		await page.mouse.up();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(draft).toHaveValue("收起后仍保留我的草稿");
		if (rightOpen) {
			await openBotStatus(page);
			const layer = page.getByRole("dialog", { name: "Bot 状态", exact: true });
			await expect(layer).toBeVisible();
			await expect(page.getByRole("separator", { name: "调整详情窗格宽度" })).toHaveCount(0);
			await layer.getByRole("button", { name: "返回", exact: true }).click();
			await expect(layer).toBeHidden();
		}
		if (evidence && !rightOpen) await page.screenshot({ path: `${evidence}/single-chat.png`, animations: "disabled" });
		await back.click();
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await expect(list).toBeVisible();
		await expect(detail).toBeVisible();
		await expect(back).toHaveCount(0);
		await expect.poll(() => list.evaluate(width)).toBe(260);
		if (evidence && !rightOpen)
			await page.screenshot({ path: `${evidence}/restored-split-chat.png`, animations: "disabled" });
		await expect(draft).toHaveValue("收起后仍保留我的草稿");
	});
}

test("a wide group chat restores the message column without leaving the current chat", async ({ page }, info) => {
	// Group chats were paused in a91a09a5c (a group renders 这个页面不存在), and 3929b7829 retired the
	// list column this tested. Covered restoring the split beside a group chat.
	test.skip(true, "Group chats paused in a91a09a5c and the list split retired in 3929b7829");
	await page.setViewportSize({ width: 1388, height: 780 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { group: true, ownerId: person.id });
	const path = `/messages/${conversation.id}`;
	await page.goto(path);
	const list = page.locator('[data-work-views-area="list"]');
	const chat = page.locator('[data-page-layer="detail"]');
	const back = chat.getByRole("button", { name: "返回", exact: true });
	const draft = chat.getByRole("textbox", { name: /界面验收群聊/ });
	const separator = page.getByRole("separator", { name: "拖动调整列表宽度" });
	await draft.fill("展开左侧列表时保留这段草稿");
	const seam = await separator.boundingBox();
	if (!seam) throw new Error("Expected the desktop message divider");
	const x = seam.x + seam.width / 2;
	await page.mouse.move(x, seam.y + 120);
	await page.mouse.down();
	await page.mouse.move(x - 30, seam.y + 120, { steps: 8 });
	await page.mouse.up();
	await expect(list).toBeHidden();
	await expect(back).toBeVisible();
	await page.screenshot({ path: info.outputPath("chat-list-folded.png"), animations: "disabled" });
	await back.click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await expect(list).toBeVisible();
	await expect(draft).toHaveValue("展开左侧列表时保留这段草稿");
	await expect(separator).toBeVisible();
	const [listBox, chatBox] = await Promise.all([list.boundingBox(), chat.boundingBox()]);
	if (!listBox || !chatBox) throw new Error("Expected both columns to be visible");
	expect(Math.round(listBox.width)).toBe(260);
	expect(listBox.x + listBox.width).toBeLessThanOrEqual(chatBox.x);
	await page.mouse.move(1320, 680);
	await page.screenshot({ path: info.outputPath("chat-list-restored.png"), animations: "disabled" });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { devices, expect, type Page, test } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const own = message("review-01", "把周末计划整理一下，我想转给群里。", true);
const short = message("review-02", "整理好了，计划和附件都在下面。");
const long = message(
	"review-03",
	"周六上午去市场补货，下午留两小时完成设计稿。周日对照清单检查一遍，把没完成的事项移到下周。",
);
const photo = readFileSync(new URL("./fixtures/meeting-check-photo.jpg", import.meta.url));
const image: Message = {
	...message("review-04", null),
	attachments: [
		{ id: "review-image", name: "周末封面.jpg", mimeType: "image/jpeg", size: photo.length, kind: "image" },
	],
};
const file: Message = {
	...message("review-05", null),
	attachments: [{ id: "review-file", name: "周末计划.pdf", mimeType: "application/pdf", size: 48200, kind: "file" }],
};
const members = conversation.members.map((m) => ({ ...m, kind: "person" as const }));
const destinations = [
	{ ...conversation, members, id: "design-review", title: "设计评审群", kind: "group", isPrimary: false },
	{ ...conversation, members, id: "weekend-group", title: "周末计划群", kind: "group", isPrimary: false },
];

const entry = (page: Page, item: Message) => page.locator(`[data-message-id="${item.id}"]`);
const bubble = (page: Page, item: Message) => entry(page, item).locator(".message-bubble");
const row = (page: Page, item: Message) => page.locator(".message-selection-row").filter({ has: entry(page, item) });
const menu = (page: Page) => page.getByRole("menu", { name: "消息菜单" });

async function setup(page: Page, items: Message[]) {
	await isolateChat(page, { items });
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [conversation, ...destinations] } }),
	);
	await page.route("**/v1/attachments/review-image/download?*", (route) =>
		route.fulfill({ json: { url: "https://media.test/weekend-review.jpg" } }),
	);
	await page.route("https://media.test/weekend-review.jpg", (route) =>
		route.fulfill({ contentType: "image/jpeg", headers: { "access-control-allow-origin": "*" }, body: photo }),
	);
	await page.goto(`/messages/${conversation.id}`);
}

test("custom quote and forward icons work across hover and a single-level menu", async ({ page }, info) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await setup(page, [own, short, long]);
	await bubble(page, short).hover();
	const shortcut = entry(page, short).locator("[data-message-quick-actions]");
	for (const [label, name] of [
		["回复", "quote"],
		["转发", "forward"],
	] as const) {
		const icon = shortcut.getByRole("button", { name: label }).locator(`[data-message-action-icon="${name}"]`);
		await expect(icon).toBeVisible();
		await expect(icon).toHaveAttribute("fill", "none");
		await expect(icon).toHaveAttribute("stroke", "currentColor");
		await expect(icon.locator('[fill]:not([fill="none"])')).toHaveCount(0);
	}
	await page.screenshot({ path: info.outputPath("01-custom-icons.png") });
	await shortcut.getByRole("button", { name: "更多" }).click();
	await expect(menu(page).getByRole("menuitem")).toHaveText(["记下", "多选", "点赞", "点踩", "删除"]);
	await expect(menu(page).getByRole("menuitem", { name: "更多" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await page.setViewportSize({ width: 650, height: 780 });
	await page.mouse.click(220, 530);
	const before = await bubble(page, long).boundingBox();
	await bubble(page, long).hover();
	await entry(page, long).getByRole("button", { name: "更多" }).click();
	await expect(menu(page).getByRole("menuitem")).toHaveText([
		"复制",
		"回复",
		"选取文字",
		"转发",
		"记下",
		"多选",
		"点赞",
		"点踩",
		"删除",
	]);
	expect(await bubble(page, long).boundingBox()).toEqual(before);
	await page.mouse.move(240, 650);
	await page.screenshot({ path: info.outputPath("02-flat-menu.png") });
});

test("selection moves existing incoming bubbles, highlights the full row and forwards mixed messages", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await setup(page, [own, short, image, file]);
	const sent: Array<{ src: string; dest: string }> = [];
	await page.route("**/v1/messages/*/forward", (route) => {
		const src = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		const { conversationId: dest, clientNonce } = route.request().postDataJSON() as {
			conversationId: string;
			clientNonce: string;
		};
		sent.push({ src, dest });
		return route.fulfill({
			json: {
				clientNonce,
				message: {
					...[short, image, file].find(({ id }) => id === src),
					id: clientNonce,
					conversationId: dest,
					clientNonce,
				},
			},
		});
	});
	await expect
		.poll(() =>
			entry(page, image)
				.locator("img")
				.evaluate((el: HTMLImageElement) => el.naturalWidth),
		)
		.toBeGreaterThan(0);
	const leftBefore = await bubble(page, short).boundingBox();
	const rightBefore = await bubble(page, own).boundingBox();
	if (!leftBefore || !rightBefore) throw new Error("Expected both chat bubbles");
	const sameBubble = await bubble(page, short).elementHandle();
	await bubble(page, short).click({ button: "right" });
	const frames = process.env.YONDER_SELECTION_FRAMES;
	if (frames) await page.screenshot({ path: join(frames, "before.png") });
	await menu(page).getByRole("menuitem", { name: "多选" }).click();
	if (frames) {
		const capture = async (index: number, currentTime: number) => {
			await page.evaluate((time) => {
				const probe = document.querySelector(".message-selection-row[data-message-selecting]");
				if (probe) getComputedStyle(probe).backgroundColor;
				const w = window as Window & { selectionTransitions?: Animation[] };
				w.selectionTransitions ??= document
					.getAnimations()
					.filter(
						(a) =>
							(a.effect as KeyframeEffect | null)?.target instanceof Element &&
							Boolean(((a.effect as KeyframeEffect).target as Element).closest(".message-selection-row")),
					);
				for (const motion of w.selectionTransitions) {
					motion.pause();
					motion.currentTime = time;
				}
			}, currentTime);
			await page.screenshot({ path: join(frames, `motion-${String(index).padStart(2, "0")}.png`) });
		};
		for (let index = 0; index < 12; index++) await capture(index, (200 * index) / 11);
		await page.evaluate(() => {
			const w = window as Window & { selectionTransitions?: Animation[] };
			for (const motion of w.selectionTransitions ?? []) motion.finish();
			w.selectionTransitions = undefined;
		});
	}
	await expect(row(page, short)).toHaveAttribute("data-message-selected", "true");
	await expect(row(page, short).getByRole("checkbox")).toBeChecked();
	await expect.poll(async () => (await bubble(page, short).boundingBox())?.x ?? 0).toBeGreaterThan(leftBefore.x + 20);
	expect((await bubble(page, own).boundingBox())?.x).toBeCloseTo(rightBefore.x, 0);
	expect(await sameBubble?.evaluate((el) => el.isConnected)).toBe(true);
	await expect(row(page, short).locator(".message-selection-indicator")).toHaveCSS("opacity", "1");
	await expect(row(page, short)).toHaveCSS("background-color", "rgb(234, 245, 255)");
	const rowBox = await row(page, short).boundingBox();
	if (!rowBox) throw new Error("Expected a selectable row");
	expect(rowBox.width).toBeGreaterThan(leftBefore.width + 120);
	await page.mouse.click(rowBox.x + rowBox.width - 24, rowBox.y + rowBox.height / 2);
	await expect(row(page, short).getByRole("checkbox")).not.toBeChecked();
	await page.mouse.click(rowBox.x + rowBox.width - 24, rowBox.y + rowBox.height / 2);
	await expect(row(page, short).getByRole("checkbox")).toBeChecked();
	await row(page, image).getByRole("checkbox").check();
	await row(page, file).getByRole("checkbox").check();
	await expect(page.getByText("已选择 3 条消息", { exact: true })).toBeVisible();
	await page.mouse.move(70, 670);
	await page.screenshot({ path: info.outputPath("03-full-row-selection.png"), animations: "disabled" });
	if (frames) await page.screenshot({ path: join(frames, "selected.png"), animations: "disabled" });
	await page.getByRole("button", { name: "转发", exact: true }).click();
	await page.getByText("逐条转发", { exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "转发 3 条消息" });
	await dialog.getByRole("checkbox", { name: "设计评审群" }).check();
	await dialog.getByRole("checkbox", { name: "周末计划群" }).check();
	await dialog.getByRole("button", { name: "转发", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.getByRole("checkbox", { name: "选择消息" })).toHaveCount(0);
	expect(sent).toEqual(
		destinations.flatMap(({ id }) => [short, image, file].map(({ id: src }) => ({ src, dest: id }))),
	);
	await expect.poll(async () => (await bubble(page, short).boundingBox())?.x ?? 0).toBeCloseTo(leftBefore.x, 0);
});

test("only selection mode mounts checkboxes and focuses the initially selected message", async ({ page }) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const streaming = message("review-06", "正在补充进度。", false, true);
	await setup(page, [own, short, streaming]);
	const indicator = row(page, short).locator(".message-selection-indicator");
	const original = await indicator.elementHandle();
	const controls = page.locator(".message-selection-control");
	const checks = page.locator(".message-selection-indicator svg");
	await expect(controls).toHaveCount(0);
	await expect(checks).toHaveCount(0);
	for (const item of [short, own]) {
		await bubble(page, item).click({ button: "right" });
		await menu(page).getByRole("menuitem", { name: "多选" }).click();
		const checkbox = row(page, item).getByRole("checkbox", { name: "选择消息" });
		await expect(checkbox).toBeFocused();
		await expect(checkbox).toBeChecked();
		await expect(controls).toHaveCount(2);
		await expect(checks).toHaveCount(1);
		await expect(row(page, streaming)).toBeVisible();
		await expect(row(page, streaming).locator("input, .message-selection-indicator")).toHaveCount(0);
		expect(await original.evaluate((el) => el.isConnected)).toBe(true);
		await page.keyboard.press("Space");
		await expect(checkbox).not.toBeChecked();
		await expect(page.getByText("已选择 0 条消息")).toBeVisible();
		await expect(page.locator("[data-message-selection-bar]").getByRole("button", { name: "转发" })).toBeDisabled();
		await expect(checks).toHaveCount(0);
		await page.keyboard.press("Space");
		await expect(checkbox).toBeChecked();
		await expect(checks).toHaveCount(1);
		await page.getByRole("button", { name: "取消", exact: true }).click();
		await expect(controls).toHaveCount(0);
		await expect(checks).toHaveCount(0);
		expect(await original.evaluate((el) => el.isConnected)).toBe(true);
	}
});

test("AI multi-select preserves draft and attachments, supports range and cancels without sending", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1180, height: 770 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items: [own, short, long] });
	await page.goto("/ai");
	const editor = page.locator(".composer-box textarea:visible").first();
	await editor.fill("保留的草稿");
	const draft = page.getByRole("button", { name: "预览 draft.txt", exact: true });
	await page
		.getByLabel("上传文件", { exact: true })
		.setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("草稿") });
	await expect(draft).toBeVisible();
	await bubble(page, long).click({ button: "right" });
	await menu(page).getByRole("menuitem", { name: "多选" }).click();
	await expect(editor).toHaveCount(0);
	await page.getByRole("button", { name: "连续选择" }).click();
	await row(page, own).getByRole("checkbox").click();
	await expect(row(page, short).getByRole("checkbox")).toBeChecked();
	await expect(page.getByText("已选择 3 条消息")).toBeVisible();
	await page.getByRole("button", { name: "删除", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "删除这 3 条消息？" })).toBeVisible();
	await page.getByRole("dialog").getByRole("button", { name: "取消", exact: true }).last().click();
	await expect(page.getByText("已选择 3 条消息")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(editor).toHaveValue("保留的草稿");
	await expect(draft).toBeVisible();
});
test.describe("phone", () => {
	const { viewport, userAgent } = devices["iPhone 15"];
	test.use({ viewport, userAgent, isMobile: true, hasTouch: true });
	test("long press presents all actions and tap selects a row without motion when requested", async ({
		page,
	}, info) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setup(page, [own, short, long]);
		await expect(entry(page, short).locator("[data-message-quick-actions]")).toBeHidden();
		const box = await bubble(page, short).boundingBox();
		if (!box) throw new Error("Expected a visible message bubble");
		const session = await page.context().newCDPSession(page);
		await session.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + 30, y: box.y + 12 }],
		});
		await expect(menu(page).getByRole("menuitem")).toHaveText([
			"复制",
			"回复",
			"选取文字",
			"转发",
			"记下",
			"多选",
			"点赞",
			"点踩",
			"删除",
		]);
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		await page.screenshot({ path: info.outputPath("04-phone-menu.png") });
		await menu(page).getByRole("menuitem", { name: "多选" }).tap();
		await expect(row(page, short).getByRole("checkbox")).toBeChecked();
		await expect(row(page, short).locator(".message-selection-content")).toHaveCSS("transition-duration", "0s");
		await row(page, long).getByRole("checkbox").tap();
		await expect(row(page, long)).toHaveAttribute("data-message-selected", "true");
		await page.screenshot({ path: info.outputPath("05-phone-selection.png") });
		await expect(page.locator("[data-shell-topbar]").getByText("已选择 2 条消息")).toBeVisible();
		await expect(page.locator("textarea:visible")).toHaveCount(0);
		await expect(page.locator("[data-mobile-dock-root] [data-liquid-lens-bar]")).toHaveCount(0);
		await page.getByRole("button", { name: "转发", exact: true }).tap();
		await page.getByRole("dialog").getByRole("button", { name: "取消", exact: true }).last().tap();
		await expect(row(page, short).getByRole("checkbox")).toBeChecked();
		await page.getByRole("button", { name: "取消", exact: true }).tap();
		await expect(page.locator("[data-message-selection-bar]")).toHaveCount(0);
	});
});

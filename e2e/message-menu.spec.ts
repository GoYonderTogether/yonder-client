import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { dragExcerptHandle, selectMessageText } from "./fixtures/touch-excerpt.ts";

/** The main Bot menu groups message actions, feedback and destructive actions. People menus are covered separately. */
test.use({ screenshot: "off", trace: "off" });

const longText =
	"这是一段足够长的中文，用来确认聊天气泡的正文会排满自己的行，并且多行气泡仍然是一个完整矩形，不会因为头像而变窄或被切断。";
const incomingText = "先看这一段。";
const messageMenu = (page: Page) => page.getByRole("menu", { name: "消息菜单" });

async function openChat(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, {
		items: [
			message("menu-01", incomingText),
			message("menu-02", "这条仍由我发送。", true),
			message("menu-03", longText.repeat(2)),
		],
	});
	await page.goto("/ai");
	const runs = page.getByRole("log").locator("[data-message-run]");
	// Bot, own, Bot again: the Bot's run splits around the person's message.
	await expect(runs).toHaveCount(3);
	const own = page.locator('[data-message-id="menu-02"]');
	const incoming = page.locator('[data-message-id="menu-01"]');
	return { runs, own, incoming };
}

test("a long Bot reply wraps inside its column and keeps four equal corners", async ({ page }) => {
	await openChat(page);
	const bubble = page.locator('[data-message-id="menu-03"] .message-bubble');
	await expect(bubble).toBeVisible();
	const geometry = await bubble.evaluate((element) => {
		const column = element.closest(".message-run-messages");
		if (!column) throw new Error("Expected a message column");
		const style = getComputedStyle(element);
		const text = document.createRange();
		text.selectNodeContents(element.querySelector(".message-content") ?? element);
		return {
			columnWidth: column.getBoundingClientRect().width,
			width: element.getBoundingClientRect().width,
			lines: new Set([...text.getClientRects()].map((line) => line.top)).size,
			radii: [
				style.borderTopLeftRadius,
				style.borderTopRightRadius,
				style.borderBottomRightRadius,
				style.borderBottomLeftRadius,
			],
		};
	});
	expect(geometry.lines).toBeGreaterThan(1);
	expect(geometry.width).toBeLessThanOrEqual(geometry.columnWidth + 1);
	expect(geometry.radii).toEqual(["18px", "18px", "18px", "18px"]);
});

test("the header's Bot status control opens the Bot's own pane", async ({ page }) => {
	await openChat(page);
	await page.getByRole("button", { name: "助理状态", exact: true }).click();
	const pane = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(pane.getByRole("button", { name: "基本资料", exact: true })).toBeVisible();
	await expect(pane.getByRole("heading", { name: "近期动态", exact: true })).toBeVisible();
	await expect(pane.getByRole("radio", { name: "动态", exact: true })).toBeChecked();
	await expect(pane.getByRole("radio", { name: "设定", exact: true })).toBeVisible();
});

test("the message menu is the consolidated copy, quote, forward, select, feedback and delete list", async ({
	page,
}) => {
	const { incoming } = await openChat(page);
	const menu = messageMenu(page);
	await incoming.locator(".message-bubble").click({ button: "right" });
	await expect(menu.getByRole("menuitem")).toHaveText([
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
	await expect(menu.locator("[data-message-menu-group]").first()).toHaveAttribute("data-message-menu-group", "content");
	await expect(menu.locator("[data-message-menu-group]")).toHaveCount(3);
	// A person's message has no feedback rows, so only the content and manage groups remain.
	await page.keyboard.press("Escape");
	await expect(incoming.locator(".message-bubble")).toBeFocused();
	await page.locator('[data-message-id="menu-02"]').click({ button: "right" });
	await expect(menu.getByRole("menuitem")).toHaveText(["复制", "回复", "转发", "记下", "多选", "删除"]);
	await expect(menu.getByRole("menuitem", { name: "点赞" })).toHaveCount(0);
});

test("copy writes the selected message text to the clipboard", async ({ page }) => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value: string) => document.body.setAttribute("data-copied-text", value) },
		});
	});
	const { incoming } = await openChat(page);
	await incoming.locator(".message-bubble").click({ button: "right" });
	await messageMenu(page).getByRole("menuitem", { name: "复制" }).click();
	await expect(page.locator("body")).toHaveAttribute("data-copied-text", incomingText);
	const notice = page.locator('.app-notice[data-tone="info"]');
	await expect(notice).toHaveText("已复制");
	await expect(notice.locator("svg")).toHaveCount(0);
});

test("system lines, question cards and failure notices have no message menu", async ({ page }) => {
	await isolateChat(page, {
		items: [
			{
				...message("menu-11", null),
				type: "system",
				system: { event: "joined", actorName: null, targetNames: ["林知夏"] },
			},
			{
				...message("menu-12", "计划怎么写？"),
				questionCard: {
					state: "open",
					version: 1,
					questions: [{ id: "plan", kind: "text", question: "计划怎么写？" }],
				},
			},
			{
				...message("menu-13", null),
				run: {
					id: "failed-run",
					conversationId: conversation.id,
					messageId: "menu-13",
					userMessageId: "menu-10",
					status: "failed",
				},
			},
		],
	});
	await page.goto("/ai");
	for (const id of ["menu-11", "menu-12", "menu-13"]) {
		await page.locator(`[data-message-id="${id}"]`).first().click({ button: "right" });
		await expect(messageMenu(page)).toBeHidden();
	}
});

test("Shift+F10 opens a focused menu and Escape restores the trigger", async ({ page }) => {
	const { incoming } = await openChat(page);
	const menu = messageMenu(page);
	const rows = menu.getByRole("menuitem");
	const bubble = incoming.locator(".message-bubble");
	await bubble.press("Shift+F10");
	await expect(rows.first()).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(rows.nth(1)).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
	await expect(bubble).toBeFocused();
});

async function openRecordingCards(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, {
		items: [
			{
				...message("rec-self", null, true),
				meeting: {
					id: "meeting-self",
					title: "我方录音笔记",
					startedAt: Date.parse("2026-11-15T08:00:00Z"),
					durationMs: 125_000,
					status: "completed",
				},
			},
			{
				...message("rec-bot", null, false),
				meeting: {
					id: "meeting-bot",
					title: "Bot 录音笔记",
					startedAt: Date.parse("2026-11-15T09:00:00Z"),
					durationMs: 240_000,
					status: "completed",
				},
			},
		],
	});
	await page.goto("/ai");
	const selfCard = page.locator('[data-message-id="rec-self"] button[data-interaction-card]');
	const botCard = page.locator('[data-message-id="rec-bot"] button[data-interaction-card]');
	await expect(selfCard).toBeVisible();
	await expect(botCard).toBeVisible();
	return { selfCard, botCard };
}

test("desktop recording note cards open the message menu from icon, title, and Shift+F10", async ({ page }) => {
	const { selfCard, botCard } = await openRecordingCards(page);
	const menu = messageMenu(page);
	await selfCard.locator(".interaction-card-glyph svg").click({ button: "right" });
	await expect(menu).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: "删除" })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: "点赞" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();

	await botCard.locator(".interaction-card-title").click({ button: "right" });
	await expect(menu).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: "删除" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();

	await botCard.focus();
	await botCard.press("Shift+F10");
	await expect(menu).toBeVisible();
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
	await expect(botCard).toBeFocused();
});

test("native contextmenu fallback blocks chrome controls and keeps inputs and links", async ({ page }) => {
	await isolateChat(page, { items: [message("link-01", "访问 [示例链接](https://example.org/doc) 阅读。")] });
	await page.goto("/ai");
	const botStatus = page.getByRole("button", { name: "助理状态", exact: true });
	const composer = page.locator(".composer-text:visible");
	const link = page.locator(".message-content a");
	await expect(botStatus).toBeVisible();
	await expect(composer).toBeVisible();
	await expect(link).toBeVisible();

	const buttonPrevented = await botStatus.evaluate((el) => {
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
		return !el.dispatchEvent(event);
	});
	const inputPrevented = await composer.evaluate((el) => {
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
		return !el.dispatchEvent(event);
	});
	const linkPrevented = await link.evaluate((el) => {
		const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
		return !el.dispatchEvent(event);
	});
	expect(buttonPrevented).toBe(true);
	expect(inputPrevented).toBe(false);
	expect(linkPrevented).toBe(false);
});

async function beginTouch(page: Page, target: Locator) {
	await target.scrollIntoViewIfNeeded();
	const box = await target.boundingBox();
	if (!box) throw new Error("Expected a visible touch target");
	const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	const session = await page.context().newCDPSession(page);
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
	return { session, point };
}

async function expectInsideViewport(menu: Locator, page: Page) {
	await expect(menu).toBeVisible();
	const box = await menu.boundingBox();
	const viewport = page.viewportSize();
	if (!box || !viewport) throw new Error("Expected a menu and viewport");
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.y).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
	expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

test.describe("touch", () => {
	const { viewport, userAgent } = devices["iPhone 15"];
	test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

	test.beforeEach(async ({ page }) => {
		// Real CDP touch enters through pointer events. Suppress browser contextmenu early so it cannot open the app menu.
		await page.addInitScript(() => {
			document.addEventListener(
				"contextmenu",
				(event) => {
					event.preventDefault();
					event.stopPropagation();
				},
				{ capture: true },
			);
		});
	});

	test("holding a message bubble opens the touch menu before the finger lifts", async ({ page }) => {
		const { incoming } = await openChat(page);
		const { session } = await beginTouch(page, incoming.locator(".message-bubble"));
		const menu = messageMenu(page);
		try {
			await expect(menu.getByRole("menuitem")).toHaveText([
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
			await expectInsideViewport(menu, page);
		} finally {
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
		await expect(menu).toBeVisible();
	});

	test("moving more than 8px cancels a pending message long press", async ({ page }) => {
		const { incoming } = await openChat(page);
		const { session, point } = await beginTouch(page, incoming.locator(".message-bubble"));
		try {
			await session.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [{ x: point.x, y: point.y + 12 }],
			});
			// Verify absence after the 450ms threshold while the finger is still down.
			await page.waitForTimeout(500);
			await expect(messageMenu(page)).toBeHidden();
		} finally {
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
	});

	test("holding self and Bot recording note cards opens the touch menu without opening detail", async ({ page }) => {
		const { selfCard, botCard } = await openRecordingCards(page);
		const menu = messageMenu(page);

		const selfTouch = await beginTouch(page, selfCard.locator(".interaction-card-glyph"));
		try {
			await expect(menu).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "删除" })).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "点赞" })).toHaveCount(0);
			await expectInsideViewport(menu, page);
		} finally {
			await selfTouch.session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
		await expect(menu).toBeVisible();
		await expect(page).toHaveURL(/\/ai$/);
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();

		const botTouch = await beginTouch(page, botCard.locator(".interaction-card-title"));
		try {
			await expect(menu).toBeVisible();
			await expect(menu.getByRole("menuitem", { name: "删除" })).toBeVisible();
			await expectInsideViewport(menu, page);
		} finally {
			await botTouch.session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
		await expect(menu).toBeVisible();
		await expect(page).toHaveURL(/\/ai$/);
	});

	test("moving more than 8px cancels a pending recording card long press", async ({ page }) => {
		const { botCard } = await openRecordingCards(page);
		const { session, point } = await beginTouch(page, botCard.locator(".interaction-card-title"));
		try {
			await session.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [{ x: point.x, y: point.y + 12 }],
			});
			await page.waitForTimeout(500);
			await expect(messageMenu(page)).toBeHidden();
		} finally {
			await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		}
	});
});

test.describe("touch excerpts", () => {
	const { viewport, userAgent } = devices["iPhone 13"];
	test.use({ viewport, userAgent, isMobile: true, hasTouch: true });
	test("a link hold keeps the app in place and copies only that destination", async ({ page }) => {
		const href = "https://example.org/info?q=123";
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", {
				value: { writeText: async (value: string) => document.body.setAttribute("data-copied-text", value) },
			});
		});
		await isolateChat(page, { items: [message("external", `访问 [这个地址](${href}) 阅读。`)] });
		await page.goto("/ai");
		const link = page.locator(".message-content a");
		const { session } = await beginTouch(page, link);
		const menu = messageMenu(page);
		await expect(menu.getByRole("menuitem")).toHaveText(["打开链接", "复制链接"]);
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		await expect(menu).toBeVisible();
		await menu.getByRole("menuitem", { name: "复制链接" }).tap();
		await expect(page.locator("body")).toHaveAttribute("data-copied-text", href);
		await expect(page).toHaveURL(/\/ai$/);
	});
	test("only the bubble lifts and fits between the safe edges and menu", async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await isolateChat(page, { items: [message("overflow", longText.repeat(28))] });
		await page.goto("/ai");
		const bubble = page.locator("[data-message-id=overflow] .message-bubble");
		await expect(bubble).toBeVisible();
		const point = { x: 180, y: 412 };
		await expect
			.poll(() => bubble.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point))
			.toBe(true);
		const session = await page.context().newCDPSession(page);
		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
		const menu = messageMenu(page);
		const preview = page.locator(".message-menu-preview");
		await expectInsideViewport(menu, page);
		await expectInsideViewport(preview, page);
		await expect(preview).toHaveCSS("border-radius", "18px");
		const dimensions = (target: Locator) =>
			target.evaluate((element) => {
				const style = getComputedStyle(element);
				return [style.padding, style.lineHeight, style.height, style.width];
			});
		expect(await dimensions(preview)).toEqual(await dimensions(bubble));
		await expect(preview.locator(".message-content")).toHaveCSS("font-size", "15px");
		await expect(preview.locator(".message-content")).toHaveText(longText.repeat(28));
		await expect(preview.locator("[data-long-message-control]")).toHaveText("展开全文");
		const a = await menu.boundingBox(),
			b = await preview.boundingBox();
		if (!a || !b) throw Error("Missing preview or panel");
		expect(a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		await menu.getByRole("menuitem", { name: "选取文字" }).tap();
		await expect(preview).toHaveCount(0);
		await expect(page.locator("[data-excerpt-handle=start]")).toBeVisible();
		await expect(page.locator("[data-excerpt-menu]")).toBeVisible();
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
	});
	test("double tap, resize, follow up with the selected text and original id", async ({ page }) => {
		const source = message("quote-source", "Tuesday morning, then another visit.");
		const api = await isolateChat(page, { items: [source] });
		await page.goto("/ai");
		const entry = page.locator("[data-message-id=quote-source] .message-bubble");
		const composer = page.locator(".composer-text:visible");
		// The selection handles use viewport coordinates. Finish the route slide before the gesture.
		await expect
			.poll(() =>
				page
					.locator('[data-page-layer="detail"]')
					.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41),
			)
			.toBeCloseTo(0, 2);
		await composer.fill("那天几点？");
		await expect(composer).toBeFocused();
		const body = entry.locator(".message-content");
		await body.tap({ position: { x: 8, y: 12 } });
		await body.tap({ position: { x: 8, y: 12 } });
		const reader = page.getByRole("dialog", { name: "消息全文" });
		await expect(reader).toBeVisible();
		await expect(reader).toContainText("Tuesday morning, then another visit.");
		await expect(page.locator("[data-message-quote-draft]")).toHaveCount(0);
		await reader.locator(".message-fullscreen-body").tap();
		await expect(reader).toBeHidden();
		await selectMessageText(page, body);
		await dragExcerptHandle(page, body, "end", 7);
		const preview = page.locator("[data-message-quote-draft]");
		await expect(preview).toContainText("Tuesday");
		await expect(preview).not.toContainText("morning");
		expect(await page.evaluate(() => getSelection()?.toString())).toBe("");
		const menu = page.locator("[data-excerpt-menu]");
		await expect(menu.locator("button")).toHaveText(["复制", "追问"]);
		await dragExcerptHandle(page, body, "end", 15);
		await expect(preview).toContainText("Tuesday morning");
		await expect(preview).not.toContainText("then");
		await expect(menu).toBeVisible();
		await menu.getByRole("button", { name: "追问", exact: true }).tap();
		await expect(menu).toBeHidden();
		await expect(composer).toBeFocused();
		await expect(composer).toHaveValue("那天几点？");
		expect(api.sent).toHaveLength(0);
		await composer.press("Enter");
		await expect.poll(() => api.sent).toHaveLength(1);
		expect(api.sent[0]).toMatchObject({ replyToId: source.id, body: "> 「Tuesday morning」\n\n那天几点？" });
		await expect(preview).toBeHidden();
	});
	test("follow-up ignores cancelled or sliding touches and works without a compatibility click", async ({ page }) => {
		const { incoming } = await openChat(page);
		const body = incoming.locator(".message-content");
		await selectMessageText(page, body);
		await dragExcerptHandle(page, body, "start", 3);
		await dragExcerptHandle(page, body, "end", 5);
		const follow = page.locator("[data-excerpt-menu]").getByRole("button", { name: "追问" });
		const { session, point } = await beginTouch(page, follow);
		await session.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
		await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
		await session.send("Input.dispatchTouchEvent", {
			type: "touchMove",
			touchPoints: [{ x: point.x, y: point.y - 46 }],
		});
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		await expect(follow).toBeVisible();
		// Model a browser suppressing the synthesized mouse click after a drag.
		await follow.evaluate((button) => {
			button.addEventListener("touchstart", (e) => e.preventDefault(), { once: true, passive: false });
		});
		await follow.tap();
		await expect(follow).toBeHidden();
		await expect(page.locator(".composer-text:visible")).toBeFocused();
		await expect(page.locator("[data-message-quote-draft]")).toContainText("一段");
		await expect(page.locator("[data-message-quote-draft]")).not.toContainText(incomingText);
	});
	test("select text from own message menu without rating controls or losing the draft", async ({ page }) => {
		const { own } = await openChat(page);
		const { session } = await beginTouch(page, own.locator(".message-bubble"));
		const menu = messageMenu(page);
		await expect(menu).toBeVisible();
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
		await expect(menu.getByRole("menuitem", { name: "点赞" })).toHaveCount(0);
		await menu.getByRole("menuitem", { name: "选取文字" }).tap();
		await expect(page.locator("[data-excerpt-menu]")).toBeVisible();
		await expect(page.locator("[data-message-quote-draft]")).toContainText("这条仍由我发送。");
		await page.getByRole("button", { name: "取消回复" }).tap();
		await expect(page.locator("[data-excerpt-menu],[data-message-quote-draft]")).toHaveCount(0);
	});
});

import { mkdir } from "node:fs/promises";
import { devices, expect, type Page, type TestInfo, test } from "@playwright/test";
import type { ItemSummary, SubtaskSummary } from "@yonder/protocol";
import { bodies, bot, conversation, isolateChat, message } from "./chat-fixture.ts";
import { expectBotBubble, expectSolidSurface } from "./fixtures/surface.ts";

const path = "/ai";
async function capture(page: Page, testInfo: TestInfo, name: string) {
	const directory = testInfo.outputPath("round2");
	await mkdir(directory, { recursive: true });
	await assertNoShadows(page);
	await page.screenshot({ path: `${directory}/actual-product-route-${name}.png`, animations: "disabled" });
}
async function openChat(page: Page) {
	await page.goto(path);
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await expect(page.getByRole("log")).toBeVisible();
	await expect(page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ })).toBeVisible();
	await expect
		.poll(() =>
			page
				.locator('[data-page-layer="detail"]')
				.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41),
		)
		.toBeCloseTo(0, 2);
}
async function assertNoShadows(page: Page) {
	const allowed = await page.evaluate(() => {
		const probe = document.createElement("div");
		document.body.appendChild(probe);
		probe.style.boxShadow = "var(--shadow-floating-card)";
		const control = getComputedStyle(probe).boxShadow;
		probe.style.boxShadow = "var(--shadow-xs)";
		const cardShadow = getComputedStyle(probe).boxShadow;
		probe.style.boxShadow = "inset 0 0 0 1px color-mix(in srgb, var(--color-invite-highlight) 23%, transparent)";
		const inviteOutline = getComputedStyle(probe).boxShadow;
		probe.remove();
		return { control, cardShadow, inviteOutline };
	});
	const shadows = await page.locator("#root *").evaluateAll(
		(elements, allowed) =>
			elements.flatMap((element) => {
				const node = element as HTMLElement;
				if (!node.getClientRects().length || node.closest("[inert], [aria-hidden=true]")) return [];
				if (node.matches('[role="dialog"][data-page-layer="me"]')) return [];
				if (node.matches("button[data-chat-jump-latest]")) return [];
				const shadow = getComputedStyle(node).boxShadow;
				// Only the unselected invite card's exact inset outline is permitted, never a drop shadow.
				if (node.matches("button.invite-entry:not([aria-current])") && shadow === allowed.inviteOutline) return [];
				if (
					node.matches(
						".composer-box, [data-chat-agent-name].glass-control, [data-chat-agent-task].glass-control, [data-frame-header] .ghost-icon",
					) &&
					shadow === allowed.control
				)
					return [];
				// The product card around the chat (`frames.tsx`) and floating settings surface (`me-layers.tsx`)
				// share one hairline drop (`--shadow-xs`). Tailwind compiles that to ring/inset layers around it.
				if ((node.matches("main") || node.closest('[data-page-layer="me"]')) && shadow.includes(allowed.cardShadow))
					return [];
				return shadow === "none" ? [] : [{ tag: node.tagName, className: node.className, shadow }];
			}),
		allowed,
	);
	expect(shadows).toEqual([]);
}
async function assertBubbles(page: Page) {
	const incoming = page.locator(".message-bubble-incoming");
	const outgoing = page.locator(".message-bubble-outgoing");
	await expect(incoming).toBeVisible();
	await expect(outgoing).toBeVisible();
	await expect(incoming).toHaveText(bodies.answer.replaceAll("**", "").replaceAll("\n", ""));
	await expect(outgoing).toHaveText(bodies.question);
	await expect(page.getByRole("log").locator("[data-message-sender-avatar]")).toHaveCount(0);
	const geometry = await page.locator("[role=log]").evaluate((log) => {
		const incoming = log.querySelector<HTMLElement>(".message-bubble-incoming");
		const outgoing = log.querySelector<HTMLElement>(".message-bubble-outgoing");
		if (!incoming || !outgoing) throw new Error("Both message directions need a bubble");
		const left = incoming.getBoundingClientRect(),
			right = outgoing.getBoundingClientRect(),
			parent = log.getBoundingClientRect();
		const incomingStyle = getComputedStyle(incoming);
		const outgoingStyle = getComputedStyle(outgoing);
		return {
			incomingLeft: left.left,
			outgoingRight: right.right,
			logLeft: parent.left,
			logRight: parent.right,
			incomingColor: incomingStyle.backgroundColor,
			outgoingColor: outgoingStyle.backgroundColor,
			incomingTail: getComputedStyle(incoming, "::after").content,
			outgoingTail: getComputedStyle(outgoing, "::after").content,
		};
	});
	expect(geometry.incomingLeft).toBeCloseTo(geometry.logLeft, 0);
	expect(geometry.outgoingRight).toBeCloseTo(geometry.logRight, 0);
	expect(geometry.incomingColor).not.toBe(geometry.outgoingColor);
	expect(geometry.incomingColor).not.toBe("rgba(0, 0, 0, 0)");
	for (const bubble of [incoming, outgoing]) {
		await expect(bubble).toHaveCSS("border-radius", "18px");
		await expect(bubble).toHaveCSS("padding-top", "11px");
		await expect(bubble).toHaveCSS("padding-bottom", "11px");
		const text = bubble.locator(".message-content");
		await expect(text).toHaveCSS("font-size", "15px");
		await expect(text).toHaveCSS("line-height", "24px");
	}
	expect(geometry.incomingTail).toBe("none");
	expect(geometry.outgoingTail).toBe("none");
}
async function assertComposer(page: Page, maxLines: number, onMultiline?: () => Promise<void>) {
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	const initial = await input.boundingBox();
	expect(initial).not.toBeNull();
	const card = page.locator(".composer-box").filter({ has: input });
	await expectSolidSurface(card);
	await input.fill("单行输入检查");
	await expectSolidSurface(card);
	const single = await input.evaluate((element) => {
		const area = element as HTMLTextAreaElement;
		const style = getComputedStyle(area);
		const button = area.closest(".composer-layout")?.querySelector(".composer-send, .composer-add:last-child > button");
		if (!button) throw new Error("Expected the trailing composer action");
		const a = area.getBoundingClientRect(),
			b = button.getBoundingClientRect();
		return {
			paddingLeft: parseFloat(style.paddingLeft),
			paddingRight: parseFloat(style.paddingRight),
			lineHeight: parseFloat(style.lineHeight),
			paddingBlock: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
			spacing2: (() => {
				const probe = document.createElement("div");
				probe.style.gap = "var(--spacing-2)";
				document.body.appendChild(probe);
				const value = Number.parseFloat(getComputedStyle(probe).rowGap);
				probe.remove();
				return value;
			})(),
			controlMd: (() => {
				const probe = document.createElement("div");
				probe.style.minHeight = "var(--control-md)";
				document.body.appendChild(probe);
				const value = Number.parseFloat(getComputedStyle(probe).minHeight);
				probe.remove();
				return value;
			})(),
			center: a.y + a.height / 2,
			buttonCenter: b.y + b.height / 2,
		};
	});
	// Both follow the interface size, so they are compared with each other and the token, not 8px.
	expect(single.spacing2).toBeCloseTo(single.controlMd / 5, 2);
	expect(single.paddingLeft).toBe(single.spacing2);
	expect(single.paddingRight).toBe(single.spacing2);
	expect(single.center).toBeCloseTo(single.buttonCenter, 0);
	await input.press("End");
	await page.keyboard.insertText("\n第二行");
	await expect(input).toHaveValue("单行输入检查\n第二行");
	await expectSolidSurface(card);
	await page.keyboard.insertText("\n多行文本".repeat(30));
	await expectSolidSurface(card);
	// At these viewport heights, the desktop or phone line cap is reached before the panel cap.
	await expect
		.poll(async () => (await input.boundingBox())?.height)
		.toBeCloseTo(single.lineHeight * maxLines + single.paddingBlock, 0);
	await expect.poll(() => input.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	await onMultiline?.();
	// Changing the first offscreen line must not paint a strip of text in the bottom padding.
	const visibleDraft = async (hiddenLine: string) => {
		await input.fill(`${"多行文本\n".repeat(maxLines)}${hiddenLine}`);
		await input.blur();
		await input.evaluate(async (node) => {
			(node as HTMLTextAreaElement).setSelectionRange(0, 0);
			node.scrollTo({ top: 0, behavior: "instant" });
			// Let the browser finish caret scrolling and the mirror paint the same first line.
			await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
		});
		await expect(input).not.toBeFocused();
		await expect(input).toHaveJSProperty("scrollTop", 0);
		await expect(card.locator(".composer-highlight")).toHaveJSProperty("scrollTop", 0);
		return input.screenshot({ animations: "disabled", caret: "hide" });
	};
	const plain = await visibleDraft("　　　。");
	expect((await visibleDraft("冒出残字")).equals(plain), "Only full lines should be visible").toBe(true);
	await input.fill("");
	await expect.poll(async () => (await input.boundingBox())?.height).toBe(initial?.height);
	await expectSolidSurface(card);
}

for (const dark of [false, true]) {
	test(`actual product route shows both message bubbles and usable Composer on desktop ${dark ? "dark" : "light"}`, async ({
		page,
	}, testInfo) => {
		await page.setViewportSize({ width: 1280, height: 850 });
		await isolateChat(page, { dark });
		await openChat(page);
		await assertBubbles(page);
		const toolbar = page.locator("[data-floating-frame-trailing]").getByRole("button");
		await expect(toolbar).toHaveCount(1);
		await expect(page.locator("[data-bot-switcher]")).toHaveCount(0);
		await expectBotBubble(page.locator("[data-chat-agent-avatar]"));
		await expectSolidSurface(toolbar);
		await expect(toolbar).toHaveCSS("border-radius", "9999px");
		await expect(toolbar).toHaveAccessibleName("查找聊天记录");
		await toolbar.click({ trial: true });
		await assertComposer(page, 11, () => capture(page, testInfo, `desktop-${dark ? "dark" : "light"}-multiline`));
		const inset = await page.locator('[data-page-layer="detail"]').evaluate((element) => {
			const main = element.querySelector("main");
			if (!main) throw new Error("Expected the product main panel");
			const outer = element.getBoundingClientRect(),
				inner = main.getBoundingClientRect();
			return [inner.top - outer.top, outer.bottom - inner.bottom, inner.left - outer.left, outer.right - inner.right];
		});
		// The frame's inset is `--spacing-2` on every side, so it follows the interface size.
		const spacing2 = await page.evaluate(() => {
			const probe = document.createElement("div");
			probe.style.gap = "var(--spacing-2)";
			document.body.appendChild(probe);
			const value = Number.parseFloat(getComputedStyle(probe).rowGap);
			probe.remove();
			return value;
		});
		expect(inset.map((value) => Math.round(value * 100) / 100)).toEqual([spacing2, spacing2, spacing2, spacing2]);
		await capture(page, testInfo, `desktop-${dark ? "dark" : "light"}`);
	});
}

test("the desktop rail centers the account settings on the same axis as its tabs", async ({ page }, testInfo) => {
	await isolateChat(page);
	await page.goto(path);
	const nav = page.getByRole("navigation", { name: "主导航" });
	const settings = nav.getByRole("button", { name: "设置", exact: true });
	for (const width of [360, 820, 1280]) {
		await page.setViewportSize({ width, height: 850 });
		await expect(settings).toBeVisible();
		const account = await settings.boundingBox();
		if (!account) throw new Error("Expected the desktop settings button");
		for (const label of ["聊天", "记录", "跟进", "联系人"]) {
			const tab = await nav.getByRole("button", { name: label, exact: true }).boundingBox();
			if (!tab) throw new Error(`Expected the desktop tab ${label}`);
			expect(account.x + account.width / 2).toBeCloseTo(tab.x + tab.width / 2, 1);
		}
	}
	await expect(page.getByRole("log")).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("desktop-rail-aligned.png"), animations: "disabled" });
	await settings.click();
	await expect(page).toHaveURL(/\/me\/profile$/);
	await expect(page.getByRole("button", { name: "关闭", exact: true })).toBeVisible();
});

test("desktop settings selection, hover, keyboard focus and action icons keep their geometry without shadows", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1280, height: 850 });
	await isolateChat(page);
	await openChat(page);
	const nav = page.getByRole("navigation", { name: "主导航" });
	const settings = nav.getByRole("button", { name: "设置", exact: true });
	await expect(settings).toHaveAttribute("aria-expanded", "false");
	const original = await settings.boundingBox();
	await settings.hover();
	await expect.poll(() => settings.boundingBox()).toEqual(original);
	const centering = await settings.evaluate((button) => {
		const face = button.querySelector("svg");
		if (!face) throw new Error("Expected the actual settings");
		const b = button.getBoundingClientRect(),
			f = face.getBoundingClientRect();
		return { x: f.x + f.width / 2 - b.x - b.width / 2, y: f.y + f.height / 2 - b.y - b.height / 2 };
	});
	expect(centering).toEqual({ x: 0, y: 0 });
	// 「我 › 我的 AI 助理」 is where the create control lives now that the chat action menu is paused.
	await page.getByRole("button", { name: "设置", exact: true }).click();
	await page
		.getByRole("dialog", { name: "我", exact: true })
		.getByRole("button", { name: "我的 AI 助理", exact: true })
		.click();
	const icon = await page.getByRole("button", { name: "创建助理", exact: true }).evaluate((button) => {
		const svg = button.querySelector("svg");
		if (!svg) throw new Error("Expected the existing chat action icon");
		const b = button.getBoundingClientRect(),
			s = svg.getBoundingClientRect();
		return {
			width: s.width,
			height: s.height,
			x: s.x + s.width / 2 - b.x - b.width / 2,
			y: s.y + s.height / 2 - b.y - b.height / 2,
		};
	});
	expect(icon.x).toBeCloseTo(0, 1);
	expect(icon.y).toBeCloseTo(0, 1);
	expect(icon.width).toBeGreaterThanOrEqual(16);
	expect(icon.width).toBeLessThanOrEqual(24);
	expect(icon.width).toBeCloseTo(icon.height, 1);
	await page.keyboard.press("Escape");
	await settings.focus();
	await page.keyboard.press("Space");
	// The account window remembers its last section (here 「我的 AI 助理」) as its entry.
	await expect(page).toHaveURL(/\/me\/bots$/);
	await expect(settings).toHaveCount(0);
	await expect(page.getByRole("dialog", { name: "我", exact: true })).not.toHaveCSS("box-shadow", "none");
	await capture(page, testInfo, "desktop-me-from-keyboard");
	await page.getByRole("button", { name: "关闭", exact: true }).click();
	await expect(settings).toBeFocused();
	await expect.poll(() => settings.boundingBox()).toEqual(original);
	await page.mouse.click(1100, 600);
	await expect(settings).not.toBeFocused();
	await settings.hover();
	await capture(page, testInfo, "desktop-me-hover");
	// The account window remembers its last section per account; reset it so a later test opens profile.
	await page.evaluate(() => {
		for (const key of Object.keys(localStorage)) if (key.startsWith("me-section.")) localStorage.removeItem(key);
	});
});

test("actual conversation shows each realtime reply chunk immediately and receives proactive messages", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const question = message("message-01", bodies.question, true);
	const reply = message("message-02", null, false, true);
	const cancelled = message("message-03", "");
	cancelled.run = {
		id: "cancelled-run",
		conversationId: conversation.id,
		messageId: cancelled.id,
		userMessageId: question.id,
		status: "cancelled",
	};
	const api = await isolateChat(page, { items: [question, reply, cancelled] });
	await openChat(page);
	const bubble = page.locator('[data-message-id="message-02"] .message-bubble-incoming');
	await expect(page.locator('[data-message-id="message-02"]')).toHaveCount(0);
	await expect(page.locator('[data-message-id="message-03"]')).toHaveCount(0);
	await capture(page, testInfo, "desktop-waiting-for-reply");
	api.update({ ...reply, body: bodies.answer.split("\n\n")[0] ?? "", version: 2 });
	await expect(bubble).toContainText("双方都保留独立气泡");
	const content = bubble.locator(".message-content");
	expect(await content.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
	api.update({ ...reply, body: bodies.answer, version: 3 });
	await expect(bubble).toContainText("接下来确认手机输入区与顶部面板。");
	expect(await content.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
	await capture(page, testInfo, "desktop-reply-still-streaming");
	api.update({ ...reply, body: bodies.answer, version: 4, streaming: false });
	await assertBubbles(page);
	const proactive = message("message-04", "定时任务已完成，整理结果可以查看了。");
	api.create(proactive);
	await expect(page.locator('[data-message-id="message-04"] .message-bubble-incoming')).toHaveText(
		proactive.body ?? "",
	);
	await capture(page, testInfo, "desktop-reply-and-proactive-message");
});

// Group chats were paused with People and Contacts (a91a09a5c); their route falls back to /ai.
test.skip("actual group conversation preserves the sender beside their message run", async ({ page }) => {
	await isolateChat(page, { group: true });
	await openChat(page);
	const incoming = page.locator(`[data-message-run="${bot.id}"]`);
	await expect(incoming.getByText("界面验收 BOT", { exact: true })).toBeVisible();
	await expect(incoming.locator(".message-bubble-incoming")).toContainText("双方都保留独立气泡");
});

test("Bot header keeps the active task count while replying", async ({ page, browser, baseURL }, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const reply = message("message-02", null, false, true);
	const history = [message("message-01", bodies.question, true), reply];
	const api = await isolateChat(page, { items: history });
	let tasks: ItemSummary[] = [];
	const routeTasks = (target: Page) =>
		target.route(
			(url) => url.pathname === "/v1/items" && url.searchParams.get("activeSubtasks") === "1",
			async (route) => {
				const query = new URL(route.request().url()).searchParams;
				expect(query.get("botId")).toBe(bot.id);
				await route.fulfill({
					json:
						query.get("cursor") === "next"
							? { items: tasks.slice(1), nextCursor: null }
							: { items: tasks.slice(0, 1), nextCursor: tasks.length > 1 ? "next" : null },
				});
			},
		);
	await routeTasks(page);
	const initialTasks = page.waitForResponse((response) => new URL(response.url()).searchParams.has("activeSubtasks"));
	await openChat(page);
	await initialTasks;
	const header = page.locator("[data-chat-agent-title]");
	const name = header.getByText(bot.displayName, { exact: true });
	const status = header.getByRole("status");
	const face = header.locator("[data-bot-action]");
	await expect(name).toBeVisible();
	await expect(face).toHaveAttribute("data-bot-action", "idle");
	await expect(header.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", bot.displayName);
	await expect(status).toHaveCount(0);

	const first: ItemSummary = {
		id: "first",
		title: "整理会议记录",
		botMemberId: bot.id,
		conversationId: conversation.id,
		source: "subtask",
		state: "running",
		startedAt: "2026-11-15T00:00:00Z",
		endedAt: null,
		result: null,
		failureReason: null,
	};
	tasks = [
		first,
		{ ...first, id: "second", title: "核对待办" },
		{ ...first, id: "other", botMemberId: "other-bot", title: "别的 BOT 子任务" },
		{ ...first, id: "schedule", source: "schedule_run", title: "定时任务" },
		{ ...first, id: "finished", state: "completed", title: "已完成子任务" },
	];
	const subtask: SubtaskSummary = {
		id: first.id,
		title: first.title,
		conversationId: first.conversationId,
		parentRunId: "parent",
		status: "background",
		createdAt: first.startedAt,
	};
	api.updateSubtask(subtask);
	// The count stays visible while the avatar animates a reply.
	await expect(status).toHaveAccessibleName("2 件事进行中");
	await expect(status).toHaveText("2 件事进行中");
	await expect(face).toHaveAttribute("data-bot-action", "parallel");
	await expect(name).toHaveCount(0);
	await expect(header.locator('[aria-hidden="true"].rounded-full')).toHaveCount(0);
	await capture(page, testInfo, "bot-processing");

	api.update({ ...reply, body: "整理结果已经准备好了。", version: 2 });
	await expect(status).toHaveText("2 件事进行中");
	await expect(face).toHaveAttribute("data-bot-action", "typing");
	await expect(name).toHaveCount(0);
	await capture(page, testInfo, "bot-typing");
	api.update({ ...reply, body: "整理结果已经准备好了。", version: 3, streaming: false });
	await expect(status).toHaveAccessibleName("2 件事进行中");
	await expect(status).toHaveText("2 件事进行中");

	const { defaultBrowserType: _browser, ...phoneOptions } = devices["iPhone 13"];
	const phone = await browser.newContext({ ...phoneOptions, baseURL });
	try {
		const mobile = await phone.newPage();
		await isolateChat(mobile, { items: history });
		await routeTasks(mobile);
		await mobile.goto("/messages/main");
		const mobileStatus = mobile.locator("[data-floating-frame-header] [data-chat-agent-title]").getByRole("status");
		await expect(mobileStatus).toHaveAccessibleName("2 件事进行中");
		await expect(mobileStatus).toHaveText("2 件事进行中");
		expect(await mobileStatus.evaluate((label) => label.scrollHeight <= label.clientHeight)).toBe(true);
		await capture(mobile, testInfo, "bot-processing-mobile");
	} finally {
		await phone.close();
	}

	tasks = [];
	api.updateSubtask({ ...subtask, status: "completed" });
	await expect(status).toHaveCount(0);
	await expect(name).toBeVisible();
	await expect(face).toHaveAttribute("data-bot-action", "idle");
});

test("desktop blocks the IME Enter and sends the committed message on the next Enter", async ({ page }) => {
	const api = await isolateChat(page);
	await openChat(page);
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	await input.fill("中文已确认");
	await input.dispatchEvent("compositionstart");
	await input.dispatchEvent("compositionend");
	await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true });
	await input.dispatchEvent("keyup", { key: "Enter", bubbles: true });
	expect(api.sent).toHaveLength(0);
	await page.keyboard.press("Enter");
	await expect.poll(() => api.sent.length).toBe(1);
	expect(api.sent[0]).toMatchObject({ body: "中文已确认", type: "text" });
	await expect(input).toHaveValue("");
	await expect(page.locator(".message-bubble-outgoing").last()).toHaveText("中文已确认");
});

test("desktop Enter inserts the highlighted mention, Shift+Enter adds a newline, and Enter sends", async ({
	page,
}, testInfo) => {
	const api = await isolateChat(page);
	await openChat(page);
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	const heading = page.locator(".composer-completion-heading");
	const marks = page.locator(".composer-highlight .composer-completion-mark");
	await input.fill("@界面");
	await expect(heading).toHaveText("联系人和助理");
	await expect(marks).toHaveText("@界面");
	const selected = page.getByRole("option", { name: /界面验收 BOT/ });
	await expect(selected).toHaveAttribute("aria-selected", "true");
	await expect(selected).not.toContainText("chatbot");
	await page.screenshot({ path: testInfo.outputPath("composer-keyboard.png"), animations: "disabled" });
	await input.press("Enter");
	await expect(input).toHaveValue("@界面验收 BOT ");
	await expect(input).toBeFocused();
	await expect(page.getByRole("listbox")).toHaveCount(0);
	await input.press("Shift+Enter");
	await expect(input).toHaveValue("@界面验收 BOT \n");
	await input.pressSequentially("/co");
	await expect(heading).toHaveText("命令");
	await expect(marks).toHaveText(["@界面验收 BOT", "/co"]);
	await page.screenshot({ path: testInfo.outputPath("composer-keyboard-slash.png"), animations: "disabled" });
	for (let index = 0; index < 3; index++) await input.press("Backspace");
	await input.pressSequentially("hello");
	expect(api.sent).toHaveLength(0);
	await input.press("Enter");
	await expect.poll(() => api.sent.length).toBe(1);
	expect(api.sent[0]?.body).toBe("@界面验收 BOT \nhello");
});

test("actual message viewport stops following while reading and jumps back to the latest reply", async ({ page }) => {
	await page.setViewportSize({ width: 1000, height: 600 });
	// A single long reply folds. Use a scrollable conversation and let the latest reply grow on each update.
	const history = Array.from({ length: 15 }, (_, index) =>
		message(
			`message-${String(index + 1).padStart(2, "0")}`,
			index % 2 ? bodies.answer : bodies.question,
			index % 2 === 0,
		),
	);
	const body = "阅读上方内容时新消息不应该把页面拉走。\n\n";
	const reply = message("message-16", body);
	const api = await isolateChat(page, { items: [...history, reply] });
	await openChat(page);
	const latest = page.locator('[data-message-id="message-16"] .message-bubble-incoming');
	await expect(latest).toContainText(body.trim());
	const scroll = page.getByRole("log").locator("xpath=../..");
	await expect
		.poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight))
		.toBeGreaterThan(300);
	await expect
		.poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
		.toBeLessThanOrEqual(1);
	await scroll.evaluate((element) => {
		element.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
		element.scrollTop = 0;
	});
	await expect(page.getByRole("button", { name: "跳至最新" })).toBeVisible();
	await assertNoShadows(page);
	api.update({ ...reply, body: `${body}新的末尾回复`, version: 2 });
	await expect(latest).toContainText("新的末尾回复");
	expect(await scroll.evaluate((element) => element.scrollTop)).toBe(0);
	await page.getByRole("button", { name: "跳至最新" }).click();
	await expect
		.poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
		.toBeLessThanOrEqual(1);
	api.update({ ...reply, body: `${body}新的末尾回复\n\n继续收到的最后一段`, version: 3 });
	await expect(latest).toContainText("继续收到的最后一段");
	await expect
		.poll(() => scroll.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
		.toBeLessThanOrEqual(1);
});

test.describe("actual phone conversation route", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});
	test("Shift+Enter adds a newline and Enter posts once alongside the Send button", async ({ page }) => {
		const api = await isolateChat(page);
		await openChat(page);
		const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
		await input.fill("手机第一行");
		await expect(input).toHaveAttribute("enterkeyhint", "send");
		await input.press("Shift+Enter");
		await expect(input).toHaveValue("手机第一行\n");
		expect(api.sent).toHaveLength(0);
		await expect(page.locator(".composer-send")).toBeVisible();
		await input.press("Enter");
		await expect.poll(() => api.sent.length).toBe(1);
		expect(api.sent[0]?.body).toBe("手机第一行");
		await expect(input).toBeFocused();
	});
	for (const dark of [false, true]) {
		test(`both bubbles and one seamless input dock ${dark ? "dark" : "light"}`, async ({ page }, testInfo) => {
			await isolateChat(page, { dark });
			await openChat(page);
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
			await expect(page.locator("[data-mobile-dock]")).toHaveCount(1);
			await assertBubbles(page);
			await assertComposer(page, 5, () => capture(page, testInfo, `phone-${dark ? "dark" : "light"}-multiline`));
			expect(
				await page.locator("[data-mobile-dock]").evaluate((element) => getComputedStyle(element).borderTopWidth),
			).toBe("0px");
			await capture(page, testInfo, `phone-${dark ? "dark" : "light"}`);
		});
	}
	test("Bot Markdown keeps short tables in view and wide tables scrollable", async ({ page }) => {
		const body = [
			"# 春夏配色",
			"正文中的**中文重点**。",
			"## 适用时间",
			"| 周一早 | 周二早 | 周三上午 | 周四早 |\n|---|---|---|---|\n| 例会 | 回访 | 讨论 | 汇报 |",
			"### 对比方案",
			[
				"| 序 | 方案 | 主 60% / 辅 30% / 强调 10% | 占比 | 建议采用的用途 |",
				"|---|---|---|---|---|",
				"| 01 | 云端微光方案 | 雾蓝色 #6699CC / 海水蓝 #FFFFFF / 暮光蓝 #223366 | 23.45% | 适用高亮展示的产品详情 |",
			].join("\n"),
		].join("\n\n");
		await isolateChat(page, { items: [message("message-01", body)] });
		await openChat(page);
		const bubble = page.locator(".message-bubble-incoming");
		const headings = bubble.getByRole("heading");
		await expect(headings).toHaveCount(3);
		expect(await headings.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).fontSize))).toEqual([
			"22.5px",
			"19.5px",
			"17.6px",
		]);
		await expect(bubble.locator("strong")).toHaveCSS("font-size", "15px");
		await expect(bubble.locator("strong")).toHaveCSS("-webkit-text-stroke-width", "0.375px");
		const short = bubble.getByRole("table").first();
		const wide = bubble.getByRole("table").last();
		for (const width of [390, 360]) {
			await page.setViewportSize({ width, height: 844 });
			await expect(short).not.toHaveAttribute("tabindex");
			await expect(short.getByRole("columnheader").last()).toBeInViewport({ ratio: 0.99 });
			expect(await short.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
		}
		const lines = await wide.getByRole("cell").evaluateAll((cells) =>
			cells.map((cell) => {
				const range = document.createRange();
				range.selectNodeContents(cell.firstElementChild ?? cell);
				return range.getClientRects().length;
			}),
		);
		expect(lines).toEqual([1, 1, expect.any(Number), 1, 1]);
		expect(lines[2]).toBeGreaterThan(1);
		expect(lines[2]).toBeLessThanOrEqual(3);
		await expect(wide).toHaveAttribute("tabindex", "0");
		await expect(wide).toHaveAttribute("data-more");
		await expect(wide).not.toHaveAttribute("data-previous");
		await wide.press("ArrowRight");
		await expect(wide).toHaveAttribute("data-previous");
		await wide.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
		await expect(wide).not.toHaveAttribute("data-more");
		await expect(wide.getByRole("cell").last()).toBeInViewport({ ratio: 0.99 });
		await page.setViewportSize({ width: 1180, height: 844 });
		await expect(wide).not.toHaveAttribute("tabindex");
		await expect(wide).not.toHaveAttribute("data-previous");
		expect(await wide.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
	});
	test("two- and three-column descriptions and long URLs wrap inside the Bot bubble", async ({ page }) => {
		const body = [
			"| 问题 | 说明 |",
			"|---|---|",
			"| 用户为何认同这个产品 | Why，如何让人愿意信任并且推荐 |",
			`| 来源 | https://example.org/${"abc".repeat(40)} |`,
			"",
			"| 指标名 | 客户周活跃 DAU | 点击查看率 CTR |",
			"|---|---|---|",
			"| 重点关注数 | 普通客户占比 34% | 推荐转发占比 19% |",
		].join("\n");
		await isolateChat(page, { items: [message("message-01", body)] });
		await openChat(page);
		const tables = page.getByRole("table");
		await expect(tables).toHaveCount(2);
		for (const table of await tables.all()) {
			await expect(table).not.toHaveAttribute("tabindex");
			await expect(table).not.toHaveAttribute("data-more");
			expect(await table.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await expect(table.getByRole("cell").last()).toBeInViewport({ ratio: 0.99 });
		}
	});
	test("long Markdown keeps the 390px chat pane in bounds and scrolls code inside its block", async ({ page }) => {
		await isolateChat(page, {
			items: [message("message-01", bodies.question, true), message("message-02", bodies.long)],
		});
		await openChat(page);
		const geometry = await page.evaluate(() => {
			const rect = (selector: string) => {
				const element = document.querySelector<HTMLElement>(selector);
				if (!element) throw new Error(`Expected ${selector}`);
				const { left, right, width } = element.getBoundingClientRect();
				return { left, right, width };
			};
			const code = document.querySelector<HTMLElement>(".message-code-scroll");
			if (!code) throw new Error("Expected an independently scrollable code block");
			return {
				viewportWidth: innerWidth,
				documentWidth: document.documentElement.scrollWidth,
				main: rect("main"),
				dropZone: rect("main fieldset"),
				log: rect('[role="log"]'),
				bubble: rect(".message-bubble-incoming"),
				code: { clientWidth: code.clientWidth, scrollWidth: code.scrollWidth },
			};
		});
		expect(geometry.viewportWidth).toBe(390);
		expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
		for (const surface of [geometry.main, geometry.dropZone, geometry.log, geometry.bubble]) {
			expect(surface.left).toBeGreaterThanOrEqual(0);
			expect(surface.right).toBeLessThanOrEqual(geometry.viewportWidth);
		}
		expect(geometry.code.scrollWidth).toBeGreaterThan(geometry.code.clientWidth);
	});
	test("long links, code and file names stay inside bubbles at 360px", async ({ page }, testInfo) => {
		await page.setViewportSize({ width: 360, height: 780 });
		await isolateChat(page, {
			items: [message("message-01", bodies.question, true), message("message-02", bodies.long)],
		});
		await openChat(page);
		const bubble = page.locator(".message-bubble-incoming");
		await expect(bubble.locator("pre code")).toContainText("const filename");
		const sizes = await bubble.evaluate((element) => {
			const pre = element.querySelector("pre");
			if (!pre) throw new Error("Expected the message code block");
			return {
				window: innerWidth,
				document: document.documentElement.scrollWidth,
				bubble: element.clientWidth,
				content: element.scrollWidth,
				pre: pre.clientWidth,
				code: pre.scrollWidth,
			};
		});
		expect(sizes.document).toBeLessThanOrEqual(sizes.window);
		expect(sizes.content).toBeLessThanOrEqual(sizes.bubble + 1);
		expect(sizes.code).toBeGreaterThan(sizes.pre);
		await expect(bubble.locator(".message-file-link")).toHaveAttribute("href", "/files/spec.pdf");
		await expect(bubble.locator(".message-file-link > span").last()).toHaveText(".pdf");
		await capture(page, testInfo, "phone-360-long-content");
	});
});

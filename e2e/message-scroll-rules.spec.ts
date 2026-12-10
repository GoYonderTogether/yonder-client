import { expect, type Page, test } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

/**
 * The reading rules a chat list follows, checked against the built product route in a real browser:
 * the reader's own message always reaches the end, someone else's only when the reader is already
 * close to it, and leaving the end never moves their place.
 */
const path = `/messages/${conversation.id}`;
const paragraph = "一段足够长的消息，用来把这一屏撑满。\n\n";
const history: Message[] = Array.from({ length: 60 }, (_, index) => {
	const number = String(index).padStart(2, "0");
	return message(`message-${number}`, `${paragraph}第 ${number} 条。`, index % 2 === 0);
});

/** The account has to be loaded before the composer will send; a real reader always has it. */
async function openChat(page: Page, { english = false } = {}) {
	const account = page.waitForResponse((response) => new URL(response.url()).pathname === "/v1/me" && response.ok());
	await page.goto(path);
	await account;
	await expect(page.getByRole("log")).toBeVisible();
	await expect(
		page.getByRole("textbox", { name: english ? /^Message 界面验收/ : /^(?:对|和) 界面验收/ }),
	).toBeVisible();
}
function scroller(page: Page) {
	return page.getByRole("log").locator("xpath=../..");
}
function gap(page: Page) {
	return scroller(page).evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
}
function scrollTop(page: Page) {
	return scroller(page).evaluate((element) => element.scrollTop);
}
async function expectAtEnd(page: Page) {
	await expect.poll(() => gap(page)).toBeLessThanOrEqual(2);
}
/** Leaves the end the way a reader does: a wheel gesture, then the position it produces. */
async function leaveTheEnd(page: Page, distance = 300) {
	await scroller(page).evaluate((element, amount) => {
		element.dispatchEvent(new WheelEvent("wheel", { deltaY: -amount, bubbles: true }));
		element.scrollTop = element.scrollTop - amount;
	}, distance);
	// A real wheel produces its scroll event at once; dispatch it so the hook sees the same order.
	await scroller(page).dispatchEvent("scroll");
	await expect.poll(() => gap(page)).toBeGreaterThan(48);
}
const jump = (page: Page) => page.locator("[data-chat-jump-latest]");

/**
 * The shared fixture derives a saved message's `createdAt` from its id, which puts a send back in the
 * middle of this 60-message history. A real server stamps it now, so this spec does the same.
 */
async function stampSends(page: Page) {
	const sent: { body: string }[] = [];
	await page.route(new RegExp(`/v1/conversations/${conversation.id}/messages(\\?.*)?$`), async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const payload = route.request().postDataJSON() as { body?: string; clientNonce?: string; type?: string };
		const saved = {
			...message("message-sent-now", payload.body ?? "", true),
			type: payload.type ?? "text",
			createdAt: new Date().toISOString(),
			clientNonce: payload.clientNonce ?? "",
		};
		sent.push({ body: payload.body ?? "" });
		await route.fulfill({ json: { message: saved, clientNonce: payload.clientNonce } });
	});
	return sent;
}

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1000, height: 640 }));

test("sending from the top of the history lands on the new bubble in the same commit", async ({ page }) => {
	const api = await isolateChat(page, { items: history });
	const sent = await stampSends(page);
	await openChat(page);
	await expectAtEnd(page);
	await scroller(page).evaluate((element) => {
		element.dispatchEvent(new WheelEvent("wheel", { deltaY: -6000, bubbles: true }));
		element.scrollTop = 0;
	});
	await expect.poll(() => scrollTop(page)).toBe(0);
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	await input.fill("翻上去以后我自己发的这一条\n第二行\n第三行\n第四行\n第五行");
	// Read the gap as soon as the outgoing bubble exists, before any later scroll event or frame.
	await page.evaluate(() => {
		const log = document.querySelector('[role="log"]');
		const frame = log?.parentElement?.parentElement;
		const record = () => {
			if (!log?.querySelector(".message-bubble-outgoing")) return;
			if (!frame) return;
			(window as unknown as { scrollGap?: number }).scrollGap =
				frame.scrollHeight - frame.clientHeight - frame.scrollTop;
			observer.disconnect();
		};
		const observer = new MutationObserver(record);
		if (log) observer.observe(log, { childList: true, subtree: true });
	});
	// The send button, not Enter: fb-composer owns how each engine and phone treats Enter.
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect.poll(() => sent.length).toBe(1);
	await expect(page.locator(".message-bubble-outgoing", { hasText: "翻上去以后我自己发的这一条" })).toBeInViewport();
	const sameCommit = await page.evaluate(() => (window as unknown as { scrollGap?: number }).scrollGap);
	expect(sameCommit).toBeDefined();
	expect(sameCommit ?? 99).toBeLessThanOrEqual(2);
	await expect
		.poll(() => scroller(page).evaluate((node) => node.style.getPropertyValue("--message-scroll-retained-space")))
		.toBe("");
	// Following continued, so the next arrival is still pinned to the end.
	api.create(message("message-90", "我发完以后对方来的"));
	await expect(page.getByRole("log").getByText("我发完以后对方来的")).toBeAttached();
	await expectAtEnd(page);
});

test("someone else's message follows at the end and never moves a reader above it", async ({ page }) => {
	const api = await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	api.create(message("message-70", "贴底时收到的第一条"));
	await expect(page.getByRole("log").getByText("贴底时收到的第一条")).toBeAttached();
	await expectAtEnd(page);

	await leaveTheEnd(page);
	const held = await scrollTop(page);
	api.create(message("message-71", "离开底部后收到的第一条"));
	await expect(page.getByRole("log").getByText("离开底部后收到的第一条")).toBeAttached();
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
	await expect(jump(page)).toBeVisible();
	await expect(jump(page)).toHaveText("1");
	await expect(jump(page)).toHaveAccessibleName("1 条新消息");
	api.create(message("message-72", "离开底部后收到的第二条"));
	await expect(page.getByRole("log").getByText("离开底部后收到的第二条")).toBeAttached();
	await expect(jump(page)).toHaveText("2");
	await expect(jump(page)).toHaveAccessibleName("2 条新消息");
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
	await jump(page).click();
	await expectAtEnd(page);
	await expect(jump(page)).toHaveCount(0);
});

test("the AI tab and Bot switcher stay clear while the visible Bot reply is still unread on the server", async ({
	page,
}) => {
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 1440, height: 860 });
	await page.addInitScript(() => {
		Object.defineProperty(document, "hasFocus", { value: () => !document.body.hasAttribute("data-test-background") });
	});
	const api = await isolateChat(page, { items: history });
	let unreadCount = 0;
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount }] } }),
	);
	// Keep returning the unread snapshot after the read request to exercise the ack delay.
	await page.route("**/v1/conversations/*/read", (route) => route.fulfill({ json: { ok: true } }));
	await openChat(page);
	await expectAtEnd(page);
	await expect.poll(api.connected).toBe(true);
	const tab = page.getByRole("button", { name: "AI", exact: true });
	const switcher = page.locator("[data-bot-switcher]");
	const switcherBadge = switcher.locator("[data-bot-switcher-badge]").getByRole("img");
	const read = page.waitForRequest((request) => request.url().endsWith(`/conversations/${conversation.id}/read`));
	unreadCount = 1;
	api.create({ ...message("message-70", "当前 Bot 的新回复"), createdAt: new Date().toISOString() });
	api.reloadConversation();
	await read;
	await expect(page.getByRole("log").getByText("当前 Bot 的新回复")).toBeVisible();
	await expect(tab).not.toHaveAttribute("aria-describedby");
	await expect(switcherBadge).toHaveCount(0);
	await switcher.click();
	await expect(page.getByRole("menu").getByRole("img", { name: /未读消息/ })).toHaveCount(0);
	await page.keyboard.press("Escape");

	// The snapshot is still unread. Leaving the foreground restores its badges until sync catches up.
	await page.evaluate(() => {
		document.body.setAttribute("data-test-background", "");
		window.dispatchEvent(new Event("blur"));
	});
	await expect(tab).toHaveAttribute("aria-describedby", /.+/);
	await expect(switcherBadge).toHaveCount(1);
});

test("foreground chat clears only its unread badge and preserves history scrolling and actions", async ({
	page,
}, info) => {
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 1440, height: 860 });
	await page.addInitScript(() => {
		Object.defineProperty(document, "hasFocus", { value: () => !document.body.hasAttribute("data-test-background") });
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value: string) => document.body.setAttribute("data-copied-text", value) },
		});
	});
	const olderText = "这一条旧消息可以选择文字和复制代码。";
	const codeText = "const older = true;";
	const items = [...history];
	items[53] = message("message-53", `${olderText}\n\n\`\`\`js\n${codeText}\n\`\`\``);
	const api = await isolateChat(page, { items });
	let unreadCount = 0;
	const other = {
		...conversation,
		id: "other-unread",
		kind: "group",
		isPrimary: false,
		pinned: false,
		muted: true,
		title: "另一个未读会话",
		unreadCount: 2,
	};
	const reads: { conversationId: string; messageId: string }[] = [];
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount, muted: true }, other] } }),
	);
	await page.route("**/v1/conversations/*/read", (route) => {
		const conversationId = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		reads.push({ conversationId, messageId: route.request().postDataJSON().messageId });
		if (conversationId === conversation.id) unreadCount = 0;
		return route.fulfill({ json: { ok: true } });
	});
	const nav = page.getByRole("list", { name: "消息", exact: true });
	const badge = nav.getByRole("button", { name: /界面验收 BOT/ }).getByRole("img", { name: /未读消息/ });
	const otherBadge = nav.getByRole("button", { name: /另一个未读会话/ }).getByRole("img", { name: /未读消息/ });
	const incoming = (id: string, text: string) => {
		unreadCount = 1;
		api.create({ ...message(id, text), createdAt: new Date().toISOString() });
		api.reloadConversation();
	};
	await openChat(page);
	await expectAtEnd(page);
	await expect.poll(api.connected).toBe(true);
	await leaveTheEnd(page, 800);
	const older = page.getByText(olderText, { exact: true });
	await older.scrollIntoViewIfNeeded();
	const foreground = (active: boolean) =>
		page.evaluate((active) => {
			document.body.toggleAttribute("data-test-background", !active);
			window.dispatchEvent(new Event(active ? "focus" : "blur"));
		}, active);
	await foreground(false);
	incoming("message-70", "在翻旧消息时收到的消息");
	await expect(badge).toBeVisible();
	await expect(otherBadge).toBeVisible();
	await expect.poll(() => gap(page)).toBeGreaterThan(48);
	await page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ }).click();
	await older.dispatchEvent("click", { button: 0, detail: 1 });
	await older.click({ button: "right" });
	await page.getByRole("menu", { name: "消息菜单" }).getByRole("menuitem", { name: "复制" }).click();
	await expect(page.locator("body")).toHaveAttribute("data-copied-text", new RegExp(olderText));
	const text = await older.boundingBox();
	if (!text) throw new Error("Expected an older message paragraph");
	await page.mouse.move(text.x + 2, text.y + text.height / 2);
	await page.mouse.down();
	await page.mouse.move(text.x + 140, text.y + text.height / 2, { steps: 5 });
	await page.mouse.up();
	expect(await page.evaluate(() => document.getSelection()?.toString())).toContain("这一条旧消息");
	await page.evaluate(() => document.getSelection()?.removeAllRanges());
	const viewport = await scroller(page).boundingBox();
	if (!viewport) throw new Error("Expected the active chat viewport");
	const x = viewport.x + 12;
	const y = viewport.y + viewport.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 40, y, { steps: 3 });
	await page.mouse.up();
	expect(reads).toEqual([]);
	await expect(badge).toBeVisible();
	await page.screenshot({ path: info.outputPath("chat-unread-before.png"), animations: "disabled" });

	const held = await scrollTop(page);
	await foreground(true);
	await expect(badge).toHaveCount(0);
	const oldCodeBlock = page.locator('[data-message-id="message-53"] .message-code-block');
	await oldCodeBlock.getByRole("button", { name: "复制", exact: true }).click();
	await expect(oldCodeBlock.getByRole("button", { name: "已复制", exact: true })).toBeVisible();
	await expect(page.locator("body")).toHaveAttribute("data-copied-text", codeText);
	await expect(otherBadge).toBeVisible();
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
	expect(reads).toEqual([{ conversationId: conversation.id, messageId: "message-70" }]);
	await page.screenshot({ path: info.outputPath("chat-unread-after.png"), animations: "disabled" });

	incoming("message-71", "恢复前台后才到的下一条消息");
	await expect
		.poll(() => reads)
		.toEqual(["message-70", "message-71"].map((messageId) => ({ conversationId: conversation.id, messageId })));
	await expect(badge).toHaveCount(0);
	await expect(otherBadge).toBeVisible();
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
});

test("a streaming reply is followed at the end, stops when the reader scrolls up, and resumes at the end", async ({
	page,
}) => {
	const api = await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	const streamed = (body: string, version: number): Message => ({
		...message("message-80", body),
		streaming: true,
		version,
	});
	api.create(streamed(`${paragraph}${paragraph}流式回答第一段`, 1));
	await expect(page.getByRole("log").getByText("流式回答第一段")).toBeAttached();
	await expectAtEnd(page);
	api.update(streamed(`${paragraph.repeat(4)}流式回答第一段第二块`, 2));
	await expect(page.getByRole("log").getByText("第二块")).toBeAttached();
	await expectAtEnd(page);

	await leaveTheEnd(page);
	const held = await scrollTop(page);
	api.update(streamed(`${paragraph.repeat(6)}流式回答第一段第二块第三块`, 3));
	await expect(page.getByRole("log").getByText("第三块")).toBeAttached();
	expect(await scrollTop(page)).toBeCloseTo(held, 0);

	await jump(page).click();
	await expectAtEnd(page);
	api.update(streamed(`${paragraph.repeat(8)}流式回答第一段第二块第三块第四块`, 4));
	await expect(page.getByRole("log").getByText("第四块")).toBeAttached();
	await expectAtEnd(page);
});

test("a message arriving while the reader is 40px above the end is still followed", async ({ page }) => {
	const api = await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	// 40px from the end is inside the stick band, which is how a late image or a rounded layout leaves it.
	await scroller(page).evaluate((element) => {
		element.dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true }));
		element.scrollTop = element.scrollTop - 40;
	});
	expect(await gap(page)).toBeCloseTo(40, -1);
	// The hook starts following again on the scroll event that follows the gesture; make sure it has
	// arrived before the next message, as it would in a real wheel scroll.
	await scroller(page).dispatchEvent("scroll");
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
	api.create(message("message-61", "图片加载完之后来的消息"));
	await expect(page.getByRole("log").getByText("图片加载完之后来的消息")).toBeAttached();
	await expectAtEnd(page);
});

test("a taller composer leaves the reader's position and preserves their choice to follow incoming messages", async ({
	page,
}) => {
	const api = await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	const input = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
	const atEnd = await scrollTop(page);
	await input.fill("第一行\n第二行\n第三行");
	await expect.poll(() => gap(page)).toBeGreaterThan(2);
	expect(await scrollTop(page)).toBe(atEnd);
	api.create(message("message-60", "展开输入框后收到真实的新消息"));
	await expect(page.getByRole("log").getByText("展开输入框后收到真实的新消息")).toBeAttached();
	await expectAtEnd(page);
	await leaveTheEnd(page);
	const held = await scrollTop(page);
	await input.fill("第一行\n第二行\n第三行\n第四行\n第五行");
	await expect.poll(() => scrollTop(page)).toBeCloseTo(held, 0);
	await jump(page).click();
	await expectAtEnd(page);
});

test("switching to another conversation opens at its end", async ({ page }) => {
	await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	await page.goto(path);
	await expect(page.getByRole("log")).toBeVisible();
	await expectAtEnd(page);
});

test("English readers see the same count in their own words", async ({ page }) => {
	const api = await isolateChat(page, { items: history, locale: "en" });
	await openChat(page, { english: true });
	await expectAtEnd(page);
	await leaveTheEnd(page);
	api.create(message("message-75", "a message while away"));
	await expect(page.getByRole("log").getByText("a message while away")).toBeAttached();
	await expect(jump(page)).toHaveText("1");
	await expect(jump(page)).toHaveAccessibleName("1 new message");
	api.create(message("message-76", "another message while away"));
	await expect(jump(page)).toHaveText("2");
	await expect(jump(page)).toHaveAccessibleName("2 new messages");
});

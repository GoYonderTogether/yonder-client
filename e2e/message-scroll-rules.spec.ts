import { devices, expect, type Page, test } from "@playwright/test";
import type { Message } from "@yonder/protocol";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

/**
 * The reading rules a chat list follows, checked against the built product route in a real browser:
 * the reader's own message always reaches the end, someone else's only when the reader is already
 * close to it, and leaving the end never moves their place.
 */
const path = "/ai";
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
	await expect(jump(page)).toHaveText("1 条新消息");
	await expect(jump(page)).toHaveAccessibleName("1 条新消息");
	api.create(message("message-72", "离开底部后收到的第二条"));
	await expect(page.getByRole("log").getByText("离开底部后收到的第二条")).toBeAttached();
	await expect(jump(page)).toHaveText("2 条新消息");
	await expect(jump(page)).toHaveAccessibleName("2 条新消息");
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
	await jump(page).click();
	await expectAtEnd(page);
	await expect(jump(page)).toHaveCount(0);
});

test("a tap leaves following enabled, a touch during the return stops it, and reduced motion lands immediately", async ({
	page,
}) => {
	const api = await isolateChat(page, { items: history });
	const reads: string[] = [];
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount: 1 }] } }),
	);
	await page.route("**/v1/conversations/*/read", (route) => {
		reads.push(route.request().postDataJSON().messageId);
		return route.fulfill({ json: { ok: true } });
	});
	await openChat(page);
	await expect.poll(() => reads).toEqual(["message-59"]);
	await expectAtEnd(page);
	await expect.poll(api.connected).toBe(true);
	const panel = scroller(page);
	await panel.evaluate((el) => {
		el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
		el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
		el.addEventListener("scroll", () => {
			if (el.scrollHeight - el.clientHeight - el.scrollTop > 1) el.dataset.intermediate = "true";
		});
	});
	const empty = message("message-80", "", false, true);
	api.create(empty);
	api.update({ ...empty, body: "空回复开始有正文", streaming: false, version: 2 });
	await expect(page.getByText("空回复开始有正文")).toBeAttached();
	await expectAtEnd(page);
	await expect(panel).toHaveAttribute("data-intermediate", "true");
	await expect.poll(() => reads).toEqual(["message-59", "message-80"]);

	await leaveTheEnd(page, 1200);
	const initial = await scrollTop(page);
	api.create(message("message-81", "中途停下时仍未看到"));
	await expect(jump(page)).toHaveAccessibleName("1 条新消息");
	await panel.evaluate((el) => {
		el.addEventListener(
			"scroll",
			() => {
				el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
				el.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
				el.dataset.stoppedAt = String(el.scrollTop);
			},
			{ once: true },
		);
	});
	await jump(page).click();
	await expect(panel).toHaveAttribute("data-stopped-at", /\d/);
	const stopped = Number(await panel.getAttribute("data-stopped-at"));
	expect(stopped).toBeGreaterThan(initial);
	await expect(jump(page)).toHaveAccessibleName("1 条新消息");
	const growing = message("message-82", "刚开始流式输出", false, true);
	api.create(growing);
	await expect(page.getByText("刚开始流式输出")).toBeAttached();
	api.update({ ...growing, body: `${paragraph.repeat(4)}流式更新`, version: 2 });
	await expect(page.getByText("流式更新")).toBeAttached();
	await expect(jump(page)).toHaveAccessibleName("1 条新消息");
	api.update({ ...growing, body: "流式结束", version: 3, streaming: false });
	await expect(jump(page)).toHaveAccessibleName("2 条新消息");
	expect(await scrollTop(page)).toBe(stopped);
	expect(reads).toEqual(["message-59", "message-80"]);
	await page.emulateMedia({ reducedMotion: "reduce" });
	const remaining = await jump(page).evaluate((button) => {
		button.click();
		const scroll = document.querySelector("[data-conversation-scroll]");
		if (!scroll) throw new Error("No chat");
		return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
	});
	expect(remaining).toBeLessThanOrEqual(1);
	await expect(jump(page)).toHaveCount(0);
	await expect.poll(() => reads).toEqual(["message-59", "message-80", "message-82"]);
});

test("a long batch jumps to the first unseen row and counts only those still below the viewport", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 740 });
	const api = await isolateChat(page, { items: history });
	await openChat(page);
	await expectAtEnd(page);
	await expect.poll(api.connected).toBe(true);
	await leaveTheEnd(page, 900);
	for (let n = 70; n < 74; n++) api.create(message(`message-${n}`, `第一段 ${n}\n\n${paragraph.repeat(6)}`));
	await expect(jump(page)).toHaveAccessibleName("4 条新消息");
	await scroller(page).evaluate((el) => {
		let frames = 0;
		el.addEventListener("scroll", () => {
			el.dataset.frames = String(++frames);
		});
	});
	await jump(page).click();
	const first = page.locator('[data-message-id="message-70"]');
	await expect(first).toBeInViewport();
	await expect(first).toHaveAttribute("data-message-highlighted", "jump");
	expect(Number(await scroller(page).getAttribute("data-frames"))).toBeGreaterThan(1);
	await expect(jump(page)).toHaveAccessibleName(/[23] 条新消息/);
	expect(await gap(page)).toBeGreaterThan(100);
	await scroller(page).evaluate((el) => {
		el.scrollTop = el.scrollHeight;
	});
	await expect(jump(page)).toHaveCount(0);
});

test.describe("People on a phone", () => {
	test.use({ isMobile: true, hasTouch: true, userAgent: devices["iPhone 15"].userAgent });
	test("returning from a chat tool holds the reading position, reopening the same group starts at the end", async ({
		page,
	}, info) => {
		await page.setViewportSize({ width: 390, height: 844 });
		const api = await isolateChat(page);
		const peers = ["林晓", "陈悦"].map((displayName, i) => ({
			...person,
			id: `friend${i}`,
			handle: `friend${i}`,
			displayName,
		}));
		const group = {
			...conversation,
			id: "weekend",
			kind: "group",
			title: "周末小组",
			isPrimary: false,
			pinned: false,
			members: [person, ...peers].map((m) => ({ ...m, memberId: m.id })),
		};
		const items = history.map((m) => ({
			...m,
			conversationId: group.id,
			senderKind: person.kind,
			senderId: "friend0",
		}));
		const reads: string[] = [];
		await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: peers } }));
		await page.route("**/v1/conversations", (r) =>
			r.fulfill({
				json: {
					items: [conversation, { ...group, lastMessage: items.at(-1), lastMessageAt: items.at(-1)?.createdAt }],
				},
			}),
		);
		await page.route("**/v1/conversations/weekend/messages*", (r) =>
			r.fulfill({ json: { items, nextCursor: null, hasMore: false } }),
		);
		await page.route("**/v1/conversations/weekend/read", (r) => {
			reads.push(r.request().postDataJSON().messageId);
			group.unreadCount = 0;
			return r.fulfill({ json: { ok: true } });
		});
		await page.goto("/people");
		const row = page.getByRole("list", { name: "消息" }).getByRole("button", { name: /周末小组/ });
		await row.tap();
		await expect(page).toHaveURL(/\/people\/weekend$/);
		await expectAtEnd(page);
		await leaveTheEnd(page, 1056);
		const held = await scrollTop(page);
		await page.getByRole("button", { name: "查找聊天记录", exact: true }).tap();
		const search = page.getByRole("dialog", { name: "查找聊天记录" });
		await expect(search).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(search).toBeHidden();
		await expect.poll(() => scrollTop(page)).toBe(held);
		await page.getByRole("button", { name: "返回", exact: true }).tap();
		await expect(page).toHaveURL(/\/people$/);
		await expect(row).toBeVisible();
		const reply = {
			...message("group-60", "列表期间收到", true),
			conversationId: group.id,
			senderId: "friend1",
			createdAt: new Date().toISOString(),
		};
		items.push(reply);
		group.unreadCount = 1;
		api.create(reply);
		api.reloadConversation();
		await expect(row).toContainText("列表期间收到");
		expect(reads).toEqual([]);
		await row.tap();
		await expect(page).toHaveURL(/\/people\/weekend$/);
		await expectAtEnd(page);
		await expect(page.locator('[data-message-id="group-60"]')).toBeInViewport();
		await expect(jump(page)).toHaveCount(0);
		await expect.poll(() => reads).toEqual(["group-60"]);
		await expect.poll(() => scroller(page).evaluate((el) => Math.abs(el.getBoundingClientRect().left))).toBeLessThan(1);
		await expectAtEnd(page);
		await page.screenshot({ path: info.outputPath("group-reopened.png"), animations: "disabled" });
	});
});

test("opening an unread Bot clears its badge before any focus or read acknowledgement", async ({ page }) => {
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 1440, height: 860 });
	const items = [...history];
	const api = await isolateChat(page, { items });
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount }] } }),
	);
	let unreadCount = 0;
	await page.goto("/tasks");
	await expect.poll(api.connected).toBe(true);
	await page.waitForTimeout(600);
	const tab = page.getByRole("button", { name: "聊天", exact: true });
	await expect(tab).not.toHaveAttribute("aria-describedby", /.+/);
	// The realtime frame for a new message carries no unread count of its own: the list learns about
	// it from the follow-up conversation.state_changed. The fixture sends both, as the server does.
	unreadCount = 1;
	const reply = { ...message("message-70", "当前 Bot 的新回复"), createdAt: new Date().toISOString() };
	items.push(reply);
	api.create(reply);
	api.reloadConversation();
	await expect(tab).toHaveAttribute("aria-describedby", /.+/);
	await tab.click();
	await expect(page).toHaveURL(/\/ai$/);
	await expect(page.getByRole("log").getByText("当前 Bot 的新回复")).toBeVisible();
	// The Chat tab counts only conversations this account is *not* looking at.
	await expect(tab).not.toHaveAttribute("aria-describedby");
});

test("the active chat hides its badge but waits for focus to acknowledge incoming messages", async ({ page }) => {
	await page.addInitScript(() =>
		Object.defineProperty(document, "hasFocus", { value: () => false, configurable: true }),
	);
	const reply = message("message-81", "等待窗口重新获得焦点");
	const api = await isolateChat(page, { items: [reply] });
	const reads: string[] = [];
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({ json: { items: [{ ...conversation, unreadCount: 1 }] } }),
	);
	await page.route("**/v1/conversations/*/read", (route) => {
		reads.push(route.request().postDataJSON().messageId);
		return route.fulfill({ json: { ok: true } });
	});
	await openChat(page);
	await expect.poll(api.connected).toBe(true);
	await expect(page.getByRole("log").getByText("等待窗口重新获得焦点")).toBeVisible();
	await expect(page.getByRole("button", { name: "聊天", exact: true })).not.toHaveAttribute("aria-describedby");
	expect(reads).toEqual([]);
	await page.evaluate(() => {
		Reflect.deleteProperty(document, "hasFocus");
		window.dispatchEvent(new Event("focus"));
	});
	await expect.poll(() => reads).toEqual([reply.id]);
});

test("an unread chat is marked read once on open and muted conversations stay unread", async ({ page }, info) => {
	await simulateDesktopListHost(page);
	await page.setViewportSize({ width: 1440, height: 860 });
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value: string) => document.body.setAttribute("data-copied-text", value) },
		});
	});
	const olderText = "这一条旧消息可以选择文字和复制代码。";
	const codeText = "const older = true;";
	const items = [...history];
	items[53] = message("message-53", `${olderText}\n\n\`\`\`js\n${codeText}\n\`\`\``);
	const api = await isolateChat(page, { items });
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
		// This chat holds one unread message; the muted conversation next to it holds two.
		route.fulfill({ json: { items: [{ ...conversation, unreadCount: 1 }, other] } }),
	);
	await page.route("**/v1/conversations/*/read", (route) => {
		const conversationId = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
		reads.push({ conversationId, messageId: route.request().postDataJSON().messageId });
		return route.fulfill({ json: { ok: true } });
	});
	await openChat(page);
	await expectAtEnd(page);
	await expect.poll(api.connected).toBe(true);
	// Opening the chat acknowledges exactly its newest readable message, once.
	await expect.poll(() => reads).toEqual([{ conversationId: conversation.id, messageId: "message-59" }]);
	expect(reads.every(({ conversationId }) => conversationId === conversation.id)).toBe(true);

	// Reading on does not send it again: scrolling, selecting text and copying are not new reads.
	await leaveTheEnd(page, 800);
	const older = page.getByText(olderText, { exact: true });
	await older.scrollIntoViewIfNeeded();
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
	const oldCodeBlock = page.locator('[data-message-id="message-53"] .message-code-block');
	const copyButton = oldCodeBlock.getByRole("button", { name: "复制", exact: true });
	await copyButton.scrollIntoViewIfNeeded();
	const held = await scrollTop(page);
	await copyButton.click();
	await expect(oldCodeBlock.getByRole("button", { name: "已复制", exact: true })).toBeVisible();
	await expect(page.locator("body")).toHaveAttribute("data-copied-text", codeText);
	expect(await scrollTop(page)).toBeCloseTo(held, 0);
	expect(reads).toEqual([{ conversationId: conversation.id, messageId: "message-59" }]);
	await page.screenshot({ path: info.outputPath("chat-unread.png"), animations: "disabled" });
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
	await expect(jump(page)).toHaveText("1 new message");
	await expect(jump(page)).toHaveAccessibleName("1 new message");
	api.create(message("message-76", "another message while away"));
	await expect(jump(page)).toHaveText("2 new messages");
	await expect(jump(page)).toHaveAccessibleName("2 new messages");
});

test("reflow keeps the same message under the chat header across pane and window changes", async ({ page }) => {
	const items = Array.from({ length: 34 }, (_, i) =>
		message(
			`message-${String(i).padStart(2, "0")}`,
			`第${i}条。那天参加的会议上我找到了一些和这周计划有关的线索，你帮我整理一下，然后核对一下我原来说的那几点。`.repeat(
				i % 2 ? 3 : 1,
			),
			i % 2 === 0,
		),
	);
	await page.setViewportSize({ width: 1080, height: 875 });
	await isolateChat(page, { items });
	await openChat(page);
	await expectAtEnd(page);
	// Place the target just below the sticky header regardless of font metrics and bubble spacing.
	const row = page.locator('[data-message-id="message-17"]');
	const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
	const y = await scroller(page).evaluate(
		(el, rowTop) => {
			const target = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop) + 12;
			el.scrollTop += rowTop - target;
			return target;
		},
		await top(),
	);
	await expect.poll(async () => Math.abs((await top()) - y)).toBeLessThan(2);
	await page.locator("[data-chat-agent-identity]").click();
	await page.getByRole("radio", { name: "设定" }).click();
	await page.getByRole("button", { name: "基本资料", exact: true }).click();
	await expect(page.getByRole("region", { name: "基本资料", exact: true })).toBeVisible();
	for (const width of [1080, 840, 1440]) {
		await page.setViewportSize({ width, height: 875 });
		await expect.poll(async () => Math.abs((await top()) - y)).toBeLessThan(2);
	}
});

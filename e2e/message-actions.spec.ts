import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { Conversation, Message, SendMessageRequest, SendMessageResponse } from "@yonder/protocol";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";
import { linkedReply } from "./fixtures/task-links.ts";

/**
 * Message actions in the chat that still exists: the owner's direct Bot chat at `/ai`. Group and
 * people chats were retired (a91a09a5c), so recall and "delete for me" left with them; in an owned
 * Bot chat the destructive row is 「删除」 and its dialog names the effect on the Bot's context.
 */
const quoteSource = message("actions-01", "请把这条 Bot 消息引用进回复。");
const deleteSource = message("actions-03", "这条消息要从对话和 Bot 的上下文里删除。");
const forwardSource = message("actions-04", "这条消息将转发给两个会话。");
const feedbackSource = message("actions-05", "这条 Bot 回复可以点赞。".repeat(6));
const replyText = "这是带引用的回复。";
const replyId = "actions-06";
const forwarded = [
	{
		...conversation,
		members: conversation.members.map((m) => ({ ...m, kind: "person" as const })),
		id: "forward-first",
		kind: "group",
		isPrimary: false,
		title: "设计评审群",
	},
	{
		...conversation,
		members: conversation.members.map((m) => ({ ...m, kind: "person" as const })),
		id: "forward-second",
		kind: "group",
		isPrimary: false,
		title: "下次会议群",
	},
] satisfies Conversation[];

const entry = (page: Page, id: string) => page.getByRole("log").locator(`[data-message-id="${id}"]`);
const messageMenu = (page: Page) => page.getByRole("menu", { name: "消息菜单" });

async function mockActions(page: Page) {
	const items = [quoteSource, deleteSource, forwardSource, feedbackSource];
	const sent: SendMessageRequest[] = [];
	const deletes: string[] = [];
	const feedback: Array<"up" | "down" | null> = [];
	const forwards: { conversationId: string; clientNonce: string }[] = [];
	const replace = (updated: Message) => {
		const index = items.findIndex(({ id }) => id === updated.id);
		items[index] = updated;
		return updated;
	};

	await isolateChat(page, { items });
	await page.route("**/v1/conversations", (route) =>
		route.fulfill({
			json: {
				items: [
					conversation,
					{
						...conversation,
						id: "actions-group",
						kind: "group",
						isPrimary: false,
						title: "聊天互动测试群",
						ownerId: "another-member",
					},
					...forwarded,
				],
			},
		}),
	);
	await page.route(`**/v1/conversations/${conversation.id}/messages`, (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const payload = route.request().postDataJSON() as SendMessageRequest;
		sent.push(payload);
		const original = items.find(({ id }) => id === payload.replyToId);
		const saved: Message = {
			...message(replyId, payload.body, true),
			createdAt: new Date().toISOString(),
			clientNonce: payload.clientNonce,
			replyToId: payload.replyToId ?? null,
			...(original ? { replyTo: { id: original.id, senderId: original.senderId, snippet: original.body ?? "" } } : {}),
		};
		items.push(saved);
		return route.fulfill({ json: { message: saved, clientNonce: payload.clientNonce } satisfies SendMessageResponse });
	});
	await page.route(`**/v1/messages/${deleteSource.id}`, (route) => {
		expect(route.request().method()).toBe("DELETE");
		deletes.push(deleteSource.id);
		items.splice(
			items.findIndex(({ id }) => id === deleteSource.id),
			1,
		);
		return route.fulfill({ json: { ok: true } });
	});
	await page.route(`**/v1/messages/${feedbackSource.id}/feedback`, (route) => {
		expect(route.request().method()).toBe("PUT");
		const { value } = route.request().postDataJSON() as { value: "up" | "down" | null };
		feedback.push(value);
		const json = replace({
			...feedbackSource,
			...(value ? { feedback: value } : {}),
			version: feedbackSource.version + feedback.length,
		});
		return route.fulfill({ json });
	});
	await page.route(`**/v1/messages/${forwardSource.id}/forward`, (route) => {
		expect(route.request().method()).toBe("POST");
		const payload = route.request().postDataJSON() as (typeof forwards)[number];
		const retry = forwards.some(({ conversationId }) => conversationId === payload.conversationId);
		forwards.push(payload);
		if (payload.conversationId === forwarded[1]?.id && !retry)
			return route.fulfill({ status: 403, json: { error: { code: "not_allowed" } } });
		const json: SendMessageResponse = {
			message: {
				...message("forwarded-07", forwardSource.body, true),
				conversationId: payload.conversationId,
				clientNonce: payload.clientNonce,
			},
			clientNonce: payload.clientNonce,
		};
		return route.fulfill({ json });
	});
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/ai");
	return { sent, deletes, feedback, forwards };
}

async function longPress(page: Page, target: Locator) {
	await target.scrollIntoViewIfNeeded();
	const box = await target.boundingBox();
	if (!box) throw new Error("Expected a visible message bubble");
	const session = await page.context().newCDPSession(page);
	try {
		await session.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
		});
		// The menu must appear from the pointer timer while the finger is still down.
		await expect(messageMenu(page)).toBeVisible();
	} finally {
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await session.detach();
	}
}

test.use({ screenshot: "off", trace: "off" });

for (const touch of [false, true]) {
	test.describe(touch ? "phone long press" : "desktop right click", () => {
		const { viewport, userAgent } = devices["iPhone 15"];
		if (touch) test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

		test("a linked reply keeps task status and group counts out of the chat even with a loaded list", async ({
			page,
		}) => {
			const ask = message("ask-01", "查一下今天的进度", true);
			const statuses = [
				"waiting_user",
				"failed",
				"paused",
				"running",
				"running",
				"running",
				"running",
				"completed",
				"completed",
				"cancelled",
				"cancelled",
			];
			const tasks = statuses.map((state, i) => ({
				id: `job-${i}`,
				title: `跟进事项${i}`,
				state,
				source: "subtask",
				botMemberId: bot.id,
			}));
			const reply = linkedReply(ask, ...tasks.map(({ id, title }) => ({ id, title, kind: "item" as const })));
			await isolateChat(page, { items: [ask, reply] });
			await page.route("**/v1/items**", (route) => route.fulfill({ json: { items: tasks, nextCursor: null } }));
			await page.goto("/ai");
			const row = entry(page, reply.id);
			const bubble = row.locator(".message-bubble");
			await expect(bubble).toBeVisible();
			await expect(row.locator(".message-reply-reference")).toHaveCount(0);
			await expect(row).not.toContainText("跟进事项");
			if (touch) await longPress(page, bubble);
			else await bubble.click({ button: "right" });
			const menu = messageMenu(page);
			await expect(menu.getByRole("menuitem", { name: /跟进事项/ })).toHaveCount(tasks.length);
			await expect(menu.getByRole("menuitem", { name: "复制", exact: true })).toBeVisible();
			await menu.getByRole("menuitem", { name: /跟进事项10$/ }).click();
			await expect(page).toHaveURL(/\/tasks\/job-10$/);
		});

		test("quotes, forwards, deletes and rates chat messages", async ({ page }) => {
			test.setTimeout(30_000);
			if (touch) {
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
			}
			const api = await mockActions(page);
			const activate = (target: Locator) => (touch ? target.tap() : target.click());
			const choose = async (source: Message, name: string | RegExp) => {
				const target = entry(page, source.id).locator(".message-bubble");
				if (touch) await longPress(page, target);
				else await target.click({ button: "right" });
				await activate(messageMenu(page).getByRole("menuitem", { name, exact: true }));
			};

			await test.step("send a Bot quote, then jump to the original message", async () => {
				const draft = page.locator("[data-message-quote-draft]");
				await choose(quoteSource, "回复");
				await expect(draft).toContainText(bot.displayName);
				await expect(draft).toContainText(quoteSource.body ?? "");
				await activate(draft.getByRole("button", { name: "取消回复" }));
				await expect(draft).toBeHidden();
				await choose(quoteSource, "回复");
				const input = page.getByRole("textbox", { name: /^(?:对|和) / });
				await input.fill(replyText);
				if (touch) await input.press("Enter");
				else await activate(page.getByRole("button", { name: "发送", exact: true }));
				await expect.poll(() => api.sent).toHaveLength(1);
				expect(api.sent[0]).toMatchObject({ body: replyText, replyToId: quoteSource.id });
				expect(api.sent[0]?.mentionedMemberIds ?? []).toEqual([]);
				await expect(draft).toBeHidden();
				const reply = entry(page, replyId);
				await expect(reply).toContainText(replyText);
				const quote = entry(page, replyId).locator("[data-message-quote]");
				await expect(quote).toContainText(bot.displayName);
				await expect(quote).toContainText(quoteSource.body ?? "");
				await activate(quote);
				if (touch) await activate(page.getByRole("button", { name: "定位到聊天位置" }));
				await expect(entry(page, quoteSource.id)).toHaveAttribute("data-message-highlighted");
			});

			await test.step("forward to two conversations and retry only the failed target", async () => {
				await choose(forwardSource, "转发");
				await page.getByRole("dialog", { name: "分享给" }).getByRole("button", { name: "选择聊天" }).click();
				const dialog = page.getByRole("dialog", { name: "转发消息" });

				for (const target of forwarded)
					await activate(dialog.getByRole("checkbox", { name: target.title, exact: true }));
				await activate(dialog.getByRole("button", { name: "转发", exact: true }));
				await expect(page.locator('.app-notice[data-tone="warning"]')).toHaveText("转发成功 1 条，失败 1 条。");
				expect(api.forwards.map(({ conversationId }) => conversationId).sort()).toEqual(
					forwarded.map(({ id }) => id).sort(),
				);
				expect(new Set(api.forwards.map(({ clientNonce }) => clientNonce)).size).toBe(2);
				expect(api.forwards.every(({ clientNonce }) => Boolean(clientNonce))).toBe(true);
				const failed = api.forwards.find(({ conversationId }) => conversationId === forwarded[1]?.id);
				await activate(dialog.getByRole("button", { name: "重试", exact: true }));
				await expect(page.locator('.app-notice[data-tone="info"]')).toHaveText("转发成功 1 条，失败 0 条。");
				await expect(dialog).toBeHidden();
				expect(api.forwards).toHaveLength(3);
				expect(api.forwards.at(-1)).toEqual(failed);
			});

			await test.step("cancel deletion, then confirm removing it from the Bot's chat", async () => {
				await choose(deleteSource, "删除");
				const dialog = page.getByRole("dialog", { name: "删除消息？" });
				// In an owned Bot chat deleting changes what the Bot knows, and the dialog says so.
				await expect(dialog).toContainText("影响 Bot 之后回复时的上下文");
				await activate(dialog.getByRole("button", { name: "取消", exact: true }));
				await expect(dialog).toBeHidden();
				await expect(entry(page, deleteSource.id)).toBeVisible();
				expect(api.deletes).toEqual([]);

				await choose(deleteSource, "删除");
				await activate(dialog.getByRole("button", { name: "删除", exact: true }));
				await expect(entry(page, deleteSource.id)).toHaveCount(0);
				expect(api.deletes).toEqual([deleteSource.id]);
			});

			await test.step("like a Bot message, switch to dislike and clear feedback", async () => {
				const row = entry(page, feedbackSource.id);
				const bubble = row.locator(".message-bubble");
				const geometry = () =>
					bubble.evaluate((el) => {
						const rect = el.getBoundingClientRect();
						return { width: rect.width, height: rect.height, fits: rect.left >= 0 && rect.right <= innerWidth };
					});
				const before = await geometry();
				expect(before.fits).toBe(true);
				for (const label of ["点赞", "点踩", "取消点踩"]) {
					await Promise.all([
						page.waitForResponse((response) => response.url().endsWith(`/v1/messages/${feedbackSource.id}/feedback`)),
						choose(feedbackSource, label),
					]);
					await expect(page.getByRole("img", { name: /已点赞|已点踩/ })).toHaveCount(0);
					expect(await geometry()).toEqual(before);
				}
				await expect.poll(() => api.feedback).toEqual(["up", "down", null]);
			});
		});
	});
}

test.describe("touch feedback", () => {
	const { viewport, userAgent } = devices["iPhone 15"];
	test.use({ viewport, userAgent, hasTouch: true, isMobile: true });

	test("only the selected thumb is filled, including after a failed replacement", async ({ page }) => {
		const api = await mockActions(page);
		const bubble = entry(page, feedbackSource.id).locator(".message-bubble");
		const menu = messageMenu(page);
		const open = async (selected: "up" | "down" | null) => {
			await longPress(page, bubble);
			for (const [value, label] of [
				["up", "点赞"],
				["down", "点踩"],
			] as const) {
				const name = selected === value ? `取消${label}` : label;
				const icon = menu.getByRole("menuitem", { name, exact: true }).locator("svg");
				await expect(icon).toBeVisible();
				if (selected === value) await expect(icon).not.toHaveCSS("fill", "none");
				else await expect(icon).toHaveCSS("fill", "none");
			}
		};
		const vote = async (name: string) => {
			await Promise.all([
				page.waitForResponse((response) => response.url().endsWith(`/v1/messages/${feedbackSource.id}/feedback`)),
				menu.getByRole("menuitem", { name, exact: true }).tap(),
			]);
			await expect(menu).toBeHidden();
		};
		await open(null);
		await vote("点赞");
		await open("up");
		await page.route(
			`**/v1/messages/${feedbackSource.id}/feedback`,
			(route) => route.fulfill({ status: 500, json: { error: { code: "internal" } } }),
			{ times: 1 },
		);
		await vote("点踩");
		await expect(page.getByText("无法保存反馈，请重试。")).toBeVisible();
		await open("up");
		await vote("点踩");
		await open("down");
		await vote("取消点踩");
		await open(null);
		expect(api.feedback).toEqual(["up", "down", null]);
	});
});

test("finds an older quote and shows the server's refusal", async ({ page }) => {
	test.setTimeout(20_000);
	const earlier = message("history-07", "这条 Bot 消息位于上一页。");
	const reference = {
		...message("history-40", "引用历史里的消息。", true),
		replyToId: earlier.id,
		replyTo: { id: earlier.id, senderId: earlier.senderId, snippet: earlier.body ?? "" },
	};
	const latest = Array.from({ length: 18 }, (_, index) =>
		message(`history-${index + 10}`, `历史消息 ${index + 1}`, index % 2 === 0),
	);
	latest.push(reference);

	await isolateChat(page, { items: latest });
	let earlierRequests = 0;
	await page.route(`**/v1/conversations/${conversation.id}/messages*`, (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const cursor = new URL(route.request().url()).searchParams.get("cursor");
		if (!cursor) return route.fulfill({ json: { items: latest, nextCursor: "previous-actions", hasMore: true } });
		expect(cursor).toBe("previous-actions");
		earlierRequests++;
		return route.fulfill({ json: { items: [earlier], nextCursor: null, hasMore: false } });
	});
	// The delete endpoint can still refuse; the shared mapping shows the server's own reason.
	await page.route(`**/v1/messages/${reference.id}`, (route) => {
		expect(route.request().method()).toBe("DELETE");
		return route.fulfill({ status: 403, json: { error: { code: "not_allowed" } } });
	});

	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/ai");
	const quote = entry(page, reference.id).locator("[data-message-quote]");
	const original = entry(page, earlier.id);
	await expect(quote).toContainText(earlier.body ?? "");
	await expect(original).toHaveCount(0);
	await quote.click();
	await expect(original).toHaveAttribute("data-message-highlighted");
	await expect(original).toBeInViewport();
	expect(earlierRequests).toBe(1);

	const recent = entry(page, reference.id).locator(".message-bubble");
	await recent.click({ button: "right" });
	await messageMenu(page).getByRole("menuitem", { name: "删除", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "删除消息？" });
	await dialog.getByRole("button", { name: "删除", exact: true }).click();
	await expect(dialog).toContainText("你没有操作权限。");
	await expect(recent).toHaveText(reference.body ?? "");
});

test("a rated Bot reply keeps the quote against the text without a task row on a narrow screen", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 700 });
	const ask = message("quoted-01", "把本周会议整理一下。", true);
	const reply: Message = {
		...message("rated-02", "已经安排整理本周的会议记录，稍后把待办发给你。"),
		feedback: "up",
		replyToId: ask.id,
		replyTo: { id: ask.id, senderId: ask.senderId, snippet: ask.body ?? "" },
		run: {
			id: "run-02",
			conversationId: conversation.id,
			messageId: "rated-02",
			userMessageId: ask.id,
			status: "completed",
			activity: [{ label: "安排事项", ref: { kind: "item", id: "task-01", title: "整理会议记录".repeat(12) } }],
		},
	};
	await isolateChat(page, { items: [ask, reply] });
	await page.route("**/v1/items?**", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
	await page.goto("/ai");
	const row = entry(page, reply.id);
	await expect(row.locator(".message-bubble + [data-message-quote]")).toBeVisible();
	await expect(row.locator("[data-message-reference]")).toHaveCount(0);
	await row.locator(".message-bubble").click({ button: "right" });
	await expect(messageMenu(page).getByRole("menuitem", { name: "查看事项" })).toBeVisible();
	expect(
		await row.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth),
	).toBe(true);
});

test("a shortcut sends immediately and search requires confirmation", async ({ page }) => {
	const api = await mockActions(page);
	for (const picker of [false, true]) {
		await entry(page, forwardSource.id).locator(".message-bubble").click({ button: "right" });
		await messageMenu(page).getByRole("menuitem", { name: "转发", exact: true }).click();
		const sheet = page.getByRole("dialog", { name: "分享给" });
		if (picker) {
			await sheet.getByRole("button", { name: "选择聊天" }).click();
			await page.getByRole("searchbox", { name: /^搜索/ }).fill("设计");
		}
		const dialog = page.getByRole("dialog", { name: picker ? "转发消息" : "分享给" });
		await dialog.getByRole(picker ? "checkbox" : "button", { name: "设计评审群", exact: true }).click();
		if (picker) await dialog.getByRole("button", { name: "转发", exact: true }).click();
		await expect(dialog).toBeHidden();
		expect(api.forwards.map((item) => item.conversationId)).toEqual(Array(picker ? 2 : 1).fill("forward-first"));
	}
});

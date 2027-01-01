import { devices, expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, message, openBotStatus, person } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({ ...phone, reducedMotion: "no-preference", deviceScaleFactor: 1 });

test("phone Bot status follows the avatar, cancels an interrupted swipe, and survives rotation", async ({
	page,
}, info) => {
	await isolateChat(page);
	const now = Date.now();
	const activity = Array.from({ length: 18 }, (_, index) => ({
		id: String(index),
		kind: "question",
		title: `会议纪要 ${index + 1}`,
		at: new Date(now - index * 60_000).toISOString(),
		conversationId: conversation.id,
		botId: bot.id,
	}));
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [], activity, pending: [] } }),
	);
	await page.goto("/ai");
	const trigger = page.getByRole("button", { name: "助理状态", exact: true });
	const dialog = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(dialog.locator("[data-bot-choices]")).toHaveCount(0);
	const pencil = dialog.locator("[data-reveal-target] .glass-control");
	const source = trigger.locator("[data-reveal-source]");
	const target = dialog.locator("[data-reveal-target]");
	const portrait = await source.locator("[data-bot-action]").elementHandle();
	const start = await portrait.boundingBox();
	if (!start) throw new Error("Missing portrait");
	const scroll = dialog.locator("[data-bot-status-scroll]");
	await openBotStatus(page);
	await expect(dialog).toHaveCSS("clip-path", "none");
	await expect(dialog.getByText("会议纪要 1", { exact: true })).toBeVisible();
	await expect(source.locator("[data-bot-action]")).toHaveCount(0);
	expect(await portrait.boundingBox()).toEqual(await target.boundingBox());
	await page.screenshot({ path: info.outputPath("status.png") });
	const session = await page.context().newCDPSession(page);
	const drag = async (end: "touchCancel" | "touchEnd") => {
		const full = await target.boundingBox();
		if (!full) throw new Error("Missing full portrait");
		for (const x of [6, 28, 113, 236])
			await session.send("Input.dispatchTouchEvent", {
				type: x === 6 ? "touchStart" : "touchMove",
				touchPoints: [{ x, y: 310 }],
			});
		await expect(dialog).toHaveCSS("clip-path", /^inset/);
		await expect(dialog).toHaveCSS("transform", "none");
		await expect(pencil).toHaveCSS("opacity", "0");
		const midway = await portrait.boundingBox();
		if (!midway) throw new Error("Lost portrait during gesture");
		const progress = (236 - 6) / 390;
		for (const key of ["x", "y", "width", "height"] as const)
			expect(midway[key]).toBeCloseTo(full[key] + (start[key] - full[key]) * progress, 0);
		await session.send("Input.dispatchTouchEvent", { type: end, touchPoints: [] });
	};
	await drag("touchCancel");
	await expect(dialog).toHaveCSS("clip-path", "none");
	await expect(pencil).toBeVisible();
	await expect(pencil).toHaveCSS("opacity", "1");
	expect(await portrait.boundingBox()).toEqual(await target.boundingBox());
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(dialog).toHaveCSS("width", "844px");
	await scroll.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	await expect(dialog.getByText("会议纪要 18", { exact: true })).toBeInViewport();
	await expect(dialog.getByRole("button", { name: "关闭", exact: true })).toBeInViewport();
	await expect(dialog.getByRole("button", { name: "基本资料", exact: true })).toBeInViewport();
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(dialog).toHaveCSS("width", "390px");
	await drag("touchEnd");
	await expect(target).toHaveCount(0);
	await expect(source.locator("[data-bot-action]")).toHaveCount(1);
	expect(await portrait.boundingBox()).toEqual(start);
	await expect(trigger).toBeFocused();
	await openBotStatus(page);
	await page.goBack();
	await expect(dialog).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
	await openBotStatus(page);
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(trigger).toBeFocused();
});

test("reduced motion moves the same portrait without a reveal or a delayed layer", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page);
	await page.goto("/ai");
	const face = await page.locator("[data-reveal-source] [data-bot-action]").elementHandle();
	await openBotStatus(page);
	const target = page.locator("[data-reveal-target]");
	await expect(target).toBeVisible();
	expect(await face.boundingBox()).toEqual(await target.boundingBox());
	await expect(target).toHaveCSS("transform", "none");
	await expect(page.locator("[data-revealing]")).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(target).toHaveCount(0);
	expect(await face.evaluate((node) => Boolean(node.closest("[data-reveal-source]")))).toBe(true);
});

test.describe("short desktop", () => {
	test.use({
		hasTouch: false,
		isMobile: false,
		userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0",
		viewport: { width: 1040, height: 600 },
	});
	test("short desktop windows retain the anchored status", async ({ page }) => {
		await isolateChat(page, { items: [message("busy-01", "正在核对", false, true)] });
		await page.goto("/ai");
		await openBotStatus(page);
		const dialog = page.getByRole("dialog", { name: "助理状态" });
		await expect(dialog).toBeVisible();
		await expect(dialog.locator("[data-bot-label] svg")).toBeVisible();
		await expect(dialog.locator('p[role="status"]')).toContainText("正在输入");
		await expect(dialog).not.toHaveAttribute("aria-modal", "true");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "wide");
	});
});

test("phone profile slides over the existing Bot page and reveals it on swipe", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/ai");
	await openBotStatus(page);
	const status = page.locator('[data-page-layer="bot-status"]');
	await expect(status).toHaveCSS("clip-path", "none");
	await status.getByRole("button", { name: "基本资料" }).click();
	const profile = page.locator('[data-page-layer="side"]');
	await expect(profile).toHaveCSS("transform", "none");
	await expect(status).toHaveAttribute("inert", "");
	const session = await page.context().newCDPSession(page);
	for (const x of [6, 30, 125, 241]) {
		await session.send("Input.dispatchTouchEvent", {
			type: x === 6 ? "touchStart" : "touchMove",
			touchPoints: [{ x, y: 330 }],
		});
	}
	await expect.poll(() => profile.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(200);
	await expect(status).toHaveCSS("clip-path", "none");
	await expect(status.locator("[data-reveal-target]")).toBeInViewport();
	await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await session.detach();
	await expect(profile).toHaveCount(0);
	await expect(status.getByRole("radio", { name: "动态" })).toBeChecked();
});

test("a memory change replaces full-screen Bot status and returns directly to chat", async ({ page }) => {
	const change = { path: "/notes/visit.md", title: "见面地点", version: 1, previousVersion: 0 };
	const at = new Date().toISOString();
	await isolateChat(page);
	const record = {
		id: "update",
		kind: "memory",
		at,
		title: "下次见面",
		conversationId: conversation.id,
		botId: bot.id,
		memoryChanges: [change],
	};
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) =>
		route.fulfill({ json: { items: [], activity: [record], pending: [] } }),
	);
	await page.route("**/v1/memory/files/content?*", (route) =>
		route.fulfill({ json: { ...change, content: "楼下花园" } }),
	);
	await page.route("**/v1/memory/files/revisions?*", (route) =>
		route.fulfill({ json: { items: [{ version: 1, content: "楼下花园", by: "bot", at }] } }),
	);
	await page.goto("/ai");
	await openBotStatus(page);
	const status = page.getByRole("dialog", { name: "助理状态", exact: true });
	await status.getByRole("button", { name: /下次见面/ }).click();
	await expect(status).toHaveCount(0);
	await expect(page.getByText(change.title, { exact: true })).toBeInViewport();
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(page.getByRole("button", { name: "助理状态", exact: true })).toBeVisible();
	await expect(page.getByText(change.title, { exact: true })).toHaveCount(0);
	await expect(page).toHaveURL(/\/ai$/);
});

test("Bot settings load preferences only on entering their own detail", async ({ page }) => {
	const api = await isolateChat(page);
	let reads = 0;
	await page.route(`**/v1/bots/${bot.id}/soul`, (route) => {
		reads++;
		return route.fulfill({ json: { content: "只考虑直飞航班" } });
	});
	const plan = {
		conversationId: conversation.id,
		botId: bot.id,
		status: "active",
		timezone: "Asia/Shanghai",
		nextRunAt: new Date(Date.now() + 60_000).toISOString(),
	};
	await page.route("**/v1/schedules", (route) =>
		route.fulfill({
			json: {
				items: [
					{ ...plan, id: "once", kind: "once", title: "值机" },
					{ ...plan, id: "repeat", kind: "daily", title: "查机票" },
				],
			},
		}),
	);
	await page.goto("/ai");
	await openBotStatus(page);
	const dialog = page.getByRole("dialog", { name: "助理状态", exact: true });
	await expect(dialog.getByRole("radio", { name: "动态" })).toBeChecked();
	await expect(dialog.getByText("值机", { exact: true })).toHaveCount(0);
	await expect(dialog.getByText("查机票", { exact: true })).toHaveCount(0);
	expect(reads).toBe(0);
	await dialog.getByRole("radio", { name: "设定" }).click();
	await expect(dialog.getByRole("textbox")).toHaveCount(0);
	await expect(dialog.getByText(/它对你的了解|在对话里说说偏好|对外接待|默认性格/)).toHaveCount(0);
	expect(reads).toBe(0);
	await dialog.getByRole("button", { name: "角色设定", exact: true }).click();
	await expect(page.getByRole("textbox", { name: "我的偏好" })).toHaveValue("只考虑直飞航班");
	expect(reads).toBe(1);
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await expect(dialog.getByRole("radio", { name: "设定" })).toBeChecked();
	expect(api.sent).toEqual([]);
});

test("scrolling advances one activity window and stops at the end", async ({ page }) => {
	await isolateChat(page);
	const cursor = new Date(Date.now() - 7 * 86400_000).toISOString();
	const calls: Array<string | null> = [];
	await page.route(`**/v1/bots/${bot.id}/status?**`, (route) => {
		const params = new URL(route.request().url()).searchParams;
		const before = params.get("before");
		calls.push(before);
		const activity = Array.from({ length: before ? 1 : 18 }, (_, i) => ({
			...{ kind: "question", botId: bot.id, conversationId: conversation.id },
			at: new Date((before ? Date.parse(cursor) : Date.now()) - 60000 * (i + 1)).toISOString(),
			title: before ? "上周的访谈" : `本周的访谈 ${i}`,
			id: before ? "end" : String(i),
		}));
		return route.fulfill({ json: { items: [], pending: [], activity, nextBefore: before ? null : cursor } });
	});
	await page.goto("/ai");
	await openBotStatus(page);
	await expect(page.getByText("本周的访谈 0", { exact: true })).toBeVisible();
	expect(calls).toEqual([null]);
	await page.getByText("本周的访谈 17", { exact: true }).scrollIntoViewIfNeeded();
	await expect(page.getByText("上周的访谈", { exact: true })).toHaveCount(1);
	await expect(page.getByText("本周的访谈 17", { exact: true })).toBeInViewport();
	expect(calls).toEqual([null, cursor]);
});

test("role settings save back to the list and reset only after confirmation", async ({ page }) => {
	await isolateChat(page);
	const writes: string[] = [];
	await page.route(`**/v1/bots/${bot.id}/soul`, (route) => {
		if (route.request().method() === "PUT") writes.push(route.request().postDataJSON().content);
		return route.fulfill({ json: { content: writes.at(-1) ?? null } });
	});
	await page.goto("/ai");
	const dialog = page.getByRole("dialog", { name: "助理状态", exact: true });
	const settings = dialog.getByRole("radio", { name: "设定" });
	const field = page.getByRole("textbox", { name: "我的偏好" });
	const row = dialog.getByRole("button", { name: "角色设定", exact: true });
	await openBotStatus(page);
	await settings.click();
	await row.click();
	await expect(field).toHaveValue("");
	await field.fill("先给结论");
	await page.getByRole("button", { name: "取消", exact: true }).click();
	await expect(field).toHaveValue("");
	expect(writes).toEqual([]);
	await field.fill("先给结论");
	await page.getByRole("button", { name: "保存", exact: true }).click();
	await expect.poll(() => writes).toEqual(["先给结论"]);
	await row.click();
	await expect(field).toHaveValue("先给结论");
	const reset = page.getByRole("button", { name: "恢复默认", exact: true });
	await reset.click();
	await expect(field).toHaveValue("");
	await page.getByRole("button", { name: "取消", exact: true }).click();
	await expect(field).toHaveValue("先给结论");
	expect(writes).toEqual(["先给结论"]);
	await reset.click();
	await page.getByRole("button", { name: "确认恢复默认" }).click();
	await expect.poll(() => writes).toEqual(["先给结论", ""]);
	await row.click();
	await expect(field).toHaveValue("");
	await expect(reset).toHaveCount(0);
	await page.getByRole("button", { name: "返回", exact: true }).click();
	await dialog.getByRole("button", { name: "基本资料", exact: true }).click();
	await expect(page.getByRole("textbox", { name: "名字", exact: true })).toHaveValue(bot.displayName);
});

async function openChoices(page: Page, length: number) {
	await isolateChat(page, { items: [] });
	const others = Array.from({ length }, (_, i) => ({
		...bot,
		id: `other-${i}`,
		handle: `helper${i}`,
		displayName: `助手${i}`,
		botRoleLabel: `调研 ${i}`,
		isDefault: false,
	}));
	const chats = others.map((b, i) => ({
		...conversation,
		id: `chat-${i}`,
		isPrimary: false,
		unreadCount: i === 0 ? 2 : 0,
		members: [person, b].map((m) => ({ ...m, memberId: m.id })),
	}));
	await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: [bot, ...others] } }));
	await page.route("**/v1/conversations", (r) => r.fulfill({ json: { items: [conversation, ...chats] } }));
	await page.goto("/ai");
	await openBotStatus(page);
}
test("the assistant sheet scrolls independently and retains the selected settings tab", async ({ page }) => {
	await openChoices(page, 12);
	const status = page.getByRole("dialog", { name: "助理状态" });
	const settings = status.getByRole("radio", { name: "设定" });
	await settings.click();
	const picker = status.getByRole("button", { name: "切换助理" });
	await expect(picker.locator("[data-bot-face]")).toHaveCount(2);
	await picker.click();
	const sheet = page.getByRole("dialog", { name: "切换助理" });
	await expect(sheet.locator("[data-list-row]")).toHaveCount(13);
	await expect(sheet.getByRole("button", { name: /助手0/ })).toContainText("2");
	await sheet.getByRole("button", { name: /助手11/ }).scrollIntoViewIfNeeded();
	await expect.poll(() => sheet.locator("[data-overlay-body]").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	await page.keyboard.press("Escape");
	await expect(sheet).toBeHidden();
	await expect(settings).toBeChecked();
	await picker.click();
	await expect(sheet).toBeVisible();
	await page.goBack();
	await expect(sheet).toBeHidden();
	await expect(settings).toBeChecked();
	await picker.click();
	await sheet.getByRole("button", { name: /助手5/ }).click();
	await expect(page).toHaveURL(/\/ai\/chat-5$/);
	await expect(status).toBeHidden();
	await openBotStatus(page);
	await expect(status.locator("[data-bot-duty]")).toHaveText("调研 5");
	await picker.click();
	await expect(sheet.locator("[aria-current=true]")).toContainText("助手5");
	await expect(sheet.locator("[aria-current=true]")).toContainText("调研 5");
	await sheet.getByRole("button", { name: new RegExp(bot.displayName) }).click();
	await expect(page).toHaveURL(/\/ai$/);
});

for (const desktop of [false, true])
	test.describe(desktop ? "desktop" : "phone", () => {
		if (desktop)
			test.use({
				isMobile: false,
				hasTouch: false,
				userAgent: devices["Desktop Chrome"].userAgent,
				viewport: { width: 1440, height: 875 },
			});
		test("switch, manage and create use the current assistant's chat as their origin", async ({ page }) => {
			await openChoices(page, 2);
			const picker = page.locator("[data-bot-choices]");
			const choices = page.getByRole("dialog", { name: "切换助理" });
			await picker.click();
			await expect(choices).toBeVisible();
			await page.goBack();
			await expect(choices).toBeHidden();
			await expect(picker).toBeVisible();
			await picker.click();
			await page.locator("[data-overlay-backdrop]").click({ position: { x: 4, y: 4 } });
			await expect(choices).toBeHidden();
			await picker.click();
			await choices.getByRole("button", { name: "管理助理" }).click();
			await expect(page).toHaveURL(/\/me\/bots$/);
			await expect(page.getByRole("button", { name: /助手1.*调研 1/ })).toBeVisible();
			await page.getByRole("button", { name: desktop ? "关闭" : "返回", exact: true }).click();
			await expect(page).toHaveURL(/\/ai$/);
			await expect(picker).toBeVisible();
			await picker.click();
			await choices.getByRole("button", { name: "创建助理" }).click();
			const field = page.getByRole("textbox", { name: "名字", exact: true });
			await expect(field).toBeVisible();
			await page.goBack();
			await expect(field).toBeHidden();
			await expect(choices).toBeHidden();
			await expect(page).toHaveURL(/\/ai$/);
			await openBotStatus(page);
			await picker.click();
			await choices.getByRole("button", { name: /助手0/ }).click();
			await expect(page).toHaveURL(/\/ai\/chat-0$/);
		});
	});

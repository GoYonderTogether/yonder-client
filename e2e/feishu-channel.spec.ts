import { devices, expect, type Page, test } from "@playwright/test";
import { bot, isolateChat, message } from "./chat-fixture.ts";

const backFrom = (page: Page, path: string) =>
	page.locator(`[data-page-layer="${path}"]`).getByRole("button", { name: "返回", exact: true });

test("settings and a Bot message render the shared Feishu authorization card", async ({ page }, info) => {
	const id = "authorization-review";
	const sample = { ...message("channel-01", "Feishu"), channelAttemptId: id };
	await isolateChat(page, { items: [sample] });
	const attempt = {
		id,
		botId: "chat-bot",
		state: "awaiting",
		connectionId: null,
		expiresAt: new Date(Date.now() + 120_000).toISOString(),
		link: {
			url: "https://accounts.feishu.cn/page/launcher?preview=1",
			expiresAt: new Date(Date.now() + 120_000).toISOString(),
		},
	};
	let starts = 0;
	await page.route("**/v1/channels", (route) => route.fulfill({ json: { available: true, items: [] } }));
	await page.route("**/v1/channels/attempts", (route) => {
		expect(route.request().postDataJSON()).toEqual({ botId: "chat-bot" });
		starts++;
		return route.fulfill({ json: { ...attempt, link: null } });
	});
	await page.route(`**/v1/channels/attempts/${id}`, (route) =>
		route.fulfill({
			json: route.request().method() === "DELETE" ? { ...attempt, state: "cancelled", link: null } : attempt,
		}),
	);
	await page.goto("/me/channels");
	await page.getByRole("button", { name: "飞书 连接", exact: true }).click();
	await expect(page).toHaveURL(/\/me\/channels\/feishu\?bot=chat-bot$/);
	const connect = page.getByRole("button", { name: "连接飞书" });
	await expect(connect).toBeVisible();
	expect(starts).toBe(0);
	await connect.click();
	await expect(page.getByRole("link", { name: "去飞书授权" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("feishu-settings.png") });
	expect(starts).toBe(1);
	await page.goto("/messages/main");
	await expect(page.getByRole("link", { name: "去飞书授权" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("feishu-message.png") });
	expect(starts).toBe(1);
	await page.getByRole("button", { name: "取消", exact: true }).click();
	await expect(page.getByRole("link", { name: "去飞书授权" })).toHaveCount(0);
	await expect(page.getByText("授权已取消")).toBeVisible();
});

for (const mobile of [true, false]) {
	test.describe(mobile ? "phone" : "desktop", () => {
		const phone = devices["iPhone 15"];
		if (mobile) test.use({ viewport: phone.viewport, userAgent: phone.userAgent, isMobile: true, hasTouch: true });
		test("only inbound owner messages have a Feishu badge", async ({ page }, info) => {
			await isolateChat(page, {
				items: [
					{ ...message("owner-01", "明天的会议\n几点开始？", true), channelSource: "feishu" },
					{ ...message("owner-02", "还有别的安排吗", true), channelSource: "wechat" },
					{ ...message("reply-02", "十点开始"), channelSource: "feishu" },
					message("owner-03", "收到", true),
				],
			});
			await page.goto("/ai");
			const badge = page.getByRole("img", { name: "来自飞书" });
			await expect(badge).toHaveCount(1);
			const wechat = page.getByRole("img", { name: "来自微信 iLink" });
			await expect(wechat).toHaveCount(1);
			await expect(page.locator(".message-bubble-outgoing").filter({ has: badge })).toContainText("明天的会议");
			await expect(page.locator(".message-bubble-outgoing").filter({ has: wechat })).toContainText("还有别的安排吗");
			for (const icon of [badge, wechat]) {
				await expect(icon).toHaveCSS("position", "absolute");
				const bounds = await icon.evaluate((element) => {
					const bubble = element.closest(".message-bubble");
					if (!bubble) throw new Error("Missing message bubble");
					const box = bubble.getBoundingClientRect();
					const mark = element.getBoundingClientRect();
					return {
						x: mark.left - box.left,
						y: mark.top - box.top,
						inside: mark.top >= box.top && mark.bottom < box.bottom,
						clear: mark.right < box.left + Number.parseFloat(getComputedStyle(bubble).paddingLeft),
					};
				});
				expect(Math.abs(bounds.x)).toBeLessThan(1);
				expect(Math.abs(bounds.y)).toBeLessThan(1);
				expect(bounds.inside && bounds.clear).toBe(true);
			}
			await page.screenshot({ path: info.outputPath("feishu-owner-badge.png") });
		});
		test("the owner can find, read and control Feishu chats in the selected Bot", async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			const connection = {
				id: "feishu-qa",
				botId: bot.id,
				brand: "feishu",
				name: "飞书 QA",
				enabled: true,
				status: "connected",
				credentialState: "valid",
				allowExternalDm: true,
				allowGroups: true,
				missingPermissions: [],
			};
			await page.route("**/v1/channels", (route) => route.fulfill({ json: { available: true, items: [connection] } }));
			const avatar = "https://avatar.feishucdn.com/isolated-avatar.svg";
			const broken = "https://img.larksuitecdn.com/missing-avatar.svg";
			let closed = false;
			const stamp = new Date().toISOString();
			const base = { state: "open", expiresAt: null, lastMessageAt: stamp };
			await page.route("**/v1/channels/feishu-qa/conversations", (route) =>
				route.fulfill({
					json: {
						items: [
							{
								...base,
								id: "group",
								state: closed ? "closed" : "open",
								kind: "group",
								title: `产品协作群${"MobileProductionLaunch".repeat(4)}`,
								avatarUrl: avatar,
								lastMessage: "周会改期",
							},
							{ ...base, id: "other_A7B8C9", kind: "group" },
							{ ...base, id: "direct", kind: "direct", title: "林宇", avatarUrl: broken },
						],
					},
				}),
			);
			const external = { id: "incoming", sender: "external", name: "林宇", createdAt: stamp, text: "群内文字" };
			const reply = { id: "reply", sender: "bot", name: null, createdAt: stamp, text: "周会改期", delivery: "sent" };
			const history = Array.from({ length: 18 }, (_, i) => ({
				...external,
				id: `message-${i}`,
				text: `群内文字 ${i}`,
			}));
			await page.route("**/v1/channel-conversations/group/messages*", (route) => {
				const earlier = new URL(route.request().url()).searchParams.get("before");
				return route.fulfill({
					json:
						earlier === "cursor/1"
							? { before: null, items: [{ ...external, id: "older", text: "更早的文字" }] }
							: { before: "cursor/1", items: [...history, reply] },
				});
			});
			await page.route("**/v1/channel-conversations/direct/messages", (route) =>
				route.fulfill({
					json: {
						before: null,
						items: [
							{ ...reply, delivery: undefined },
							{ ...reply, id: "failed", text: "未发出", delivery: "failed" },
						],
					},
				}),
			);
			await page.route("**/v1/channel-conversations/group", (route) => {
				expect(route.request().postDataJSON()).toEqual({ action: "close" });
				closed = true;
				return route.fulfill({ json: { ok: true } });
			});
			await page.goto("/me/channels?bot=chat-bot");
			await page.getByRole("button", { name: "飞书 飞书 QA", exact: true }).click();
			await expect(page).toHaveURL(/\/me\/channels\/feishu\?bot=chat-bot$/);
			await expect(page.getByRole("switch")).toHaveCount(1);
			await page.route(broken, (route) => route.fulfill({ status: 404 }));
			await page.route(avatar, (route) =>
				route.fulfill({
					contentType: "image/svg+xml",
					body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><circle cx="25" cy="25" r="24" fill="orange"/></svg>',
				}),
			);
			await page.getByRole("button", { name: "会话记录", exact: true }).click();
			await expect(page).toHaveURL(/\/me\/channels\/feishu\/external\?bot=chat-bot$/);
			const search = page.getByRole("searchbox", { name: /搜索名称/ });
			const group = page.getByRole("button", { name: /产品协作群/ });
			const fallback = page.getByRole("button", { name: /群聊.*A7B8C9/ });
			await expect(fallback).toBeVisible();
			await expect(group.locator("time")).toHaveText(/^\d{2}:\d{2}$/);
			await expect(group.locator("img")).toHaveAttribute("src", avatar);
			await expect(group.locator("img")).toHaveJSProperty("naturalWidth", 50);
			await expect(group.locator("[data-avatar-fallback]")).toHaveCount(0);
			const direct = page.getByRole("button", { name: /林宇/ });
			await expect(direct.locator("img")).toHaveJSProperty("complete", true);
			await expect(direct.locator("img")).toHaveJSProperty("naturalWidth", 0);
			await expect(direct.locator("[data-avatar-fallback]")).toHaveText("林");
			await expect(page.getByRole("list", { name: "会话记录" }).getByRole("button")).toHaveCount(3);
			await search.fill("MobileProductionLaunch");
			await expect(group).toBeVisible();
			await expect(fallback).toBeHidden();
			await expect(page.getByRole("list", { name: "会话记录" })).toHaveJSProperty(
				"scrollWidth",
				await page.getByRole("list", { name: "会话记录" }).evaluate((el) => el.clientWidth),
			);
			await search.fill("改期");
			await expect(fallback).toBeHidden();
			await group.click();
			const log = page.getByRole("region", { name: "只读会话" });
			await expect(log.getByRole("article")).toHaveCount(history.length + 1);
			await expect(log.getByRole("article").last()).toBeInViewport();
			await expect(log.getByRole("article").first()).not.toBeInViewport();
			await expect(log.locator("time").first()).toHaveAttribute("datetime", stamp);
			await expect(log.getByRole("article").last()).toContainText("Bot");
			await expect(log).toContainText("已发送");
			await expect(page.getByRole("textbox")).toHaveCount(0);
			await log.getByRole("button", { name: "更早的消息" }).click();
			await expect(log.getByRole("article").first()).toContainText("更早的文字");
			await expect(log.getByRole("article")).toHaveCount(history.length + 2);
			await expect(log.getByRole("article").first()).toBeInViewport();
			await expect(log.getByRole("article").last()).not.toBeInViewport();
			await page.getByRole("button", { name: "会话权限" }).click();
			await page.getByRole("menuitem", { name: "关闭会话" }).click();
			await expect(page.getByText("已关闭", { exact: true })).toBeVisible();
			await expect(log).toContainText("群内文字");
			await page.screenshot({ path: info.outputPath("feishu-read-only-closed.png") });
			await backFrom(page, "/me/channels/feishu/external/group").click();
			await expect(log).toHaveCount(0);
			await expect(search).toHaveValue("改期");
			await search.fill("");
			await page.getByRole("button", { name: /林宇/ }).click();
			await expect(log).toContainText("发送状态未知");
			await expect(log).toContainText("发送失败");
			await expect(log).not.toContainText("群内文字");
			await backFrom(page, "/me/channels/feishu/external/direct").click();
			await backFrom(page, "/me/channels/feishu/external").click();
			await expect(page).toHaveURL(/\/me\/channels\/feishu\?bot=chat-bot$/);
			await expect(page.getByRole("switch", { name: "启用此连接" })).toBeChecked();
			await backFrom(page, "/me/channels/feishu").click();
			await expect(page).toHaveURL(/\/me\/channels\?bot=chat-bot$/);
			await expect(page.locator('[data-page-layer="/me/channels"]').getByRole("switch")).toHaveCount(0);
			await page.goto("/me/channels/external?bot=chat-bot");
			await expect(group).toBeVisible();
			await backFrom(page, "/me/channels/external").click();
			await expect(page).toHaveURL(/\/me\/channels\/feishu\?bot=chat-bot$/);
		});
	});
}

test.describe("phone authorization", () => {
	const phone = devices["iPhone 15"];
	test.use({ viewport: phone.viewport, userAgent: phone.userAgent, isMobile: true, hasTouch: true });
	test("iLink displays a QR only after explicit test authorization starts and QQ stays unavailable", async ({
		page,
	}, info) => {
		await isolateChat(page, { items: [] });
		await page.route("**/v1/channels", (route) =>
			route.fulfill({ json: { available: true, wechatAvailable: true, items: [] } }),
		);
		const expiresAt = new Date(Date.now() + 60_000).toISOString();
		const attempt = {
			provider: "wechat",
			id: "ilink-test",
			botId: "chat-bot",
			state: "awaiting",
			connectionId: null,
			expiresAt,
		};
		let started = false;
		await page.route("**/v1/channels/attempts", (route) => {
			expect(route.request().postDataJSON()).toEqual({ botId: "chat-bot", provider: "wechat" });
			started = true;
			return route.fulfill({ json: { ...attempt, link: null } });
		});
		await page.route("**/v1/channels/attempts/ilink-test", (route) =>
			route.fulfill({
				json:
					route.request().method() === "DELETE"
						? { ...attempt, state: "cancelled", link: null }
						: { ...attempt, link: { url: "weixin://dl/isolated-preview", expiresAt } },
			}),
		);
		await page.goto("/me/channels");
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.getByRole("button", { name: "QQ 暂不可用", exact: true }).click();
		await expect(page.getByText(/QQ 暂不可用/)).toBeVisible();
		await expect(page.getByRole("button", { name: /连接 QQ/ })).toHaveCount(0);
		await backFrom(page, "/me/channels/qq").click();
		await page.getByRole("button", { name: "微信 iLink 连接", exact: true }).click();
		await expect(page).toHaveURL(/\/me\/channels\/wechat\?bot=chat-bot$/);
		const start = page.getByRole("button", { name: "连接微信 iLink" });
		await expect(start).toBeVisible();
		expect(started).toBe(false);
		await start.click();
		const qr = page.getByRole("img", { name: "用微信扫码授权" });
		await expect(qr).toBeVisible();
		await page.screenshot({ path: info.outputPath("channels-connect-mobile.png") });
		await page.getByRole("button", { name: "取消", exact: true }).click();
		await expect(qr).toHaveCount(0);
		await expect(page.getByRole("button", { name: "重试", exact: true })).toBeVisible();
		await backFrom(page, "/me/channels/wechat").click();
		await expect(page).toHaveURL(/\/me\/channels$/);
	});
});

for (const layout of ["desktop", "narrow", "mobile"] as const) {
	test.describe(layout, () => {
		const phone = devices["iPhone 15"];
		test.use(
			layout === "mobile"
				? { viewport: phone.viewport, userAgent: phone.userAgent, isMobile: true, hasTouch: true }
				: { viewport: { width: layout === "narrow" ? 766 : 1280, height: 900 } },
		);

		test("the Bot selector scrolls to a preselection, supports keyboard selection and switches channels", async ({
			page,
		}, info) => {
			await isolateChat(page, { items: [] });
			await page.emulateMedia({ reducedMotion: "reduce" });
			const bots = (
				[
					[bot.id, "栗子", "日程与提醒", "1"],
					["songguo", "松果", "客户与来访", "2"],
					["qinghe", "青禾", "研究与整理", "3"],
					["xiaoman", "小满", "内容与写作", "4"],
				] as const
			).map(([id, displayName, botRoleLabel, avatarColor]) => ({
				...bot,
				id,
				displayName,
				botRoleLabel,
				avatarColor,
				handle: id,
				isDefault: id === bot.id,
			}));
			await page.route("**/v1/contacts", (route) => route.fulfill({ json: { items: bots } }));
			await page.route("**/v1/channels", (route) =>
				route.fulfill({
					json: {
						available: true,
						wechatAvailable: true,
						items: [
							{
								id: "feishu-songguo",
								botId: "songguo",
								provider: "feishu",
								name: "松果接待台",
								enabled: true,
								status: "connected",
								credentialState: "valid",
								allowExternalDm: true,
								allowGroups: false,
								missingPermissions: [],
							},
							{
								id: "wechat-qinghe",
								botId: "qinghe",
								provider: "wechat",
								name: "青禾个人微信",
								enabled: false,
								status: "offline",
								credentialState: "valid",
								allowExternalDm: true,
								allowGroups: false,
								missingPermissions: [],
							},
						],
					},
				}),
			);
			await page.goto("/me/channels?bot=xiaoman");
			const group = page.getByRole("group", { name: "选择 Bot" });
			const last = group.getByRole("radio", { name: "小满", exact: true });
			await expect(last).toBeChecked();
			await expect(last).toBeInViewport({ ratio: 0.98 });
			await expect(group.getByRole("radio", { name: "栗子", exact: true })).not.toBeInViewport({ ratio: 0.98 });
			await expect(page.getByRole("button", { name: "飞书 连接", exact: true })).toBeVisible();
			await expect(page.getByRole("heading", { name: "已连接", exact: true })).toHaveCount(0);
			await last.focus();
			await page.keyboard.press("ArrowLeft");
			await expect(page).toHaveURL(/\?bot=qinghe$/);
			await expect(page.getByRole("heading", { name: "已连接", exact: true })).toBeVisible();
			await expect(page.getByRole("button", { name: "微信 iLink 青禾个人微信 已暂停", exact: true })).toBeVisible();
			await page.keyboard.press("ArrowLeft");
			const selected = group.getByRole("radio", { name: "松果", exact: true });
			await expect(selected).toBeChecked();
			await expect(selected).toHaveAccessibleDescription("客户与来访");
			await expect(page).toHaveURL(/\?bot=songguo$/);
			const feishu = page.getByRole("button", { name: "飞书 松果接待台", exact: true });
			await expect(feishu).toBeVisible();
			await expect(page.getByRole("heading", { name: "未连接", exact: true })).toBeVisible();
			await expect(page.getByRole("switch")).toHaveCount(0);
			await page.reload();
			await expect(selected).toBeChecked();
			await expect(feishu).toBeVisible();
			await selected.click();
			await page.evaluate(async () => await document.fonts.ready);
			await page.screenshot({ path: info.outputPath(`channels-list-${layout}.png`) });
			await feishu.click();
			await expect(page).toHaveURL(/\/me\/channels\/feishu\?bot=songguo$/);
			await expect(page.getByRole("switch", { name: "启用此连接", exact: true })).toBeChecked();
			await expect(page.getByRole("button", { name: "会话记录", exact: true })).toBeVisible();
			await expect(page.getByRole("button", { name: "解除连接", exact: true })).toBeVisible();
			if (layout === "mobile") await page.screenshot({ path: info.outputPath("channels-settings-mobile.png") });
			await page.reload();
			await backFrom(page, "/me/channels/feishu").click();
			await expect(page).toHaveURL(/\/me\/channels\?bot=songguo$/);
			await expect(selected).toBeChecked();
			await expect(feishu).toBeVisible();
		});
	});
}

test("dragging the channel Bot picker scrolls without switching Bots, then clicking selects", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await isolateChat(page);
	const others = ["绘画", "旅行", "健身"].map((displayName, i) => ({
		...bot,
		displayName,
		id: `bot-${i}`,
		handle: `bot${i}`,
		isDefault: false,
	}));
	await page.route("**/v1/contacts", (r) => r.fulfill({ json: { items: [bot, ...others] } }));
	await page.route("**/v1/channels", (r) => r.fulfill({ json: { available: true, items: [] } }));
	await page.goto("/me/channels");
	const target = page.getByRole("radio", { name: "绘画" });
	await expect(target).toBeVisible();
	// Measure after the settings sheet has stopped moving.
	await target.hover({ trial: true });
	const box = await target.boundingBox();
	if (!box) throw Error("Missing Bot option");
	const x = box.x + box.width / 2,
		y = box.y + box.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x - 100, y, { steps: 8 });
	await page.mouse.up();
	await expect.poll(async () => (await target.boundingBox())?.x).toBeLessThan(box.x - 80);
	await expect(target).not.toBeChecked();
	await target.click();
	await expect(target).toBeChecked();
});

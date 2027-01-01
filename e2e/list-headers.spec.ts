import { devices, expect, type Page, test } from "@playwright/test";
import { quota } from "./fixtures/quota.ts";
import { expectSolidSurface } from "./fixtures/surface.ts";

async function isolate(page: Page) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => localStorage.setItem("yonder.locale", "zh-CN"));
	const member = {
		id: "settings-person",
		kind: "person",
		handle: "settingstest",
		displayName: "设置检查",
		avatarUrl: null,
		bio: null,
		ownerId: null,
		isDefault: false,
		createdAt: "2026-11-15T00:00:00Z",
		version: 1,
	};
	const bot = {
		...member,
		id: "settings-bot",
		kind: "bot",
		handle: "settingsbot",
		displayName: "Bot",
		ownerId: "settings-person",
		isDefault: true,
	};
	// The AI home draws its Bot switcher and composer for the account's primary chat.
	const conversation = {
		id: "settings-primary",
		kind: "direct",
		isPrimary: true,
		title: null,
		members: [member, bot].map(({ id, kind, handle, displayName, avatarUrl }) => ({
			memberId: id,
			kind,
			handle,
			displayName,
			avatarUrl,
		})),
		lastMessageAt: null,
		unreadCount: 0,
		pinned: true,
		muted: false,
		version: 1,
	};
	await page.route("**/v1/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		const json =
			path === "/v1/auth/refresh"
				? { accessToken: "isolated-settings-test" }
				: path === "/v1/me"
					? { member, bot, hasPassword: true, signInMethods: [], settings: { locale: "zh-CN", theme: "light" } }
					: path === "/v1/conversations"
						? { items: [conversation] }
						: path === `/v1/conversations/${conversation.id}/messages`
							? { items: [], hasMore: false, nextCursor: null }
							: path === "/v1/providers"
								? {
										items: [],
										platformModels: [
											{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true },
											{ id: "mdl-deepseek", name: "DeepSeek-V4.1-Flash-1017", enabled: true, isDefault: false },
										],
									}
								: path === "/v1/quota"
									? quota
									: path === "/v1/watches"
										? { connectors: [], schedules: [], goals: [] }
										: path === "/v1/health"
											? { ok: true, version: "isolated-settings-test" }
											: { items: [], hasMore: false, nextCursor: null };
		await route.fulfill({ json });
	});
	await page.routeWebSocket("**/v1/realtime*", (socket) => socket.onMessage(() => undefined));
}

for (const width of [1280, 820, 390]) {
	test(`four tabs with ongoing and ended follow-ups at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await isolate(page);
		await page.goto("/tasks");
		const header = page
			.locator("[data-frame-header]")
			.filter({ has: page.getByRole("radiogroup", { name: "跟进", exact: true }) });
		await header.getByRole("radio", { name: "已结束" }).click();
		await expect(page.getByText("暂无已结束的跟进")).toBeVisible();
		await expect(page.getByRole("button", { name: "管理连接器" })).toHaveCount(0);
		await header.getByRole("radio", { name: "跟进中" }).click();
		await expect(header.getByRole("radio", { name: "跟进中" })).toBeChecked();
		const plus = header.getByRole("button", { name: "新建", exact: true });
		await expect(plus).toBeVisible();
		await plus.click();
		await expect(page.getByRole("menu")).toHaveCount(0);
		await expect(page.getByRole("textbox", { name: "和 Bot 说…" })).toHaveValue("帮我安排一个定时任务：");
		// On a narrow desktop the draft replaces the list until the detail panel closes.
		if (width < 1280) {
			await page
				.getByRole("complementary", { name: "详情" })
				.getByRole("button", { name: "返回", exact: true })
				.click();
		}
		await page.getByRole("button", { name: "管理连接器" }).click();
		await expect(page).toHaveURL(/\/me\/connectors$/);
		await page.goto("/memory");
		const recordTabs = page.getByRole("radiogroup", { name: "记录" });
		await expect(recordTabs.getByRole("radio", { name: "重点" })).toBeChecked();
		await expect(page.getByRole("button", { name: "搜索记录、文件或地点" })).toBeVisible();
		await recordTabs.getByRole("radio", { name: "全部记录" }).click();
		const views = page.getByRole("navigation", { name: "浏览方式" });
		await expect(views).toHaveCount(1);
		await expect(views.getByRole("button")).toHaveCount(5);
		await expect(page.locator(".recall-sidebar")).toHaveCount(width === 1280 ? 1 : 0);
		await views.getByRole("button", { name: "相册" }).click();
		await expect(views.getByRole("button", { name: "相册" })).toHaveAttribute("aria-current", "page");
		await expect(page).toHaveURL(/mode=media/);
		await views.getByRole("button", { name: "主题" }).click();
		await expect(views.getByRole("button", { name: "主题" })).toHaveAttribute("aria-current", "page");
		await expect(page.locator('a[href="/memory/timeline"]')).toHaveCount(0);
		await page.goto("/memory/timeline");
		await expect(page).toHaveURL(/\/memory\/timeline$/);
		const memoryHeader = page.locator("[data-frame-header]");
		if (width === 1280) {
			await expect(memoryHeader.getByRole("heading", { name: "文件", exact: true })).toBeVisible();
			await expect(page.getByRole("complementary").getByRole("button", { name: "时间线", exact: true })).toBeVisible();
			await expect(page.getByRole("main").locator("[data-shell-topbar] .memory-modes")).toBeVisible();
		} else {
			await expect(memoryHeader.getByRole("button", { name: "返回", exact: true })).toBeVisible();
		}
		const modes = page.locator(".memory-modes");
		await expect(modes.getByRole("button", { name: "时间线" })).toHaveAttribute("aria-current", "page");
		await expect(modes.getByRole("button", { name: "人生主线" })).toBeVisible();
		await expect(page.getByText("尚未总结", { exact: true })).toBeVisible();
		await page.goto("/ideas");
		await expect(page).toHaveURL(/\/ai$/);
		const rail = page.getByRole("navigation", { name: "主导航" });
		await expect(rail.locator("ul button")).toHaveText(["聊天", "记录", "跟进", "联系人"]);
		await expect(rail.getByRole("button", { name: "聊天", exact: true })).toHaveAttribute("aria-current", "page");
		await expect(page.getByRole("button", { name: "助理状态", exact: true })).toBeVisible();
	});
}

test.describe("phone header", () => {
	const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
	test.use(phone);
	test("keeps compact tag controls reachable and retains used tags", async ({ page }) => {
		await isolate(page);
		const long = "每周和家人一起去过的公园与咖啡馆";
		await page.route("**/v1/memory/record-tags", (route) =>
			route.fulfill({
				json: {
					items: ["猫咪", "灵感", "生活", "旅行", long, "散步"].map((name) => ({ name, pinned: false, count: 1 })),
				},
			}),
		);
		await page.route("**/v1/memory/personal-records**", (route) => {
			const tag = new URL(route.request().url()).searchParams.get("tag");
			const items = ["疫苗时间表", "旅行攻略", "午后散步"].map((title, i) => ({
				id: `note:${i}`,
				title,
				text: title,
				kind: "note",
				saved: true,
				pinned: i < 2,
				attachments: [],
				at: new Date().toISOString(),
				tags: i === 2 ? ["散步", long] : [],
			}));
			return route.fulfill({
				json: { items: items.filter((item) => !tag || item.tags.includes(tag)), nextCursor: null },
			});
		});
		await page.goto("/memory");
		const bar = page.locator(".record-quick-tags");
		const all = bar.getByRole("link", { name: "全部", exact: true });
		const manage = bar.getByRole("button", { name: "全部标签" });
		await expect(all).toHaveAttribute("aria-current", "page");
		const pins = page.locator(".record-pin");
		await expect(pins).toHaveCount(2);
		await expect(pins.getByText("疫苗时间表", { exact: true })).toBeVisible();
		await expect(pins.getByText("旅行攻略", { exact: true })).toBeVisible();
		await manage.tap();
		await page.getByRole("button", { name: long, exact: true }).tap();
		const current = bar.getByRole("link", { name: long });
		await expect(current).toHaveAttribute("aria-current", "page");
		await expect(current).toBeInViewport({ ratio: 0.98 });
		await expect(all).toBeInViewport({ ratio: 1 });
		await expect(manage).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole("region", { name: "记录", exact: true }).locator(".record-tag-heading")).toHaveCount(0);
		await manage.tap();
		await page.getByRole("button", { name: "散步", exact: true }).tap();
		await expect(bar.getByRole("link", { name: "散步" })).toHaveAttribute("aria-current", "page");
		await all.tap();
		await expect(bar.getByText("散步")).toHaveCount(1);
		await expect(all).toHaveAttribute("aria-current", "page");
		await expect(pins).toHaveCount(2);
	});

	test("shows settings on AI and centered page switchers on Follow-ups and Records", async ({ page }, info) => {
		await isolate(page);
		await page.goto("/ai");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const conversationHeader = page.locator("[data-conversation-header]");
		await expect(conversationHeader.getByRole("button", { name: "设置", exact: true })).toBeVisible();
		// The Bot identity is the chat's own header, not a top bar of the phone's.
		await expect(conversationHeader.locator("[data-chat-agent-name]")).toHaveText("Bot");
		await expect(conversationHeader.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", "Bot");
		await expect(conversationHeader.locator("[data-avatar-fallback]")).toBeVisible();
		await page.screenshot({ path: info.outputPath("phone-messages-header.png") });
		await conversationHeader.getByRole("button", { name: "设置", exact: true }).click();
		const me = page.getByRole("dialog", { name: "我", exact: true });
		await expect(me.getByText("设置检查", { exact: true })).toBeVisible();
		await expect(me.getByRole("button", { name: "我的 AI 助理", exact: true })).toBeVisible();
		await expect(page.locator("[data-phone-sidebar]")).toHaveCount(0);
		await me.getByRole("button", { name: "关闭", exact: true }).tap();
		await expect(me).toHaveCount(0);
		for (const [path, label, screenshot] of [
			["/tasks", "跟进", "phone-tasks-header.png"],
			["/memory", "记录", "phone-memory-header.png"],
		]) {
			await page.goto(path);
			const isMemory = path === "/memory";
			const heading = page.getByRole("radiogroup", { name: label, exact: true });
			const topBar = page.locator("[data-shell-topbar]").filter({ has: heading });
			await expect(heading).toBeVisible();
			await expect(topBar.getByText("设置检查", { exact: true })).toHaveCount(0);
			await expect(topBar.getByRole("button")).toHaveCount(1);
			if (isMemory) {
				await expect(heading.getByRole("radio", { name: "全部记录" })).toBeVisible();
				await expect(topBar.getByRole("button", { name: "搜索记录、文件或地点" })).toBeVisible();
			}
			for (const button of await topBar.locator("button:not(.record-tabs button)").all()) {
				await expect(button).toHaveCSS("border-radius", "9999px");
				await expectSolidSurface(button);
				await button.tap({ trial: true });
			}
			const [bar, title] = await Promise.all([topBar.boundingBox(), heading.boundingBox()]);
			if (!bar || !title) throw new Error("Expected the phone title row");
			expect(title.x + title.width / 2).toBeCloseTo(bar.x + bar.width / 2, 0);
			await page.screenshot({ path: info.outputPath(screenshot) });
			await expect(
				page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: label, exact: true }),
			).toHaveAttribute("aria-current", "page");
		}
	});

	test("opens the schedule draft directly from the watch header", async ({ page }) => {
		await isolate(page);
		await page.goto("/tasks");
		await expect(page.locator('[data-layout-mode="mobile"]')).toBeVisible();
		const header = page
			.locator("[data-frame-header]")
			.filter({ has: page.getByRole("radiogroup", { name: "跟进", exact: true }) });
		await expect(header.getByRole("button", { name: "新建", exact: true })).toBeVisible();
		await expect(header.getByRole("radio", { name: "跟进中" })).toBeChecked();
		await header.getByRole("button", { name: "新建", exact: true }).click();
		await expect(page.getByRole("menu")).toHaveCount(0);
		// The phone previews the sentence in the main Bot's tall sheet; nothing is sent.
		const drawer = page.getByRole("dialog", { name: "Bot", exact: true });
		await expect(drawer).toBeVisible();
		await expect(drawer.getByRole("textbox", { name: "和 Bot 说…" })).toHaveValue("帮我安排一个定时任务：");
	});
});

test("recall keeps its active mode when the desktop list is folded", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 900 });
	await isolate(page);
	await page.goto("/memory?view=recall&mode=files&type=media");
	const views = page.getByRole("navigation", { name: "浏览方式" });
	await expect(views.getByRole("button", { name: "相册" })).toHaveAttribute("aria-current", "page");
	await page.getByRole("button", { name: "收起列表", exact: true }).click();
	await expect(page.locator(".recall-modes")).toBeVisible();
	await expect(views).toHaveCount(1);
	await views.getByRole("button", { name: "文件" }).click();
	await expect(page).toHaveURL(/view=recall&mode=files$/);
	await page.locator("[data-restore-workspace-list]").click();
	await expect(page.locator(".recall-sidebar")).toBeVisible();
	await expect(views.getByRole("button", { name: "文件" })).toHaveAttribute("aria-current", "page");
});

test("record tags filter saved notes, show automatic counts and seed removable tags on new notes", async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 840 });
	await isolate(page);
	const note = (title: string, tags: string[], pinned = false) => ({
		id: `note:${title}`,
		kind: "note",
		title,
		text: title,
		tags,
		at: new Date().toISOString(),
		saved: true,
		pinned,
		attachments: [],
	});
	const items = [note("旅行攻略", [], true), note("新猫窝", ["猫咪"]), note("读书清单", ["读书"])];
	const created = new Set<string>();
	const pins = new Set<string>();
	await page.route("**/v1/memory/record-tags", (route) => {
		const request = route.request();
		if (request.method() === "POST") {
			const { name, action } = request.postDataJSON();
			if (action === "create") created.add(name);
			if (action === "forget") created.delete(name);
			if (action === "pin") pins.add(name);
			if (action === "unpin") pins.delete(name);
			return route.fulfill({ json: { ok: true } });
		}
		const names = new Set([...pins, ...created, ...items.flatMap((item) => item.tags)]);
		return route.fulfill({
			json: {
				items: [...names].map((name) => ({
					name,
					count: items.filter((r) => r.tags.includes(name)).length,
					pinned: pins.has(name),
				})),
			},
		});
	});
	await page.route("**/v1/memory/personal-records**", async (route) => {
		const request = route.request();
		if (request.method() === "POST") {
			const { text, tags } = request.postDataJSON();
			items.unshift(note(text, tags));
			return route.fulfill({ json: items[0] });
		}
		const params = new URL(request.url()).searchParams;
		const tag = params.get("tag");
		const rows = items.filter((r) => !tag || r.tags.includes(tag));
		return route.fulfill({ json: { items: params.get("view") === "home" ? rows : [], nextCursor: null } });
	});
	await page.goto("/memory");
	const nav = page.locator(".record-nav");
	await expect(nav.getByText("旅行攻略")).toBeVisible();
	await expect(nav.getByText("新猫窝")).toHaveCount(0);
	await expect(page.locator(".record-feed")).not.toContainText("旅行攻略");
	await expect(nav.getByRole("link", { name: "猫咪" })).toContainText("1");
	await expect(nav.getByText("查看全部标签")).toHaveCount(0);
	await page.locator(".record-feed").getByText("#猫咪", { exact: true }).click();
	await expect(nav.getByRole("link", { name: "猫咪" })).toHaveAttribute("aria-current", "page");
	const feed = page.getByRole("region", { name: "记录", exact: true }).locator(".record-feed");
	await expect(feed).toContainText("新猫窝");
	await expect(feed).not.toContainText("读书清单");
	await expect(page.locator(".record-tag-heading")).toHaveCount(0);
	await expect(feed.locator(".record-meta")).toHaveCount(0);
	await nav.getByRole("link", { name: "全部重点" }).click();
	await expect(feed.getByText("#猫咪")).toBeVisible();
	await page.reload();
	await expect(nav.getByRole("link", { name: "猫咪" })).toBeVisible();
	await nav.getByRole("link", { name: "猫咪" }).click();
	for (const remove of [false, true]) {
		await page.locator(".composer-record-new").click();
		const chip = page.getByRole("button", { name: "移除标签「猫咪」" });
		await expect(chip).toBeVisible();
		if (remove) await chip.click();
		const text = remove ? "无标签随记" : "今天的猫";
		await page.getByPlaceholder("想记点什么？").fill(text);
		await page.getByRole("button", { name: "保存", exact: true }).click();
		await expect(feed).toContainText(text);
		expect(items[0]?.tags).toEqual(remove ? [] : ["猫咪"]);
		await expect(nav.locator("a[aria-current]")).toContainText(remove ? "全部重点" : "猫咪");
	}
	await nav.getByRole("button", { name: "添加标签" }).click();
	await page.getByRole("button", { name: "置顶「读书」", exact: true }).click();
	await expect(page.getByRole("button", { name: "取消置顶「读书」" })).toBeVisible();
	await expect(nav.locator(".record-sidebar-tags a").first()).toContainText("读书");
	await page.getByPlaceholder("搜索或新建标签").fill("灵感");
	await page.getByText("新建「灵感」").click();
	await expect(nav.locator("a[aria-current]")).toContainText("灵感");
	await page.setViewportSize({ width: 390, height: 820 });
	const bar = page.locator(".record-quick-tags");
	await expect(bar.getByRole("link", { name: "灵感" })).toHaveAttribute("aria-current", "page");
	await expect(page.getByRole("region", { name: "记录", exact: true }).locator(".record-tag-heading")).toHaveCount(0);
	await bar.getByRole("button", { name: "全部标签" }).click();
	await page.getByRole("button", { name: "移除空标签「灵感」" }).click();
	await bar.getByRole("link", { name: "猫咪" }).click();
	await expect(page.locator(".record-quick-tags")).not.toContainText("灵感");
	await expect(feed).toContainText("今天的猫");
});

for (const width of [390, 1340]) {
	test.describe(`record feed ${width}`, () => {
		const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
		test.use(width === 390 ? { ...phone, deviceScaleFactor: 1 } : {});
		test(`record feed clamps five lines and keeps all photos navigable at ${width}px`, async ({ page }, info) => {
			await page.setViewportSize({ width, height: 844 });
			await isolate(page);
			const attachments = Array.from({ length: 12 }, (_, index) => ({
				id: `record-image-${index}`,
				kind: "image",
				mimeType: "image/webp",
				name: `photo-${index + 1}.webp`,
				size: 30000,
			}));
			const fiveLines =
				"下船时，码头已经亮灯了。\n路过一家还开着的小店，\n买了一张港口的明信片。\n想了好久要写点什么，\n最后只写了一句：";
			const items = ["沿着海岸走了一天。", fiveLines, `${fiveLines}\n希望下次能一起看海。`, ""].map((text, index) => ({
				id: `note:${index}`,
				kind: "note",
				text,
				title: text || "行程单.pdf",
				tags: ["旅行"],
				at: new Date(Date.now() - index * 60000).toISOString(),
				saved: true,
				pinned: false,
				attachments:
					index === 0
						? attachments
						: index === 3
							? [{ id: "ticket", kind: "file", name: "行程单.pdf", mimeType: "application/pdf", size: 4096 }]
							: [],
			}));
			await page.route("**/v1/memory/personal-records**", (route) =>
				route.fulfill({ json: { items, nextCursor: null } }),
			);
			await page.route("**/v1/attachments/record-image-*/download**", (route) =>
				route.fulfill({
					json: {
						url: `https://media-cache-fixture.test/${route.request().url().split("record-image-")[1]?.split("/")[0]}`,
					},
				}),
			);
			await page.route("https://media-cache-fixture.test/**", (route) =>
				route.fulfill({
					path: `apps/web/src/features/landing/views/media/thumbs/${Number(new URL(route.request().url()).pathname.slice(1)) % 4}.webp`,
					headers: { "Access-Control-Allow-Origin": "*" },
				}),
			);
			await page.goto("/memory");
			const feed = page.locator(".record-feed");
			await expect(feed.locator(".record-photo-count")).toHaveText("+3");
			await expect(feed.locator(".message-attachment-open:visible.message-attachment-media")).toHaveCount(9);
			await expect(feed.locator("img.message-attachment-image:visible")).toHaveCount(9);
			await expect(feed.getByText("展开全文")).toHaveCount(1);
			await expect(feed.locator(".message-attachment-caption small")).toHaveText("PDF · 4 KB");
			await page.screenshot({ path: info.outputPath("records.png") });
			await feed.getByText("展开全文").click();
			await expect(feed.locator(".record-caption").last()).toHaveAttribute("data-expanded", "true");
			await feed.getByText("收起", { exact: true }).click();
			await expect(feed.getByText("展开全文")).toBeVisible();
			const last = feed.locator(".message-attachment-media:visible").last();
			await last.scrollIntoViewIfNeeded();
			const top = (await last.boundingBox())?.y;
			await last.click();
			const reader = page.locator(".photo-viewer");
			await expect(reader).toContainText("9 / 12");
			const swipe = async (x: number, y: number) => {
				await page.mouse.move(200, 360);
				await page.mouse.down();
				await page.mouse.move(x, y, { steps: 8 });
				await page.mouse.up();
			};
			await expect(reader.locator(".attachment-image-area img")).toBeVisible();
			if (width === 390) await swipe(75, 360);
			else await page.keyboard.press("ArrowRight");
			await expect(reader).toContainText("10 / 12");
			await expect(reader.locator(".attachment-image-area img")).toBeVisible();
			if (width === 390) await swipe(200, 520);
			else await page.keyboard.press("Escape");
			await expect(reader).toHaveCount(0);
			expect((await last.boundingBox())?.y).toBeCloseTo(top ?? 0, 0);
		});
	});
}

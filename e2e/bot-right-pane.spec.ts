import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { bot, isolateChat, message, openBotProfile } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";

const dock = (page: Page) => page.locator("[data-detail-pane]:visible");
const collapse = (page: Page) => dock(page).getByRole("button", { name: "收起详情", exact: true });
const reveal = (page: Page) => page.locator("[data-detail-reveal]");
const back = (page: Page) => dock(page).getByRole("button", { name: "返回", exact: true });
const buttons = (page: Page, label: RegExp) => dock(page).getByRole("button", { name: label });
const closeReader = (panel: Locator) => panel.getByRole("button", { name: "关闭全部", exact: true });
async function start(page: Page, items = [message("review-01", "帮我整理本周的项目进度。", true)]) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, { items });
	await page.route("**/v1/channels", (route) =>
		route.fulfill({
			json: {
				available: true,
				wechatAvailable: true,
				items: [
					{
						id: "example-feishu",
						botId: bot.id,
						provider: "feishu",
						brand: "feishu",
						name: "项目助手",
						enabled: true,
						allowExternalDm: true,
						allowGroups: false,
						credentialState: "valid",
						status: "connected",
						missingPermissions: [],
					},
				],
			},
		}),
	);
	await page.goto("/ai");
}
async function inSettings(page: Page) {
	await expect(dock(page).locator(":scope > [data-shell-topbar]")).toHaveCount(1);
	await expect(collapse(page)).toHaveCount(1);
	await expect(reveal(page)).toHaveCount(0);
}
test("all Bot settings share the same single desktop header; collapse keeps profile drafts", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 875 });
	await start(page);
	await openBotProfile(page);
	await expect(dock(page).getByRole("region", { name: "基本资料", exact: true })).toBeVisible();
	await inSettings(page);
	const shot = async (file: string) => {
		await page.mouse.move(60, 545);
		await page.screenshot({ path: info.outputPath(file), animations: "disabled" });
	};
	await shot("01-bot-settings.png");
	await collapse(page).click();
	await expect(reveal(page)).toHaveAttribute("aria-expanded", "false");
	await expect(reveal(page)).toBeFocused();
	await reveal(page).click();
	const enter = async (label: RegExp, region: string, file: string) => {
		await page.getByRole("button", { name: label }).click();
		await expect(dock(page).getByRole("region", { name: region, exact: true })).toBeVisible();
		await expect(back(page)).toHaveCount(1);
		await inSettings(page);
		await shot(file);
	};
	await expect(back(page)).toBeVisible();
	const name = dock(page).getByRole("textbox", { name: "名字", exact: true });
	await expect(name).toHaveValue(bot.displayName);
	await name.fill("草稿名称");
	await collapse(page).click();
	await expect(reveal(page)).toHaveAttribute("aria-expanded", "false");
	await expect(reveal(page)).toBeFocused();
	await expect(page.getByRole("dialog", { name: "放弃更改" })).toHaveCount(0);
	await reveal(page).click();
	await expect(name).toHaveValue("草稿名称");
	await back(page).click();
	await page.getByRole("dialog", { name: "放弃更改" }).getByRole("button", { name: "放弃更改" }).click();

	await expect(page.getByRole("button", { name: /^对外接待/ })).toHaveCount(0);
	await enter(/^角色设定/, "角色设定", "03-role.png");
	await back(page).click();

	await enter(/^模型/, "模型", "05-model.png");
	await enter(/^默认模型/, "默认模型", "06-default-model.png");
	await back(page).click();
	await enter(/^可调用模型/, "可调用模型", "07-allowed-models.png");
	await back(page).click();
	await back(page).click();
	await enter(/^渠道/, "消息渠道", "08-channels.png");
	await enter(/^飞书/, "飞书", "09-feishu.png");
	await page.route("**/v1/channels/example-feishu/conversations", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						id: "test-dm",
						title: "林宇",
						kind: "direct",
						state: "open",
						lastMessageAt: new Date().toISOString(),
						lastMessage: "上午十点见",
					},
				],
			},
		}),
	);
	await page.route("**/v1/channel-conversations/test-dm/messages", (route) =>
		route.fulfill({
			json: {
				items: [
					{
						id: "test-reply",
						sender: "bot",
						text: "上午十点见",
						delivery: "sent",
						createdAt: new Date().toISOString(),
					},
				],
				before: null,
			},
		}),
	);
	await enter(/^会话记录/, "会话记录", "09a-chat-history.png");
	await enter(/林宇/, "林宇", "09b-read-only.png");
	await expect(dock(page).getByRole("region", { name: "只读会话" })).toContainText("上午十点见");
	await back(page).click();
	await expect(buttons(page, /林宇/)).toBeVisible();
	await back(page).click();
	await expect(buttons(page, /^会话记录/)).toBeVisible();
	await back(page).click();
	await enter(/^微信 iLink/, "微信 iLink", "10-wechat.png");
	await back(page).click();
	await enter(/^QQ/, "QQ", "11-qq.png");
});

test("a narrow profile returns to Bot settings and preserves edits across resizing", async ({ page }, info) => {
	await page.setViewportSize({ width: 600, height: 830 });
	await start(page);
	await openBotProfile(page);
	const name = dock(page).getByRole("textbox", { name: "名字", exact: true });
	await expect(name).toHaveValue(bot.displayName);
	await name.fill("草稿名称");
	const field = await name.elementHandle();
	for (const width of [1440, 600]) {
		await page.setViewportSize({ width, height: 830 });
		await expect(collapse(page)).toHaveCount(width === 600 ? 0 : 1);
		await expect(back(page)).toBeInViewport();
		await expect(name).toHaveValue("草稿名称");
		expect(await field.evaluate((node) => node.isConnected)).toBe(true);
	}
	await page.screenshot({ path: info.outputPath("12-narrow-basic-profile.png"), animations: "disabled" });
	await back(page).click();
	await page.getByRole("dialog", { name: "放弃更改" }).getByRole("button", { name: "放弃更改" }).click();
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await expect(status.getByRole("radio", { name: "设定" })).toBeChecked();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Bot 状态", exact: true })).toBeFocused();
	await expect(reveal(page)).toHaveCount(0);
});

test("Bot activity and conversation search are separate; returning to the chat keeps the draft", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 820 });
	await start(page);
	const input = page.getByRole("textbox", { name: /界面验收/ });
	await input.fill("保留我的话");
	const identity = page.locator("[data-chat-agent-identity]");
	const status = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	// The animated face paints its body inside a transparent SVG so its hands can move around it.
	const shell = identity.locator("[data-avatar-fallback] .bot-motion-shell");
	await expect(shell).toBeVisible();
	const color = await shell.evaluate((node) => getComputedStyle(node).fill);
	expect(color).toMatch(/^rgb\(/);
	await identity.click();
	await expect(status.locator("[data-avatar-fallback]")).toHaveCSS("background-color", color);
	const actions = page.getByRole("button", { name: "查找聊天记录" });
	await actions.click();
	await expect(status).toHaveCount(0);
	await expect(dock(page)).toHaveCount(0);
	await expect(page.getByRole("searchbox", { name: "查找聊天记录" })).toBeFocused();
	await expect(page.getByRole("switch", { name: "消息免打扰" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(actions).toBeFocused();
	await openBotProfile(page);
	await back(page).click();
	await expect(status.getByRole("radio", { name: "设定" })).toBeChecked();
	await expect(status.getByRole("button", { name: /^想改名字/ })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(input).toHaveValue("保留我的话");
});
test("file and image readers can be closed independently of the chat", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 875 });
	const files = {
		"项目进度.md": {
			bytes: Buffer.from(
				`# 项目进度\n\n${Array.from({ length: 60 }, (_, index) => `- 回归记录 ${index + 1}`).join("\n")}`,
			),
			mime: "text/markdown",
		},
		"Yonder.png": { bytes: readFileSync("brand/assets/png/yonder-tile-ink-1024.png"), mime: "image/png" },
	};
	const attachments = Object.entries(files).map(([name, { bytes, mime }]) => ({
		id: name,
		name,
		size: bytes.length,
		kind: mime.startsWith("image/") ? ("image" as const) : ("file" as const),
		mimeType: mime,
	}));
	await start(page, [
		message("review-01", "把本周进度文档和图标发给我。", true),
		{ ...message("review-02", "文档和图片在这里。"), attachments },
	]);
	await page.route("**/v1/attachments/*/content", (route) => {
		const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-2) ?? "");
		const file = files[id as keyof typeof files];
		return route.fulfill({ contentType: file.mime, body: file.bytes });
	});
	const editor = page.locator("[data-native-composer] textarea");
	await editor.fill("保留这条草稿");
	const trigger = page.getByRole("navigation", { name: "主导航" }).getByRole("button", { name: "设置", exact: true });
	const startPosition = await trigger.boundingBox();
	const image = page.getByRole("button", { name: "打开 Yonder.png", exact: true });
	const layer = page.locator(".attachment-preview-layer.photo-viewer");
	for (const { name } of attachments) {
		const reader = dock(page).locator("[data-attachment-pane-reader]");
		if (name.endsWith(".png")) {
			await page.setViewportSize({ width: 600, height: 875 });
			await image.click();
			await expect(layer.locator(".attachment-image-area img")).toBeVisible();
			await expect(reader).toHaveCount(0);
			await page.screenshot({ path: info.outputPath(`narrow-${name}.png`), animations: "disabled" });
			await page.keyboard.press("Escape");
			await expect(layer).toHaveCount(0);
			await expect(editor).toHaveValue("保留这条草稿");
			await page.setViewportSize({ width: 1440, height: 875 });
			continue;
		}
		await page.getByRole("button", { name: `打开 ${name}`, exact: true }).click();
		await expect(reader).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "下载原文件", exact: true })).toBeVisible();
		await expect(dock(page).getByRole("heading", { name: "项目进度" })).toBeVisible();
		const original = await reader.elementHandle();
		const scroll = reader.locator(".attachment-document-scroll");
		if (name.endsWith(".md")) {
			await scroll.evaluate((node) => {
				node.scrollTop = 240;
			});
			await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(240);
		}
		// Chat needs 560px and detail needs 300px, measured after the scaled rail.
		const rail = page.getByRole("navigation", { name: "主导航" });
		const split = Math.ceil(await rail.evaluate((node) => node.getBoundingClientRect().right)) + 560 + 300;
		for (const width of [1440, 1024, 1023, split, split - 1, 600, split - 1, split, 1440]) {
			await page.setViewportSize({ width, height: 875 });
			await expect(rail).toBeVisible();
			await expect(reader).toBeInViewport();
			await expect(editor).toHaveValue("保留这条草稿");
			await expect(editor).toBeInViewport({ ratio: 1 });
			await editor.click({ trial: true });
			await expect(collapse(page)).toHaveCount(width < split ? 0 : 1);
			if (width < split) {
				await expect(back(page)).toBeInViewport();
				await expect(page.getByRole("log")).toHaveCount(0);
				await expect(page.locator("[data-conversation-scroll] [role=log]")).toHaveCount(1);
				await expect(page.getByRole("dialog")).toHaveCount(0);
				const pane = await dock(page).boundingBox();
				const input = await editor.boundingBox();
				if (!pane || !input) throw new Error("Missing detail or composer");
				expect(pane.y + pane.height).toBeLessThanOrEqual(input.y);
				if (width === 600)
					await page.screenshot({ path: info.outputPath(`narrow-${name}.png`), animations: "disabled" });
			} else {
				await expect(page.getByRole("log")).toBeInViewport();
				const pane = await dock(page).boundingBox();
				const main = await page.locator("[data-conversation-scroll]").boundingBox();
				if (!pane || !main) throw new Error("Missing parallel panes");
				expect(pane.x).toBeGreaterThanOrEqual(main.x + main.width);
			}
			expect(await original.evaluate((node) => node.isConnected)).toBe(true);
			if (name.endsWith(".md")) await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(240);
		}
		const resume = reveal(page);
		await page.locator("[data-chat-agent-identity]").click();
		await expect(page.getByRole("dialog", { name: "Bot 状态" })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(reader).toBeVisible();
		await collapse(page).click();
		await expect(resume).toHaveText(name);
		await expect(resume).toBeFocused();
		await resume.click();
		await expect(reader).toBeVisible();
		await expect.poll(() => trigger.boundingBox()).toEqual(startPosition);
		const close = closeReader(dock(page));
		await expect(close).toBeVisible();
		await page.mouse.move(60, 545);
		await page.screenshot({
			path: info.outputPath("13-file-reader.png"),
			animations: "disabled",
		});
		const documentReader = await reader.elementHandle();
		await image.click();
		await expect(layer.locator(".attachment-image-area img")).toBeVisible();
		await expect(layer.getByRole("button", { name: "下载原文件", exact: true })).toBeVisible();
		await expect(reader).toHaveCount(1);
		await expect(reader).toContainText("项目进度");
		await expect(editor).toHaveValue("保留这条草稿");
		await page.screenshot({ path: info.outputPath("14-image-reader.png"), animations: "disabled" });
		await layer.getByRole("button", { name: "关闭预览", exact: true }).click();
		await expect(layer).toHaveCount(0);
		expect(await documentReader.evaluate((node) => node.isConnected)).toBe(true);
		await expect(reader).toBeVisible();
		await expect(editor).toHaveValue("保留这条草稿");
		await close.click();
		await expect(page.locator("[data-detail-reveal]")).toHaveCount(0);
		await expect(reader).toHaveCount(0);
		await page.setViewportSize({ width: 600, height: 875 });
		const opener = page.getByRole("button", { name: `打开 ${name}`, exact: true });
		await opener.click();
		await expect(reader).toBeInViewport();
		await editor.click();
		await expect(editor).toBeFocused();
		await back(page).click();
		await expect(reader).toHaveCount(0);
		await expect(opener).toBeFocused();
		await expect(editor).toHaveValue("保留这条草稿");
		await page.setViewportSize({ width: 1440, height: 875 });
	}
});

test("a desktop web preview keeps its address and hides its native surface on collapse", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 875 });
	await page.addInitScript(() => {
		const callbacks = new Map<number, (event: unknown) => void>();
		const events = new Map<number, string>();
		let current = 0;
		const visibility: unknown[] = [];
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)" });
		Object.assign(window, {
			previewVisibility: visibility,
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (_event: string, id: number) => events.delete(id) },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: (fn: (arg: unknown) => void) => {
					callbacks.set(++current, fn);
					return current;
				},
				unregisterCallback: (id: number) => callbacks.delete(id),
				invoke: async (command: string, args: Record<string, unknown>) => {
					if (command === "get_desktop_refresh_token") return "isolated-chat-ui";
					if (command === "plugin:event|listen") {
						events.set(Number(args.handler), String(args.event));
						return args.handler;
					}
					if (command === "open_external_preview") {
						for (const [id, event] of events)
							if (event === "desktop:external-preview-status")
								callbacks.get(id)?.({
									id,
									event,
									payload: { requestId: args.requestId, url: args.url, status: "ready" },
								});
					}
					if (command === "set_external_preview_bounds") visibility.push(args.bounds);
					return null;
				},
			},
		});
	});
	await start(page, [message("review-01", "[打开项目网页](https://example.org/weekly)")]);
	await skipDeviceWelcome(page);
	await page.getByRole("link", { name: "打开项目网页", exact: true }).click();
	const address = dock(page).getByRole("textbox", { name: "网址", exact: true });
	await expect(address).toHaveValue("https://example.org/weekly");
	await expect(dock(page).getByRole("tab", { name: "example.org" })).toBeVisible();
	await expect(closeReader(dock(page))).toBeVisible();
	const bounds = () =>
		page.evaluate(() => (window as unknown as { previewVisibility: unknown[] }).previewVisibility.at(-1));
	await expect.poll(bounds).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
	await page.screenshot({ path: info.outputPath("15-web-preview-simulated.png"), animations: "disabled" });
	await dock(page).getByRole("button", { name: "收起详情", exact: true }).click();
	await expect.poll(bounds).toBeNull();
	const resume = page.locator("[data-detail-reveal]");
	await expect(resume).toContainText("example.org");
	await resume.click();
	await expect(address).toHaveValue("https://example.org/weekly");
	await expect.poll(bounds).toMatchObject({ width: expect.any(Number) });
	await closeReader(dock(page)).click();
	await expect(page.locator("[data-detail-reveal]")).toHaveCount(0);
	await expect(dock(page).getByRole("tab", { name: "example.org" })).toHaveCount(0);
});

// Starting a recording asks for the microphone; a fake device lets the console page open it headlessly.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
test.describe("live recording", () => {
	test("closing the live recording pane does not stop the recording", async ({ page }, info) => {
		await page.setViewportSize({ width: 1440, height: 875 });
		await start(page);
		await page.route("**/v1/meetings/**", (route) =>
			route.fulfill({
				json: {
					meetingId: "isolated-recording",
					nextSegmentIndex: 0,
					committedThroughSegmentIndex: -1,
					transcript: "",
					captureState: "recording",
					lastClientSeenAt: Date.now(),
					errorCode: null,
					recording: true,
				},
			}),
		);
		await page.getByRole("button", { name: "添加附件", exact: true }).click();
		await page.getByRole("button", { name: "录音笔记", exact: true }).click();
		await expect(dock(page).getByRole("button", { name: "结束录音", exact: true })).toBeVisible();
		await expect(closeReader(dock(page))).toBeVisible();
		await page.screenshot({ path: info.outputPath("16-live-recording.png"), animations: "disabled" });
		await closeReader(dock(page)).click();
		await expect(page.locator("[data-detail-reveal]")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "展开录音", exact: true })).toBeVisible();
	});
});

import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { bot, isolateChat, message, openBotProfile } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";
import { expectPrivacyCover } from "./fixtures/surface.ts";

const dock = (page: Page) => page.locator("[data-detail-pane]:visible");
const collapse = (page: Page) => dock(page).getByRole("button", { name: "收起详情", exact: true });
const reveal = (page: Page) => page.locator("[data-detail-reveal]");
const back = (page: Page) => dock(page).getByRole("button", { name: "返回", exact: true });
const buttons = (page: Page, label: RegExp) => dock(page).getByRole("button", { name: label });
const closeReader = (panel: Locator, image = false) =>
	panel.getByRole("button", { name: image ? "关闭" : "关闭全部", exact: true });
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

test("a narrow floating profile can be collapsed and resumed", async ({ page }, info) => {
	await page.setViewportSize({ width: 680, height: 830 });
	await start(page);
	await openBotProfile(page);

	await inSettings(page);
	await expect(back(page)).toBeVisible();
	await expect(collapse(page)).toBeInViewport();
	await expect(collapse(page)).toBeEnabled();
	await page.screenshot({ path: info.outputPath("12-narrow-basic-profile.png"), animations: "disabled" });
	await collapse(page).click();
	await expect(reveal(page)).toHaveAttribute("aria-expanded", "false");
	await expect(dock(page)).toHaveCount(0);
	await reveal(page).click();
	await expect(back(page)).toBeVisible();
	await dock(page).getByRole("textbox", { name: "名字", exact: true }).press("Escape");
	await expect(reveal(page)).toHaveAttribute("aria-expanded", "false");
	await expect(reveal(page)).toBeFocused();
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
		"项目进度.md": { bytes: Buffer.from("# 项目进度\n\n- 完成首页回归\n- 周五汇总验收结果"), mime: "text/markdown" },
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
	for (const { name } of attachments) {
		await page.getByRole("button", { name: `打开 ${name}`, exact: true }).click();
		const reader = dock(page).locator("[data-attachment-pane-reader]");
		await expect(reader).toBeVisible();
		await expect(dock(page).getByRole("button", { name: "下载原文件", exact: true })).toBeVisible();
		if (name.endsWith(".png")) {
			await expect(dock(page).locator(".attachment-image-area img")).toBeVisible();
		} else {
			await expect(dock(page).getByRole("heading", { name: "项目进度" })).toBeVisible();
		}
		const panel = page.locator("[data-detail-dock]");
		for (const width of [1440, 1024, 1023, 840, 820, 639]) {
			await page.setViewportSize({ width, height: 875 });
			if (width <= 840) {
				await expect(panel).toHaveAttribute("data-detail-floating", "true");
				await expect(page.locator("[data-conversation-scroll]")).toHaveAttribute("inert", "");
				await expect(page.locator('[data-conversation-scroll][inert] [role="log"]')).toHaveCount(1);
				expect(
					await page
						.locator("[data-conversation-scroll] button")
						.first()
						.evaluate((button) => {
							button.focus();
							return document.activeElement === button;
						}),
				).toBe(false);
				const paneBox = await dock(page).boundingBox();
				const headerBox = await page.locator("[data-chat-agent-identity]").boundingBox();
				const composerBox = await editor.boundingBox();
				if (!paneBox || !headerBox || !composerBox) throw new Error("Missing chat controls");
				expect(paneBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
				expect(paneBox.y + paneBox.height).toBeLessThanOrEqual(composerBox.y);
			} else await expect(panel).not.toHaveAttribute("data-detail-floating");
			await expect(page.locator('[data-sidebar-toggle="right"]:visible')).toHaveCount(1);
			await expect(reader).toBeVisible();
			await expect(editor).toHaveValue("保留这条草稿");
		}
		const resume = page.locator("[data-detail-reveal]");
		await page.locator("[data-chat-agent-identity]").click();
		await expect(page.getByRole("dialog", { name: "Bot 状态" })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(reader).toBeVisible();
		await editor.click();
		await expect(editor).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("log")).toBeVisible();
		await expect(editor).toHaveValue("保留这条草稿");
		await expect(resume).toHaveText(name);
		await expect(resume).toBeFocused();
		await resume.click();
		await expect(reader).toBeVisible();
		const cover = page.locator("[data-detail-backdrop]");
		await expectPrivacyCover(cover);
		await cover.click({ position: { x: 5, y: 80 } });
		await expect(resume).toBeVisible();
		await resume.click();
		await page.setViewportSize({ width: 1440, height: 875 });
		await expect.poll(() => trigger.boundingBox()).toEqual(startPosition);
		const close = closeReader(dock(page), name.endsWith(".png"));
		await expect(close).toBeVisible();
		await page.mouse.move(60, 545);
		await page.screenshot({
			path: info.outputPath(name.endsWith(".png") ? "14-image-reader.png" : "13-file-reader.png"),
			animations: "disabled",
		});
		await close.click();
		await expect(page.locator("[data-detail-reveal]")).toHaveCount(0);
		await expect(reader).toHaveCount(0);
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

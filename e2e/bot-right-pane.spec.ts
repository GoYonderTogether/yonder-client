import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { bot, isolateChat, message } from "./chat-fixture.ts";

const dock = (page: Page) => page.locator("[data-detail-pane]:visible");
const toggle = (page: Page) => page.locator('[data-bot-chat-toolbar] [data-sidebar-toggle="right"]');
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
async function inSettings(page: Page, root = false) {
	await expect(dock(page).locator(":scope > [data-shell-topbar]")).toHaveCount(0);
	await expect(dock(page).getByRole("tablist")).toHaveCount(0);
	await expect(dock(page).getByRole("button", { name: /^(关闭|全部关闭)/ })).toHaveCount(0);
	await expect(dock(page).getByRole("button", { name: "收起详情", exact: true })).toHaveCount(root ? 1 : 0);
}
test("all Bot settings share the same single desktop header; collapse keeps profile drafts", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 875 });
	await start(page);
	await toggle(page).click();
	await expect(dock(page).getByRole("heading", { name: "Bot 设置", exact: true })).toBeVisible();
	await inSettings(page, true);
	const shot = async (file: string) => {
		await page.mouse.move(60, 545);
		await page.screenshot({ path: info.outputPath(file), animations: "disabled" });
	};
	await shot("01-bot-settings.png");
	await dock(page).getByRole("button", { name: "收起详情", exact: true }).click();
	await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
	await expect(toggle(page)).toBeFocused();
	await toggle(page).click();
	const enter = async (label: RegExp, region: string, file: string) => {
		await buttons(page, label).click();
		await expect(dock(page).getByRole("region", { name: region, exact: true })).toBeVisible();
		await expect(back(page)).toHaveCount(1);
		await inSettings(page);
		await shot(file);
	};
	await enter(/^基本资料/, "基本资料", "02-basic-profile.png");
	const name = dock(page).getByRole("textbox", { name: "名字", exact: true });
	await expect(name).toHaveValue(bot.displayName);
	await name.fill("草稿名称");
	await toggle(page).click();
	await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
	await expect(toggle(page)).toBeFocused();
	await expect(page.getByRole("dialog", { name: "放弃更改" })).toHaveCount(0);
	await toggle(page).click();
	await expect(name).toHaveValue("草稿名称");
	await back(page).click();
	await page.getByRole("dialog", { name: "放弃更改" }).getByRole("button", { name: "放弃更改" }).click();

	await enter(/^对外人格/, "对外人格", "03-persona.png");
	await back(page).click();
	await enter(/^灵魂/, "灵魂", "04-soul.png");
	await back(page).click();
	await enter(/^模型/, "模型", "05-model.png");
	await enter(/^默认模型/, "默认模型", "06-default-model.png");
	await back(page).click();
	await enter(/^可调用模型/, "可调用模型", "07-allowed-models.png");
	await back(page).click();
	await back(page).click();
	await enter(/^渠道/, "消息渠道", "08-channels.png");
	await enter(/^飞书/, "飞书", "09-feishu.png");
	// The Feishu page is now the enabled toggle and disconnect only (19f7927d3); its external
	// conversations page has no entry from here any more, so there is nothing left to enter.
	await expect(dock(page).getByRole("button", { name: /^外部会话/ })).toHaveCount(0);
	await back(page).click();
	await enter(/^微信 iLink/, "微信 iLink", "10-wechat.png");
	await back(page).click();
	await enter(/^QQ/, "QQ", "11-qq.png");
});

test("the single chat-header toggle stays clickable beside a narrow floating profile", async ({ page }, info) => {
	await page.setViewportSize({ width: 680, height: 830 });
	await start(page);
	await toggle(page).click();
	await buttons(page, /^基本资料/).click();
	await inSettings(page);
	await expect(back(page)).toBeVisible();
	await expect(toggle(page)).toBeInViewport();
	await expect(toggle(page)).toBeEnabled();
	await page.screenshot({ path: info.outputPath("12-narrow-basic-profile.png"), animations: "disabled" });
	await toggle(page).click();
	await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
	await expect(dock(page)).toHaveCount(0);
	await toggle(page).click();
	await expect(back(page)).toBeVisible();
	await dock(page).getByRole("textbox", { name: "名字", exact: true }).press("Escape");
	await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
	await expect(toggle(page)).toBeFocused();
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
		const close = closeReader(dock(page), name.endsWith(".png"));
		await expect(close).toBeVisible();
		await page.mouse.move(60, 545);
		await page.screenshot({
			path: info.outputPath(name.endsWith(".png") ? "14-image-reader.png" : "13-file-reader.png"),
			animations: "disabled",
		});
		await close.click();
		await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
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
	await page.getByRole("link", { name: "打开项目网页", exact: true }).click();
	const address = dock(page).getByRole("textbox", { name: "网址", exact: true });
	await expect(address).toHaveValue("https://example.org/weekly");
	await expect(dock(page).getByRole("tab", { name: "example.org" })).toBeVisible();
	await expect(closeReader(dock(page))).toBeVisible();
	const bounds = () =>
		page.evaluate(() => (window as unknown as { previewVisibility: unknown[] }).previewVisibility.at(-1));
	await expect.poll(bounds).toMatchObject({ width: expect.any(Number), height: expect.any(Number) });
	await page.screenshot({ path: info.outputPath("15-web-preview-simulated.png"), animations: "disabled" });
	await toggle(page).click();
	await expect.poll(bounds).toBeNull();
	await toggle(page).click();
	await expect(address).toHaveValue("https://example.org/weekly");
	await expect.poll(bounds).toMatchObject({ width: expect.any(Number) });
	await dock(page).getByRole("button", { name: "关闭 example.org", exact: true }).click();
	await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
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
		await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
		await expect(page.getByRole("button", { name: "展开录音", exact: true })).toBeVisible();
	});
});

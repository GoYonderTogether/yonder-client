import { readFileSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";
import type { MeetingLiveCurrent, MeetingLiveSource, Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

/**
 * Phase A previews of the recording scene (TASKS A9): the real components against fixture JSON that
 * matches the live protocol. Playwright stores the screenshots with each test result.
 */

const photo = readFileSync("e2e/fixtures/meeting-check-photo.jpg");
// A few minutes before the run, so the duration reads like a real meeting rather than a fixed clock.
const start = Date.now() - 3 * 60_000;

const sources: MeetingLiveSource[] = [
	{
		id: "src-mac",
		deviceId: "device-mac",
		deviceName: "Mac",
		role: "primary_audio",
		joinedAt: start,
		leftAt: null,
		clockOffsetMs: 0,
	},
	{
		id: "src-iphone",
		deviceId: "device-iphone",
		deviceName: "iPhone",
		role: "camera",
		joinedAt: start + 4_000,
		leftAt: null,
		clockOffsetMs: 120,
	},
	{
		id: "src-web",
		deviceId: "device-web",
		deviceName: "网页",
		role: "viewer",
		joinedAt: start + 9_000,
		leftAt: null,
		clockOffsetMs: 0,
	},
];

function scene(overrides: Partial<MeetingLiveCurrent> = {}): MeetingLiveCurrent {
	return {
		meetingId: "mtg-scene",
		conversationId: conversation.id,
		title: "产品评审",
		startedAtMs: start,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		sources,
		photos: [{ id: "photo-a", sourceId: "src-iphone", serverAtMs: start + 12_000, byteLength: photo.length }],
		clips: [
			{
				id: "clip-a",
				sourceId: "src-iphone",
				serverAtMs: start + 40_000,
				durationMs: 14_000,
				objectKey: "clips/a.mp4",
				byteLength: 4_000_000,
			},
		],
		// One paragraph, one photo, one clip and two chat lines: every kind of row, all inside 820 px.
		transcript: "00:00:02.000–00:00:09.000 第1段说话人1：先把手机端录音流程走一遍。",
		...overrides,
	};
}

const chatLines = [
	{
		...message("chat-in-01", "这个数字记一下：三台设备，一条时间轴。", true),
		createdAt: new Date(start + 26_000).toISOString(),
		inRecording: { meetingId: "mtg-scene", serverAtMs: start + 26_000, transcriptThroughMs: 9_000 },
	},
	{
		...message("chat-in-02", "已记，第 3 页。转写会晚几秒。"),
		createdAt: new Date(start + 52_000).toISOString(),
		inRecording: { meetingId: "mtg-scene", serverAtMs: start + 52_000, transcriptThroughMs: 9_000 },
	},
];

/** Serve the live protocol endpoints, the scene photo bytes and the fixture chat. */
async function stageScene(page: Page, live: MeetingLiveCurrent | null, items: Message[] = chatLines) {
	await isolateChat(page, { items });
	// Playwright matches the most recently registered route first, so the generic one is registered before it.
	await page.route("**/v1/meetings/**", (route) => route.fulfill({ json: { items: [] } }));
	await page.route("**/v1/meetings/live/current", (route) => route.fulfill({ json: { live } }));
	await page.route("**/v1/meetings/mtg-scene/live/photos/**", (route) =>
		route.fulfill({ body: photo, contentType: "image/jpeg" }),
	);
	await page.route("**/v1/meetings/mtg-scene/live/sources**", (route) =>
		route.fulfill({
			json: {
				sourceId: "src-this",
				serverAtMs: start,
				sources: [
					...sources,
					{
						id: "src-this",
						deviceId: "device-here",
						deviceName: "Mac",
						role: "viewer",
						joinedAt: start,
						leftAt: null,
						clockOffsetMs: 10,
					},
				],
			},
		}),
	);
}

/** Previously the recorder was needed to open the panel; a joined device now opens it from the capsule. */
async function joinedPanel(page: Page) {
	await page.goto(`/messages/${conversation.id}`);
	const capsule = page.getByRole("button", { name: "展开录音" });
	await expect(capsule).toBeVisible();
	await capsule.click();
	const panel = page.locator("[data-recording-panel]");
	await expect(panel).toBeVisible();
	// Photos arrive as blobs and decode after the text; wait for them so the picture is complete.
	await expect(panel.getByRole("log").locator("img")).toHaveCount(1);
	for (const image of await panel.getByRole("log").locator("img").all()) await image.scrollIntoViewIfNeeded();
	// The live panel follows the newest line, as it does while recording; a preview reads from the
	// top so every kind of row on the timeline is in one picture. Turn following off first, or the
	// next content resize snaps the reader back to the end.
	await panel.locator(".meeting-transcript").evaluate((scroll) => {
		scroll.dispatchEvent(new Event("scroll"));
		scroll.scrollTop = 0;
		scroll.dispatchEvent(new Event("scroll"));
	});
	await page.waitForTimeout(150);
	return panel;
}

/** Two boxes share no pixels: the capsule may sit above, below or beside the line, never on it. */
function apart(a: Box | null, b: Box | null) {
	if (!a || !b) return false;
	return a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
}
type Box = { x: number; y: number; width: number; height: number };

const sizes = [
	{ name: "1280", viewport: { width: 1280, height: 820 } },
	{ name: "800", viewport: { width: 800, height: 900 } },
] as const;

const { defaultBrowserType: _iphoneBrowser, ...iphone } = devices["iPhone 13"];

for (const size of sizes) {
	test.describe(`${size.name} preview`, () => {
		test.use({ viewport: size.viewport, reducedMotion: "reduce" });

		test("in progress with three sources", async ({ page }, info) => {
			await stageScene(page, scene());
			const panel = await joinedPanel(page);
			await expect(panel.getByRole("log")).toContainText("先把手机端录音流程走一遍");
			await expect(panel.getByRole("log").locator("img")).toHaveCount(1);
			await expect(panel.getByRole("log")).toContainText("三台设备，一条时间轴");
			await expect(panel.getByRole("log")).toContainText("已记，第 3 页");
			await expect(panel.getByRole("log")).toContainText("视频 · 14秒");
			await expect(panel.locator(".meeting-source-dot")).toHaveCount(3);
			await page.screenshot({
				path: info.outputPath(`${size.name}-in-progress.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("end confirmation", async ({ page }, info) => {
			await stageScene(page, scene());
			const panel = await joinedPanel(page);
			await panel.getByRole("button", { name: "结束录音" }).click();
			const confirm = page.getByRole("dialog", { name: "所有设备一起结束这场录音？" });
			await expect(confirm).toBeVisible();
			await page.screenshot({
				path: info.outputPath(`${size.name}-end-confirm.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("capsule clears the newest message", async ({ page }, info) => {
			await stageScene(page, scene());
			await page.goto(`/messages/${conversation.id}`);
			const capsule = page.getByRole("button", { name: "展开录音" });
			await expect(capsule).toBeVisible();
			// The list follows the newest line while it is open; the capsule (top-right when wide, above the
			// composer otherwise) must never cover it.
			const newest = page.getByText("已记，第 3 页");
			await expect(newest).toBeVisible();
			const capsuleBox = await capsule.boundingBox();
			const newestBox = await newest.boundingBox();
			expect(apart(capsuleBox, newestBox)).toBe(true);
			await page.screenshot({
				path: info.outputPath(`${size.name}-capsule-clearance.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("long capsule label truncates clear of the Bot header", async ({ page }, info) => {
			// Exercise the narrow end of the wide layout, where the list still occupies a separate column.
			if (size.name === "1280") await page.setViewportSize({ width: 1024, height: size.viewport.height });
			const deviceName = "一台名字特别特别长的录音设备".repeat(12);
			await stageScene(
				page,
				scene({
					sources: sources.map((source) => (source.role === "primary_audio" ? { ...source, deviceName } : source)),
				}),
			);
			await page.goto(`/messages/${conversation.id}`);
			const capsule = page.locator(".meeting-capsule");
			const caption = capsule.locator(".meeting-capsule-caption");
			const avatar = page.locator("[data-chat-agent-avatar]");
			const name = page.locator("[data-chat-agent-name]");
			const action = page.locator("[data-floating-frame-trailing]");
			await expect(caption).toContainText(deviceName);
			await expect(caption).toHaveCSS("text-overflow", "ellipsis");
			expect(await caption.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
			const capsuleBox = await capsule.boundingBox();
			for (const reserved of [avatar, name, action]) {
				await expect(reserved).toBeVisible();
				expect(apart(capsuleBox, await reserved.boundingBox())).toBe(true);
			}
			await page.screenshot({ path: info.outputPath("long-label.png"), animations: "disabled", scale: "css" });
		});

		test("capsule follows to the tasks tab", async ({ page }, info) => {
			await stageScene(page, scene());
			await page.goto(`/messages/${conversation.id}`);
			await expect(page.getByRole("button", { name: "展开录音" })).toBeVisible();
			// The recording belongs to the account, not to the chat: another tab keeps it on screen.
			await page.getByRole("button", { name: "任务" }).first().click();
			await expect(page).toHaveURL(/\/tasks/);
			await expect(page.getByRole("heading", { name: "任务", exact: true }).first()).toBeVisible();
			await expect(page.getByRole("button", { name: "展开录音" })).toBeVisible();
			await page.screenshot({
				path: info.outputPath(`${size.name}-tasks-tab.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("recording device disconnected", async ({ page }, info) => {
			// The primary audio device dropped: the others see the banner naming it and where the audio is.
			await stageScene(
				page,
				scene({
					sources: sources.map((item) => (item.role === "primary_audio" ? { ...item, leftAt: start + 121_000 } : item)),
				}),
			);
			const panel = await joinedPanel(page);
			await expect(panel.getByText("Mac 断开，录音保存在 Mac 上。")).toBeVisible();
			await page.screenshot({
				path: info.outputPath(`${size.name}-device-left.png`),
				animations: "disabled",
				scale: "css",
			});
		});
	});
}

test("desktop live capsule clips a long caption while the layout resizes", async ({ page }, info) => {
	await stageScene(page, null, [
		...Array.from({ length: 16 }, (_, index) => ({
			...message(`history-${index}`, "调整窗口大小时保持最新消息可见。", index % 2 === 0),
			createdAt: new Date(start - (16 - index) * 60_000).toISOString(),
		})),
		...chatLines,
	]);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.setViewportSize({ width: 1280, height: 820 });
	await page.addInitScript(
		({ ownerId, conversationId }) => {
			// Display an active recorder without starting capture, loading audio, or asking for ASR.
			const id = "capsule-layout";
			const recording = {
				id,
				ownerId,
				conversationId,
				state: "recording",
				durationMs: 12000,
				segments: [],
			};
			Object.assign(window, {
				__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback: () => 1,
					unregisterCallback() {},
					invoke: async (command: string) => {
						if (command === "get_desktop_refresh_token") return id;
						if (command === "plugin:meeting-recorder|set_owner" || command === "plugin:meeting-recorder|get_state")
							return { supported: true, activeId: id, recordings: [recording] };
						return null;
					},
				},
			});
		},
		{ ownerId: conversation.members[0].memberId, conversationId: conversation.id },
	);
	await page.goto(`/messages/${conversation.id}`);
	await page.getByRole("button", { name: "关闭 录音笔记", exact: true }).click();
	const capsule = page.locator(".meeting-capsule");
	const caption = capsule.locator(".meeting-capsule-caption");
	const avatar = page.locator("[data-chat-agent-avatar]");
	const action = page.locator("[data-floating-frame-trailing]");
	const inHeader = async () => {
		const [status, identity] = await Promise.all([capsule.boundingBox(), avatar.boundingBox()]);
		return Boolean(status && identity && Math.abs(status.y - identity.y) < identity.height);
	};
	const longLabel = "长文本省略号检查".repeat(30);
	for (const width of [1280, 1100, 1024, 800, 520, 1024]) {
		await page.setViewportSize({ width, height: 820 });
		await expect.poll(inHeader).toBe(width >= 1024);
		await caption.evaluate((element, text) => {
			element.textContent = text;
		}, longLabel);
		await expect(caption).toHaveCSS("text-overflow", "ellipsis");
		await expect
			.poll(() => caption.evaluate((element) => element.scrollWidth > element.clientWidth && element.clientWidth > 0), {
				message: `caption width at ${width}px`,
			})
			.toBe(true);
		await expect(capsule.getByRole("status", { name: "录制时长" })).toHaveText("00:00:12");
		await expect(capsule.getByRole("button", { name: "结束录音" })).toBeVisible();
		const capsuleBox = await capsule.boundingBox();
		for (const reserved of [avatar, action]) {
			await expect(reserved).toBeVisible();
			expect(apart(capsuleBox, await reserved.boundingBox())).toBe(true);
		}
		if (width === 1024 || width === 520)
			await page.screenshot({ path: info.outputPath(`active-desktop-${width}.png`), animations: "disabled" });
	}
	const splitter = page.getByRole("separator", { name: "拖动调整列表宽度" });
	for (let step = 0; step < 4; step++) await splitter.press("Shift+ArrowRight");
	await expect.poll(inHeader).toBe(false);
	const capsuleBox = await capsule.boundingBox();
	const composerBox = await page.locator(".composer-box").boundingBox();
	const scroll = page.locator("[data-conversation-scroll]");
	await scroll.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	const newestBox = await page.locator(".message-bubble").filter({ hasText: "已记，第 3 页" }).boundingBox();
	expect(apart(capsuleBox, composerBox)).toBe(true);
	expect(apart(capsuleBox, newestBox)).toBe(true);
	await page.screenshot({ path: info.outputPath("active-desktop-narrow-pane.png"), animations: "disabled" });
});

test.describe("iPhone 13 preview", () => {
	test.use({ ...iphone, reducedMotion: "reduce" });

	test("join entry in the capsule", async ({ page }, info) => {
		await stageScene(page, scene());
		await page.goto(`/messages/${conversation.id}`);
		const capsule = page.getByRole("button", { name: "展开录音" });
		await expect(capsule).toBeVisible();
		await expect(page.getByText(/Mac 正在录音/)).toBeVisible();
		// The capsule floats above the tab bar; the newest line must stay fully above it.
		const newest = page.getByText("已记，第 3 页");
		await expect(newest).toBeVisible();
		const capsuleBox = await capsule.boundingBox();
		const newestBox = await newest.boundingBox();
		expect(apart(capsuleBox, newestBox)).toBe(true);
		await page.screenshot({ path: info.outputPath("iphone-join-capsule.png"), animations: "disabled", scale: "css" });
	});

	test("in progress with three sources and the composer", async ({ page }, info) => {
		await stageScene(page, scene());
		const panel = await joinedPanel(page);
		await expect(panel.getByRole("log")).toContainText("先把手机端录音流程走一遍");
		await expect(panel.getByRole("button", { name: "发给 Bot" }).first()).toBeVisible();
		await expect(panel.getByRole("textbox")).toBeVisible();
		await expect(panel.locator(".meeting-source-dot")).toHaveCount(3);
		await page.screenshot({ path: info.outputPath("iphone-in-progress.png"), animations: "disabled", scale: "css" });
	});

	test("end confirmation", async ({ page }, info) => {
		await stageScene(page, scene());
		const panel = await joinedPanel(page);
		await panel.getByRole("button", { name: "结束录音" }).click();
		await expect(page.getByRole("dialog", { name: "所有设备一起结束这场录音？" })).toBeVisible();
		await page.screenshot({ path: info.outputPath("iphone-end-confirm.png"), animations: "disabled", scale: "css" });
	});
});

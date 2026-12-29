import { readFileSync } from "node:fs";
import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { AddLiveMeetingNoteRequest, MeetingLiveCurrent, MeetingLiveSource, Message } from "@yonder/protocol";
import { bodies, conversation, isolateChat, message } from "./chat-fixture.ts";

/**
 * Phase A previews of the recording scene (TASKS A9): the real components against fixture JSON that
 * matches the live protocol. Playwright stores the screenshots with each test result.
 */

const photo = readFileSync("e2e/fixtures/meeting-check-photo.jpg");
// A few minutes before the run, so the duration reads like a real meeting rather than a fixed clock.
const start = Date.now() - 3 * 60_000;

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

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
	const chat = await isolateChat(page, { items });
	const globalRecordingRequests: string[] = [];
	const quickNotes: AddLiveMeetingNoteRequest[] = [];
	let currentLive = live;
	let nextSegmentIndex = 0;
	// Playwright matches the most recently registered route first, so the generic one is registered before it.
	await page.route("**/v1/meetings/**", (route) => {
		const request = route.request();
		const { pathname, searchParams } = new URL(request.url());
		if (request.method() === "POST" && /\/live(?:\/state|\/finalize)?$/.test(pathname))
			globalRecordingRequests.push(pathname);
		if (pathname.endsWith("/live/notes")) {
			const note: AddLiveMeetingNoteRequest = request.postDataJSON();
			quickNotes.push(note);
			return route.fulfill({
				json: { id: "quick-note-a", sourceId: "src-this", serverAtMs: start + 65_000, text: note.text },
			});
		}
		const segment = /\/live\/segments\/(\d+)$/.exec(pathname);
		if (pathname === "/v1/meetings/mtg-scene/live" || segment) {
			expect(searchParams.get("source")).toBe("src-this");
			if (segment) nextSegmentIndex = Number(segment[1]) + 1;
			return route.fulfill({
				json: {
					meetingId: "mtg-scene",
					nextSegmentIndex,
					committedThroughSegmentIndex: -1,
					transcript: "",
					captureState: "recording",
					lastClientSeenAt: Date.now(),
					errorCode: null,
					recording: true,
				},
			});
		}
		return route.fulfill({ json: { items: [] } });
	});
	await page.route("**/v1/meetings/live/current", (route) => route.fulfill({ json: { live: currentLive } }));
	await page.route("**/v1/meetings/mtg-scene/live/photos/**", (route) =>
		route.fulfill({ body: photo, contentType: "image/jpeg" }),
	);
	await page.route("**/v1/meetings/mtg-scene/live/sources", (route) => {
		const input = route.request().postDataJSON();
		return route.fulfill({
			json: {
				sourceId: "src-this",
				serverAtMs: Date.now(),
				sources: [
					...sources,
					{
						id: "src-this",
						deviceId: input.deviceId,
						deviceName: input.deviceName,
						role: input.role,
						joinedAt: start,
						leftAt: null,
						clockOffsetMs: 10,
					},
				],
			},
		});
	});
	return {
		globalRecordingRequests,
		quickNotes,
		sentMessages: chat.sent,
		setLive: (next: MeetingLiveCurrent | null) => {
			currentLive = next;
		},
	};
}

/** Previously the recorder was needed to open the panel; a joined device now opens it from the capsule. */
async function joinedPanel(page: Page) {
	await page.goto(`/messages/${conversation.id}`);
	const capsule = page.getByRole("button", { name: "展开录音" });
	await expect(capsule).toBeVisible();
	await capsule.click();
	const panel = page.locator("[data-recording-panel]");
	await expect(panel).toBeVisible();
	await panel.getByRole("radio", { name: "转写", exact: true }).check();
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

async function expectReadOnlyDevices(panel: Locator) {
	await expect(panel.locator("header").getByText("3 台设备", { exact: true })).toHaveCount(0);
	const trigger = panel.getByRole("button", { name: "3 台设备", exact: true });
	await trigger.click();
	const list = panel.getByRole("group", { name: "设备", exact: true });
	await expect(list.getByText("本场录音", { exact: true })).toBeVisible();
	const rows = list.getByRole("list").first().getByRole("listitem");
	await expect(rows).toHaveCount(3);
	const devices = [
		["Mac", "主录音"],
		["iPhone", "添加照片"],
		["网页", "已加入"],
	];
	for (const [index, [name, role]] of devices.entries()) {
		const row = rows.nth(index);
		const details = row.getByRole("button", { name: `${name} · 状态未知`, exact: true });
		await expect(details).toHaveAttribute("aria-haspopup", "dialog");
		await expect(details.getByText(name, { exact: true })).toBeVisible();
		await expect(row.getByText(role, { exact: true })).toBeVisible();
	}
	// Only device details are interactive. Remote recording controls stay on their own device.
	await expect(list.getByRole("button")).toHaveCount(devices.length);
	await expect(list.getByRole("link")).toHaveCount(0);
	await trigger.click();
	await expect(list).toHaveCount(0);
}

async function endLocalCapture(page: Page, screenshotPath: string) {
	const { globalRecordingRequests } = await stageScene(page, scene());
	const panel = await joinedPanel(page);
	const startLocal = panel.getByRole("button", { name: "也用这台录音", exact: true });
	await startLocal.click();
	const stopLocal = panel.getByRole("button", { name: "停止本机录音", exact: true });
	await expect(stopLocal).toBeVisible();
	await panel.getByRole("button", { name: "结束录音", exact: true }).click();
	const confirm = page.getByRole("dialog", { name: "结束这次录音？", exact: true });
	await expect(confirm.getByText("其他设备也会停止录音。", { exact: true })).toBeVisible();
	await expect(confirm.getByRole("button", { name: "结束录音", exact: true })).toBeVisible();
	await page.screenshot({ path: screenshotPath, animations: "disabled", scale: "css" });
	await confirm.getByRole("button", { name: "继续录音", exact: true }).click();
	await expect(confirm).toHaveCount(0);
	await expect(stopLocal).toHaveAttribute("aria-pressed", "true");
	expect(globalRecordingRequests).toEqual([]);
	await stopLocal.click();
	await expect(startLocal).toBeVisible();
	await expect(panel.getByRole("log")).toContainText("先把手机端录音流程走一遍");
	expect(globalRecordingRequests).toEqual([]);
}

const sizes = [
	{ name: "1280", viewport: { width: 1280, height: 820 } },
	{ name: "800", viewport: { width: 800, height: 900 } },
] as const;

const { defaultBrowserType: _iphoneBrowser, ...iphone } = devices["iPhone 13"];

for (const [name, screen] of [
	["desktop", { viewport: sizes[0].viewport }],
	["phone", iphone],
] as const) {
	test.describe(name, () => {
		test.use({ ...screen, reducedMotion: "reduce" });

		test("recording chat folds each Markdown message without losing the reading position", async ({ page }) => {
			if (name === "phone") await page.setViewportSize({ width: 320, height: 700 });
			const lines = [
				"请列个**清单**。",
				bodies.long,
				`**检查范围** [文档](https://example.org/docs)\n\n${bodies.long}\n\n[末行链接](https://example.org/end)`,
			];
			await stageScene(
				page,
				scene({
					photos: [],
					clips: [],
					liveSummary: { title: "评审", body: "**[00:02] 范围**\n确认桌面和手机。", throughMs: 64000 },
				}),
				lines.map((body, index) => ({
					...message(`chat-0${index}`, body, index === 0),
					inRecording: { meetingId: "mtg-scene", serverAtMs: start + 10000 + index * 10000, transcriptThroughMs: 9000 },
				})),
			);
			await page.goto(`/messages/${conversation.id}`);
			await page.getByRole("button", { name: "展开录音" }).click();
			const panel = page.locator("[data-recording-panel]");
			for (const tab of ["转写", "纪要"]) {
				await panel.getByRole("radio", { name: tab, exact: true }).check();
				const view = panel.locator(tab === "转写" ? ".meeting-transcript-panel" : ".meeting-summary-panel");
				const rows = view.locator(".meeting-transcript-message-row");
				await expect(rows).toHaveCount(3);
				await expect(rows.first().locator("strong")).toHaveText("清单");
				await expect(rows.first().getByRole("button")).toHaveCount(0);
				await expect(view.getByRole("button", { name: "展开消息" })).toHaveCount(2);
				const last = rows.last();
				await expect(last.getByRole("link", { name: "文档" })).toBeVisible();
				const end = last.locator('a[href="https://example.org/end"]');
				await expect(end).toHaveAttribute("inert", "");
				const focusEnd = () => end.evaluate((link: HTMLElement) => link.focus({ preventScroll: true }));
				await focusEnd();
				await expect(end).not.toBeFocused();
				await last.getByRole("button", { name: "展开消息" }).click();
				await expect(end).not.toHaveAttribute("inert", "");
				await focusEnd();
				await expect(end).toBeFocused();
				await expect(view.locator(".meeting-transcript-jump")).toBeVisible();
				await expect(last.locator("strong")).toBeInViewport({ ratio: 0.99 });
				await expect(rows.nth(1).getByRole("button", { name: "展开消息" })).toBeVisible();
				await expect(last.locator("pre code")).toContainText("const filename");
				expect(
					await view
						.locator("section")
						.first()
						.evaluate((el) => el.scrollWidth - el.clientWidth),
				).toBeLessThanOrEqual(1);
				await last.getByRole("button", { name: "收起消息" }).click();
				await expect(end).toHaveAttribute("inert", "");
				await focusEnd();
				await expect(end).not.toBeFocused();
				await expect(view.locator(".meeting-transcript-jump")).toHaveCount(0);
			}
		});

		test("live topics with notes and photos", async ({ page }, info) => {
			await stageScene(
				page,
				scene({
					liveSummary: {
						title: "多设备录音体验",
						body: "**[00:02] 手机端录音**\n先用手机拍照，确认照片与讨论同步保存。\n\n**[00:45] 断线恢复**\n切换网络后，检查转写和照片是否完整。",
						throughMs: 85_000,
					},
					notes: [
						{ id: "n1", sourceId: "src-mac", serverAtMs: start + 21_000, text: "补测锁屏后继续录音。" },
						{
							id: "suggestion:1",
							sourceId: "src-mac",
							serverAtMs: start + 72_000,
							text: "切回无线网络后，确认同一张照片没有重复出现。",
						},
					],
					clips: [],
				}),
				[],
			);
			const panel = await joinedPanel(page);
			await panel.getByRole("radio", { name: "纪要", exact: true }).check();
			const summary = panel.locator(".meeting-live-summary");
			await expect(summary.getByText("多设备录音体验")).toBeVisible();
			await expect(summary.getByText("补测锁屏后继续录音。")).toBeVisible();
			await expect(summary.getByText("Bot 建议")).toBeVisible();
			const image = summary.getByRole("img");
			await expect(image).toBeVisible();
			await expect
				.poll(() =>
					image.evaluate(
						(img: HTMLImageElement) =>
							img.complete && img.naturalWidth > 0 && img.clientWidth > 0 && img.clientHeight > 0,
					),
				)
				.toBe(true);
			await summary.evaluate((node) => {
				node.scrollTop = 0;
			});
			await expect(image).toBeInViewport();
			await page.screenshot({ path: info.outputPath(`${name}-topics.png`), animations: "disabled", scale: "css" });
			await panel.getByRole("button", { name: "随手记", exact: true }).click();
			await panel.getByRole("textbox", { name: "随手记" }).fill("记录网络切换的时间。");
			await panel.getByRole("button", { name: "保存随手记" }).click();
			await expect(summary.getByText("记录网络切换的时间。")).toBeVisible();
			await summary.getByRole("button", { name: "00:02", exact: true }).click();
			const log = panel.getByRole("log");
			await expect(log.locator('[data-transcript-start-ms="2000"]')).toBeInViewport();
			await expect(log).not.toContainText("Bot 建议");
			await panel.getByRole("radio", { name: "纪要", exact: true }).check();
			await panel.locator(".meeting-latest-caption").click();
			await expect(log).toContainText("先把手机端录音流程走一遍");
		});
	});
}

for (const size of sizes) {
	test.describe(`${size.name} preview`, () => {
		test.use({ viewport: size.viewport, reducedMotion: "reduce" });

		test("in progress with three sources", async ({ page }, info) => {
			await stageScene(page, scene());
			const panel = await joinedPanel(page);
			await expect(panel.getByRole("log")).toContainText("先把手机端录音流程走一遍");
			await expect(panel.getByRole("log").locator("img")).toHaveCount(1);
			const summary = panel.locator(".meeting-live-summary");
			await expect(summary).toBeHidden();
			await panel.getByRole("radio", { name: "纪要", exact: true }).check();
			await expect(summary).toBeVisible();
			await expect(panel.locator(".meeting-transcript-log")).toBeHidden();
			await panel.getByRole("radio", { name: "转写", exact: true }).check();
			await expect(summary).toBeHidden();
			await expect(panel.getByRole("log")).toContainText("三台设备，一条时间轴");
			await expect(panel.getByRole("log")).toContainText("已记，第 3 页");
			await expect(panel.getByRole("log")).toContainText("视频 · 14秒");
			await expectReadOnlyDevices(panel);
			await page.screenshot({
				path: info.outputPath(`${size.name}-in-progress.png`),
				animations: "disabled",
				scale: "css",
			});
		});

		test("cancelling a global stop keeps recording until a local stop on the joined device", async ({ page }, info) => {
			await endLocalCapture(page, info.outputPath(`${size.name}-end-confirm.png`));
		});

		test("capsule clears the newest message", async ({ page }, info) => {
			await stageScene(page, scene());
			await page.goto(`/messages/${conversation.id}`);
			const capsule = page.getByRole("button", { name: "展开录音" });
			await expect(capsule).toBeVisible();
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

		test("long recorder names remain accessible without overlapping the Bot header", async ({ page }, info) => {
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
			const avatar = page.locator("[data-chat-agent-avatar]");
			const identity = page.locator("[data-chat-agent-identity]");
			const action = page.locator("[data-floating-frame-trailing]");
			await expect(capsule.getByRole("button", { name: "展开录音" })).toHaveAccessibleDescription(
				new RegExp(deviceName),
			);
			const caption = capsule.locator(".meeting-capsule-caption");
			await expect(caption).toBeVisible();
			await expect(caption).toContainText(deviceName);
			await expect(caption).toHaveCSS("overflow", "hidden");
			await expect(caption).toHaveCSS("text-overflow", "ellipsis");
			await expect(caption).toHaveCSS("white-space", "nowrap");
			expect(await caption.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
			await expect(capsule.locator("output")).toHaveCount(0);
			await expect(capsule.getByText("正在听", { exact: true })).toHaveCount(0);
			const capsuleBox = await capsule.boundingBox();
			for (const reserved of [avatar, identity, action]) {
				await expect(reserved).toBeVisible();
				const box = await reserved.boundingBox();
				expect(apart(capsuleBox, box), JSON.stringify({ capsuleBox, box })).toBe(true);
			}
			await page.screenshot({ path: info.outputPath("long-label.png"), animations: "disabled", scale: "css" });
		});

		test("capsule follows to the tasks tab", async ({ page }, info) => {
			await stageScene(page, scene());
			await page.goto(`/messages/${conversation.id}`);
			await expect(page.getByRole("button", { name: "展开录音" })).toBeVisible();
			// The recording belongs to the account, not to the chat: another tab keeps it on screen.
			await page.getByRole("button", { name: "持续关注" }).first().click();
			await expect(page).toHaveURL(/\/tasks/);
			await expect(page.getByRole("heading", { name: "持续关注", exact: true }).first()).toBeVisible();
			await expect(page.getByRole("button", { name: "展开录音" })).toBeVisible();
			const entry = page.locator(".meeting-capsule");
			await expect(entry).toBeVisible();
			await expect(entry.getByRole("button", { name: "展开录音" })).toHaveAccessibleDescription("录音笔记 · Mac");
			await expect(entry.locator(".meeting-capsule-caption")).toHaveText("录音笔记 · Mac");
			await expect(entry.locator("output")).toHaveCount(0);
			await expect(entry.getByText("正在听", { exact: true })).toHaveCount(0);
			const capsuleBox = await entry.boundingBox();
			const plus = await page.getByRole("button", { name: "新建", exact: true }).boundingBox();
			if (!capsuleBox || !plus) throw Error("Missing header actions");
			// The follow-up page has one header on both desktop and phone.
			expect(capsuleBox.x + capsuleBox.width).toBeLessThanOrEqual(plus.x);
			expect(Math.abs(capsuleBox.y + capsuleBox.height / 2 - plus.y - plus.height / 2)).toBeLessThan(2);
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

		if (size.name === "1280") {
			test("desktop joins an active iPhone recording and syncs across offline recovery, pause and end", async ({
				context,
				page,
			}, info) => {
				const iphonePrimarySources: MeetingLiveSource[] = [
					{
						id: "src-iphone",
						deviceId: "device-iphone",
						deviceName: "iPhone",
						role: "primary_audio",
						joinedAt: start,
						leftAt: null,
						clockOffsetMs: 0,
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
				const iphoneScene = (overrides: Partial<MeetingLiveCurrent> = {}) =>
					scene({ sources: iphonePrimarySources, ...overrides });
				const { panel, setLive, globalRecordingRequests } = await joinFromAttachmentMenu(page, {
					initialLive: null,
					discoveredLive: iphoneScene(),
					screenshotPath: info.outputPath("1280-phone-primary-joined.png"),
				});
				const observer = panel.locator("header .meeting-observer");
				await expect(observer).toContainText("iPhone");
				await expect(observer).toContainText("转写至 00:09");
				await expect(panel.locator(".meeting-recording-status")).toHaveCount(0);
				const offlineNotice = panel.getByText("网络已断开，联网后自动同步。", { exact: true });
				await context.setOffline(true);
				await expect(offlineNotice).toBeVisible();
				const expandedTranscript = [
					"00:00:02.000–00:00:09.000 第1段说话人1：先把手机端录音流程走一遍。",
					"00:00:10.000–00:00:18.000 第2段说话人1：断连恢复后补上新转写内容。",
				].join("\n");
				setLive(iphoneScene({ transcript: expandedTranscript }));
				const reconnectedCurrent = page.waitForResponse(
					(response) => new URL(response.url()).pathname === "/v1/meetings/live/current",
				);
				await context.setOffline(false);
				await reconnectedCurrent;
				await expect(offlineNotice).toHaveCount(0);
				await expect(panel.getByRole("log")).toContainText("断连恢复后补上新转写内容");
				await expect(observer).toContainText("iPhone");
				await expect(observer).toContainText("转写至 00:18");
				await expect(panel.locator(".meeting-recording-status")).toHaveCount(0);
				await page.screenshot({
					path: info.outputPath("1280-phone-primary-recovered.png"),
					animations: "disabled",
					scale: "css",
				});
				setLive(iphoneScene({ transcript: expandedTranscript, captureState: "paused", pausedBy: "src-iphone" }));
				const pausedCurrent = page.waitForResponse(
					(response) => new URL(response.url()).pathname === "/v1/meetings/live/current",
				);
				await page.evaluate(() => window.dispatchEvent(new Event("online")));
				await pausedCurrent;
				await expect(observer).toContainText("iPhone");
				await expect(observer).toContainText("已暂停");
				await expect(panel.locator(".meeting-recording-status")).toHaveCount(0);
				setLive(null);
				const endedCurrent = page.waitForResponse(
					(response) => new URL(response.url()).pathname === "/v1/meetings/live/current",
				);
				await page.evaluate(() => window.dispatchEvent(new Event("online")));
				await endedCurrent;
				await expect(panel).toHaveCount(0);
				await expect(page.locator(".meeting-capsule")).toHaveCount(0);
				expect(await getUserMediaCalls(page)).toBe(0);
				expect(globalRecordingRequests).toEqual([]);
			});
		}
	});
}

async function openRecorder(page: Page) {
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
	const panel = page.locator("[data-detail-pane]");
	await expect(panel.getByRole("tab")).toHaveCount(1);
	await expect(panel.getByRole("tab", { name: "录音笔记", exact: true })).toHaveAttribute("aria-selected", "true");
	await panel.getByRole("button", { name: "关闭全部", exact: true }).click();
}

test("an active recorder keeps the uploaded Bot photo beside the live timer", async ({ page }) => {
	const avatarUrl = "/favicon.svg";
	await isolateChat(page, {
		members: conversation.members.map((member) => (member.kind === "bot" ? { ...member, avatarUrl } : member)),
	});
	await openRecorder(page);
	await expect(page.locator(".meeting-capsule").getByRole("status", { name: "录制时长" })).toHaveText("00:12");
	const avatar = page.locator("[data-chat-agent-avatar]");
	await expect(avatar.locator("img")).toHaveAttribute("src", avatarUrl);
	await expect(avatar.locator("img")).toHaveCSS("opacity", "1");
	await expect(avatar.locator("[data-bot-action]")).toHaveCount(0);
});

test("live timer replaces the Bot caption without moving the avatar across desktop and phone widths", async ({
	page,
}, info) => {
	await stageScene(page, null, [
		...Array.from({ length: 16 }, (_, index) => ({
			...message(`history-${index}`, "调整窗口大小时保持最新消息可见。", index % 2 === 0),
			createdAt: new Date(start - (16 - index) * 60_000).toISOString(),
		})),
		...chatLines,
	]);
	await page.emulateMedia({ reducedMotion: "reduce" });
	await openRecorder(page);
	const capsule = page.locator(".meeting-capsule");
	const avatar = page.locator("[data-chat-agent-avatar]");
	const action = page.locator("[data-floating-frame-trailing]");
	const inHeader = async () => {
		const [status, identity] = await Promise.all([capsule.boundingBox(), avatar.boundingBox()]);
		const header = await page.locator("[data-floating-frame-header]").boundingBox();
		if (!status || !identity || !header) return false;
		const center = header.x + header.width / 2;
		return (
			status.y >= identity.y + identity.height &&
			Math.abs(status.x + status.width / 2 - center) < 1 &&
			Math.abs(identity.x + identity.width / 2 - center) < 1
		);
	};
	for (const width of [1280, 1100, 1024, 800, 520, 390, 320, 1024]) {
		await page.setViewportSize({ width, height: 820 });
		await expect.poll(inHeader).toBe(true);
		await expect(capsule.getByText("正在听", { exact: true })).toBeVisible();
		await expect(avatar.locator("[data-bot-action]")).toHaveAttribute("data-bot-action", "listening");
		await expect(page.locator("[data-chat-agent-name], [data-chat-agent-task]")).toBeHidden();
		await expect(capsule.getByRole("status", { name: "录制时长" })).toHaveText("00:12");
		await expect(capsule.getByRole("button", { name: "结束录音" })).toHaveCount(0);
		const capsuleBox = await capsule.boundingBox();
		for (const reserved of [avatar, action]) {
			await expect(reserved).toBeVisible();
			const box = await reserved.boundingBox();
			expect(apart(capsuleBox, box), JSON.stringify({ capsuleBox, box })).toBe(true);
		}
		if (width === 320) {
			const leading = page.locator("[data-floating-frame-leading]");
			// The main chat has no leading button. Keep the matching space free on the left.
			await expect(leading).toHaveCount(0);
			const avatarBox = await avatar.boundingBox();
			const actionBox = await action.boundingBox();
			if (!actionBox) throw new Error("Missing chat header action");
			expect(apart(avatarBox, { ...actionBox, x: width - actionBox.x - actionBox.width })).toBe(true);
			expect(apart(avatarBox, actionBox)).toBe(true);
		}
		if (width === 1024 || width === 520 || width === 320)
			await page.screenshot({ path: info.outputPath(`active-desktop-${width}.png`), animations: "disabled" });
	}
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
	const botStatus = page.getByRole("dialog", { name: "Bot 状态", exact: true });
	await avatar.click();
	await expect(botStatus).toBeVisible();
	await expect(page.locator("[data-recording-panel]")).toHaveCount(0);
	await avatar.click();
	await expect(botStatus).toBeHidden();
	await capsule.getByRole("button", { name: "展开录音" }).click();
	await expect(page.locator("[data-recording-panel]")).toBeVisible();
	await expect(botStatus).toBeHidden();
});

async function trackGetUserMedia(page: Page) {
	await page.addInitScript(() => {
		let calls = 0;
		Object.assign(window, { __getUserMediaCalls: () => calls });
		const mediaDevices = navigator.mediaDevices;
		if (!mediaDevices) return;
		const original = mediaDevices.getUserMedia?.bind(mediaDevices);
		if (!original) return;
		mediaDevices.getUserMedia = (constraints) => {
			calls += 1;
			return original(constraints);
		};
	});
}

function getUserMediaCalls(page: Page) {
	return page.evaluate(
		() => (window as unknown as { __getUserMediaCalls?: () => number }).__getUserMediaCalls?.() ?? 0,
	);
}

async function joinFromAttachmentMenu(
	page: Page,
	options: {
		initialLive: MeetingLiveCurrent | null;
		discoveredLive?: MeetingLiveCurrent;
		expectedTranscript?: string;
		screenshotPath?: string;
	},
) {
	await trackGetUserMedia(page);
	const staged = await stageScene(page, options.initialLive);
	if (options.discoveredLive) {
		const initialCurrent = page.waitForResponse(
			(response) => new URL(response.url()).pathname === "/v1/meetings/live/current",
		);
		await page.goto(`/messages/${conversation.id}`);
		await expect((await initialCurrent).json()).resolves.toEqual({ live: null });
		await expect(page.getByRole("button", { name: "展开录音" })).toHaveCount(0);
	} else {
		await page.goto(`/messages/${conversation.id}`);
		await expect(page.getByRole("button", { name: "展开录音" })).toBeVisible();
	}
	await page.getByRole("button", { name: "添加附件", exact: true }).click();
	const startRecording = page.getByRole("button", { name: "录音笔记", exact: true });
	await expect(startRecording).toBeVisible();
	if (options.discoveredLive) staged.setLive(options.discoveredLive);
	await startRecording.click();
	const panel = page.locator("[data-recording-panel]");
	await expect(panel).toBeVisible();
	if (options.screenshotPath)
		await page.screenshot({ path: options.screenshotPath, animations: "disabled", scale: "css" });
	await expect(panel.getByRole("log")).toContainText(options.expectedTranscript ?? "先把手机端录音流程走一遍");
	await expect(panel.getByRole("button", { name: "也用这台录音", exact: true })).toBeVisible();
	expect(await getUserMediaCalls(page)).toBe(0);
	expect(staged.globalRecordingRequests).toEqual([]);
	return { panel, ...staged };
}

test.describe("iPhone 13 preview", () => {
	test.use({ ...iphone, reducedMotion: "reduce" });

	test("a remote recording leaves settings alone and opens from a compact phone header", async ({ page }) => {
		await stageScene(page, scene());
		await page.goto(`/messages/${conversation.id}`);
		const entry = page.getByRole("button", { name: "展开录音" });
		await expect(entry).toBeVisible();
		await page.getByRole("button", { name: "设置", exact: true }).first().click();
		await expect(page.getByRole("dialog", { name: "我", exact: true })).toBeVisible();
		await expect(page.locator("[data-header-status-fallback]")).toHaveCount(0);
		await expect(entry).toBeHidden();
		for (const width of [320, 402]) {
			await page.setViewportSize({ width, height: 844 });
			for (const path of ["/tasks", "/memory"]) {
				await page.goto(path);
				const title =
					path === "/tasks"
						? page.getByRole("heading", { name: "持续关注", exact: true }).first()
						: page.getByRole("radiogroup", { name: "记录", exact: true });
				await expect(title).toBeVisible();
				await expect(entry).toHaveAccessibleDescription("录音笔记 · Mac");
				await expect(entry.locator(".meeting-observer-glyph")).toBeVisible();
				expect(apart(await title.boundingBox(), await entry.boundingBox())).toBe(true);
				if (path === "/tasks") await expect(page.locator("[data-recording-quote-draft]")).toBeVisible();
			}
		}
		await entry.tap();
		await expect(page.locator("[data-recording-panel]")).toBeVisible();
		await expect(page.getByRole("log").locator("img").first()).toBeVisible();
	});

	test("join entry in the capsule", async ({ page }, info) => {
		await stageScene(page, scene());
		await page.goto(`/messages/${conversation.id}`);
		const capsule = page.getByRole("button", { name: "展开录音" });
		await expect(capsule).toBeVisible();
		await expect(capsule).toHaveAccessibleDescription("录音笔记 · Mac");
		await expect(page.locator(".meeting-capsule").locator("output")).toHaveCount(0);
		await expect(page.locator(".meeting-capsule").getByText("正在听", { exact: true })).toHaveCount(0);
		const newest = page.getByText("已记，第 3 页");
		await expect(newest).toBeVisible();
		const capsuleBox = await capsule.boundingBox();
		const newestBox = await newest.boundingBox();
		expect(apart(capsuleBox, newestBox)).toBe(true);
		await page.screenshot({ path: info.outputPath("iphone-join-capsule.png"), animations: "disabled", scale: "css" });
	});

	test("starting recording notes from the attachment menu joins the existing Mac session", async ({ page }, info) => {
		await joinFromAttachmentMenu(page, {
			initialLive: scene(),
			screenshotPath: info.outputPath("iphone-join-existing-from-attachment.png"),
		});
	});

	test("starting recording notes joins a remote session discovered before creation", async ({ page }, info) => {
		await joinFromAttachmentMenu(page, {
			initialLive: null,
			discoveredLive: scene(),
			screenshotPath: info.outputPath("iphone-join-discovered-from-attachment.png"),
		});
	});

	test("three sources and an on-demand note saved to the recording without sending a chat", async ({ page }, info) => {
		const { quickNotes, sentMessages } = await stageScene(
			page,
			scene({ liveSummary: { title: "产品评审", body: "手机端优先验证录音流程。", throughMs: 9000 } }),
		);
		const panel = await joinedPanel(page);
		const timeline = panel.getByRole("log");
		await expect(timeline).toContainText("先把手机端录音流程走一遍");
		await expect(timeline.getByRole("button", { name: "发给 Bot", exact: true }).first()).toBeVisible();
		await expectReadOnlyDevices(panel);
		const footer = panel.locator("footer");
		const pencil = footer.getByRole("button", { name: "随手记", exact: true });
		const input = footer.getByRole("textbox", { name: "随手记" });
		await expect(pencil).toHaveAttribute("aria-pressed", "false");
		await expect(input).toHaveCount(0);
		await panel.getByRole("radio", { name: "纪要", exact: true }).check();
		await expect(panel.getByText("手机端优先验证录音流程。")).toBeVisible();
		await expect(panel.getByText("已整理至 00:00:09")).toBeVisible();
		await panel.getByRole("radio", { name: "转写", exact: true }).check();
		await expect(timeline).toBeVisible();
		expect(quickNotes).toEqual([]);
		expect(sentMessages).toEqual([]);
		await page.screenshot({ path: info.outputPath("iphone-in-progress.png"), animations: "disabled", scale: "css" });
		await pencil.tap();
		await expect(input).toBeFocused();
		const text = "下一步核对三台设备的时间。";
		await input.fill(text);
		await footer.getByRole("button", { name: "保存随手记" }).tap();
		await expect(input).toHaveCount(0);
		await expect(pencil).toHaveAttribute("aria-pressed", "false");
		await expect(timeline.getByText(text, { exact: true })).toBeVisible();
		expect(quickNotes).toEqual([{ text, clientNoteId: expect.any(String) }]);
		expect(sentMessages).toEqual([]);
	});

	test("cancelling a global stop keeps recording until a local stop on the joined device", async ({ page }, info) => {
		await endLocalCapture(page, info.outputPath("iphone-end-confirm.png"));
	});

	test("native mobile observer keeps header, safe-area footer and spacing intact across narrow widths", async ({
		page,
	}, info) => {
		const deviceName = "一台名字特别特别长的录音设备".repeat(12);
		await page.addInitScript(() => {
			const applyNativeMobile = () => {
				document.documentElement.setAttribute("data-native-mobile", "true");
				document.documentElement.style.setProperty("--native-safe-area-inset-bottom", "34px");
			};
			if (document.documentElement) applyNativeMobile();
			document.addEventListener("DOMContentLoaded", applyNativeMobile, { once: true });
		});
		await stageScene(
			page,
			scene({
				sources: sources.map((source) => (source.role === "primary_audio" ? { ...source, deviceName } : source)),
			}),
		);
		for (const viewport of [
			{ width: 320, height: 720 },
			{ width: 402, height: 874 },
		]) {
			await page.setViewportSize(viewport);
			const panel = await joinedPanel(page);
			const header = panel.locator("header");
			const observer = header.locator(".meeting-observer");
			const transcriptTab = panel.getByRole("radio", { name: "转写", exact: true });
			const summaryTab = panel.getByRole("radio", { name: "纪要", exact: true });
			const endButton = panel.getByRole("button", { name: "结束录音", exact: true });
			const footer = panel.locator("footer");
			const transcript = panel.locator(".meeting-transcript");

			await expect(observer).toBeVisible();
			await expect(observer).toContainText("转写至 00:09");
			await expect(panel.locator(".meeting-recording-status")).toHaveCount(0);
			await expect(endButton).toBeVisible();

			const overflow = await panel.evaluate((element) => ({
				panel: element.scrollWidth - element.clientWidth,
				document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
			}));
			expect(overflow.panel, JSON.stringify({ viewport, overflow })).toBeLessThanOrEqual(1);
			expect(overflow.document, JSON.stringify({ viewport, overflow })).toBeLessThanOrEqual(1);

			const tabBox = async (tab: Locator) =>
				tab.evaluate((element) => {
					const target = element.closest("label") ?? element;
					const { x, y, width, height } = target.getBoundingClientRect();
					return { x, y, width, height };
				});
			const [headerBox, observerBox, transcriptTabBox, summaryTabBox, endBox, footerBox, transcriptBox] =
				await Promise.all([
					header.boundingBox(),
					observer.boundingBox(),
					tabBox(transcriptTab),
					tabBox(summaryTab),
					endButton.boundingBox(),
					footer.boundingBox(),
					transcript.boundingBox(),
				]);
			if (!headerBox || !observerBox || !endBox || !footerBox || !transcriptBox)
				throw new Error(`Missing recording panel layout box at ${viewport.width}x${viewport.height}`);

			expect(observerBox.width).toBeGreaterThan(0);
			expect(observerBox.height).toBeGreaterThan(0);
			expect(observerBox.x).toBeGreaterThanOrEqual(headerBox.x - 1);
			expect(observerBox.x + observerBox.width).toBeLessThanOrEqual(headerBox.x + headerBox.width + 1);
			expect(apart(observerBox, transcriptTabBox), JSON.stringify({ viewport, observerBox, transcriptTabBox })).toBe(
				true,
			);
			expect(apart(observerBox, summaryTabBox), JSON.stringify({ viewport, observerBox, summaryTabBox })).toBe(true);

			const endGapFromBottom = viewport.height - (endBox.y + endBox.height);
			expect(endGapFromBottom, JSON.stringify({ viewport, endBox })).toBeGreaterThanOrEqual(34);
			expect(endGapFromBottom, JSON.stringify({ viewport, endBox })).toBeLessThanOrEqual(96);

			expect(headerBox.height, JSON.stringify({ viewport, headerBox })).toBeLessThan(viewport.height * 0.25);
			expect(transcriptBox.y - (headerBox.y + headerBox.height)).toBeLessThanOrEqual(24);
			expect(footerBox.y - (transcriptBox.y + transcriptBox.height)).toBeLessThanOrEqual(24);
			expect(transcriptBox.height, JSON.stringify({ viewport, transcriptBox })).toBeGreaterThan(viewport.height * 0.45);

			await page.screenshot({
				path: info.outputPath(`iphone-native-${viewport.width}x${viewport.height}.png`),
				animations: "disabled",
				scale: "css",
			});
		}
	});
});

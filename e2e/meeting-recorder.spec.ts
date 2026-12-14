import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { StartLiveMeetingRequest } from "@yonder/protocol";
import type { MeetingRecording } from "../apps/web/src/features/meetings/index.ts";
import { conversation, isolateChat, person } from "./chat-fixture.ts";

const audio = readFileSync("e2e/fixtures/attachment-preview/audio.wav");
const portrait = readFileSync("brand/assets/png/yonder-tile-ink-1024.png");
const avatarPath = "/files/avatars/chat-person/2f8413f5c2bb362b.png";
const avatarUrl = `https://cdn.yonder.zethai.cn${avatarPath}?v=2f8413f5c2bb`;
type PortraitBridge = {
	__releasePortrait(): void;
	__portraits: { avatar: number[] }[];
	__reads: unknown[];
};

// Mock-native validates app-to-plugin wiring without opening a physical microphone.
for (const mobile of [false, true]) {
	test.describe(mobile ? "mock-native mobile recorder" : "mock-native desktop recorder", () => {
		test.use({
			viewport: { width: mobile ? 390 : 1180, height: mobile ? 844 : 820 },
			...(mobile
				? {
						isMobile: true,
						hasTouch: true,
						userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
					}
				: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" }),
		});
		// Inject the native bridge after the isolated browser session has loaded.
		test("starts from the chat menu and stays available across app navigation", async ({ page }) => {
			const members = conversation.members.map((member) => (member.kind === "bot" ? { ...member, avatarUrl } : member));
			const chat = await isolateChat(page, { items: [], members });
			await page.route(avatarUrl, (route) => route.fulfill({ contentType: "image/png", body: portrait }));
			let manifest: StartLiveMeetingRequest | undefined;
			let accepted = false;
			let submitted = false;
			await page.route("**/v1/meetings**", async (route) => {
				const request = route.request();
				const path = new URL(request.url()).pathname;
				if (path === "/v1/meetings/live" && request.method() === "POST") manifest = request.postDataJSON();
				if (path.endsWith("/segments/0")) {
					expect(request.postDataBuffer()).toEqual(audio);
					accepted = true;
				}
				if (path.endsWith("/finalize")) {
					expect(request.postDataJSON()).toMatchObject({ state: "ended", segmentCount: 1 });
					submitted = true;
				}
				await route.fulfill({
					json: {
						meetingId: "native-meeting",
						nextSegmentIndex: accepted ? 1 : 0,
						committedThroughSegmentIndex: -1,
						transcript: "",
						captureState: "recording",
						lastClientSeenAt: Date.now(),
						errorCode: null,
						recording: !submitted,
					},
				});
			});
			await page.goto("/messages/main");
			await expect(page.getByRole("button", { name: "语音输入", exact: true })).toBeVisible();
			// Leave the attachment menu in the browser; only mock native recording commands.
			if (mobile) {
				await page.getByRole("button", { name: "添加附件", exact: true }).click();
				await expect(page.getByRole("button", { name: "录音笔记", exact: true })).toBeVisible();
			}
			await page.evaluate(
				({ audio, portrait }) => {
					const owner = "chat-person";
					let activeId: string | null = null;
					let paused = false;
					const interrupted: MeetingRecording = {
						id: "recovered-recording",
						ownerId: owner,
						title: "中断后保留的会议录音",
						conversationId: "chat-route-check",
						state: "interrupted",
						startedAt: Date.now() - 600_000,
						endedAt: Date.now() - 500_000,
						durationMs: 96_000,
						savedDurationMs: 96_000,
						sampleRate: 16000,
						channels: 1,
						segments: [{ index: 0, durationMs: 4000, byteLength: audio.length }],
						error: null,
					};
					const recordings: MeetingRecording[] = [];
					const health = { inputRecovering: false, audioSilent: false, inputFallback: false };
					const calls: string[] = [];
					const state = () => ({
						supported: true,
						activeId,
						pauseSupported: true,
						paused,
						...health,
						recordings: structuredClone(recordings),
					});
					const reads: unknown[] = [];
					const portraits: unknown[] = [];
					const delayedPortrait = new Promise<number[]>((resolve) => {
						Object.assign(window, { __releasePortrait: () => resolve(portrait) });
					});
					Object.assign(window, {
						__portraits: portraits,
						__reads: reads,
						__inputHealth: health,
						__meetingRecorderCalls: calls,
						__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
						__TAURI_INTERNALS__: {
							metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
							transformCallback: () => 1,
							unregisterCallback() {},
							invoke: async (command: string, args: Record<string, unknown>) => {
								if (command === "plugin:yonder-mac-permissions|permission_status") {
									calls.push("permission_status");
									return { microphone: "granted" };
								}
								if (!command.startsWith("plugin:meeting-recorder|")) return null;
								const action = command.split("|")[1] ?? "";
								calls.push(action);
								if (action === "read_avatar") {
									reads.push(args);
									return delayedPortrait;
								}
								if (action === "set_avatar") {
									portraits.push(args);
									return true;
								}
								if (action === "get_upload_jobs") return [];
								if (action === "configure_upload") return null;
								if (action === "read_audio") return audio;
								if (action === "pause") paused = true;
								if (action === "resume") paused = false;
								if (action === "start") {
									activeId = "new-recording";
									recordings.unshift({
										...interrupted,
										id: activeId,
										title: String(args.title),
										conversationId: String(args.conversationId),
										separateSpeakers: args.separateSpeakers === true,
										transportMode: args.transportMode === "live" ? "live" : undefined,
										state: "recording",
										startedAt: Date.now(),
										endedAt: 0,
										durationMs: 12_000,
										savedDurationMs: 8_000,
									});
								}
								if (action === "stop") {
									const item = recordings.find((item) => item.id === activeId);
									if (item) {
										item.state = "ended";
										item.endedAt = Date.now();
									}
									activeId = null;
								}
								return state();
							},
						},
					});
				},
				{ audio: [...audio], portrait: [...portrait] },
			);
			if (!mobile) await page.getByRole("button", { name: "添加附件", exact: true }).click();
			await page.getByRole("button", { name: "录音笔记", exact: true }).click();
			const stop = page.getByRole("button", { name: "结束录音", exact: true });
			await expect(stop).toBeVisible();
			await expect(page.getByRole("status", { name: "录制时长" })).toHaveText("00:00:12");
			await expect(page.locator("[data-recording-panel]")).toBeVisible();
			await expect(page.locator(".meeting-recording-bot img")).toHaveAttribute("src", avatarUrl);
			await expect(page.getByRole("textbox", { name: "录音标题" })).toHaveCount(0);
			await expect(page.getByRole("button", { name: "暂停录音", exact: true })).toHaveCount(0);
			const setInput = (flags: Record<string, boolean>) =>
				page.evaluate((flags) => {
					Object.assign((window as unknown as { __inputHealth: object }).__inputHealth, flags);
				}, flags);
			await setInput({ inputRecovering: true });
			await expect(page.getByText("正在恢复收音", { exact: true })).toBeVisible();
			await setInput({ inputRecovering: false, inputFallback: true });
			await expect(page.getByText("已切至内置麦克风", { exact: true })).toBeVisible();
			await setInput({ audioSilent: true });
			await expect(page.getByText("未检测到声音，请检查麦克风", { exact: true })).toBeVisible();
			await page.getByRole("button", { name: mobile ? "返回" : "收起详情", exact: true }).click();
			await expect(page.getByRole("button", { name: "展开录音", exact: true })).toBeVisible();
			await expect(page.locator(".meeting-indicator[data-input=audioSilent]")).toBeVisible();
			await setInput({ audioSilent: false, inputFallback: false });
			await expect(page.locator(".meeting-indicator[data-input]")).toHaveCount(0);
			await expect(page.getByRole("button", { name: "语音输入", exact: true })).toBeDisabled();
			if (mobile) {
				// Tasks have no phone tab any more; the 菜单 sidebar's 全部任务 is the way in.
				await page.getByRole("button", { name: "菜单", exact: true }).click();
				await page.getByRole("button", { name: "全部任务", exact: true }).click();
			} else {
				await page.getByRole("button", { name: "任务", exact: true }).click();
			}
			await expect(page).toHaveURL(/\/tasks$/);
			await expect(stop).toHaveCount(0);
			await expect(page.getByRole("button", { name: "展开录音", exact: true })).toBeVisible();
			await expect(page.locator("[data-recording-panel]")).toHaveCount(0);
			// A late native download must not block recording, or depend on the panel staying open.
			const scope = { ownerId: person.id, recordingId: "new-recording", conversationId: conversation.id };
			const reads = await page.evaluate(() => (window as unknown as PortraitBridge).__reads);
			expect(reads).toEqual(mobile ? [{ ...scope, avatarPath }] : []);
			const portraits = () => page.evaluate(() => (window as unknown as PortraitBridge).__portraits);
			expect(await portraits()).toEqual([]);
			if (mobile) {
				await page.evaluate(() => (window as unknown as PortraitBridge).__releasePortrait());
				await expect.poll(portraits).toHaveLength(1);
				expect((await portraits())[0]).toMatchObject(scope);
				const details = await page.evaluate(async () => {
					const bytes = (window as unknown as PortraitBridge).__portraits[0]?.avatar ?? [];
					const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
					return { start: bytes.slice(0, 3), size: bytes.length, width: image.width, height: image.height };
				});
				expect(details.start).toEqual([255, 216, 255]);
				expect(details.size).toBeLessThanOrEqual(1900);
				expect(details.width).toBe(details.height);
				expect(details.width).toBeLessThanOrEqual(56);
			}
			if (mobile) {
				await page.getByRole("button", { name: "返回", exact: true }).click();
				await page.getByRole("button", { name: "菜单", exact: true }).click();
				await page
					.getByRole("dialog", { name: "菜单", exact: true })
					.getByRole("button", { name: person.displayName, exact: true })
					.click();
			} else {
				await page.getByRole("button", { name: "我", exact: true }).click();
			}
			await expect(page).toHaveURL(/\/me(?:\/|$)/);
			await page.getByRole("button", { name: "展开录音", exact: true }).click();
			await expect(page.locator("[data-recording-panel]")).toBeVisible();
			await expect.poll(() => accepted).toBe(true);
			await expect(page.locator(".meeting-recording-bot img")).toHaveAttribute("src", avatarUrl);
			if (mobile) {
				const agent = members.find((member) => member.kind === "bot");
				Object.assign(agent ?? {}, { avatarUrl: null, avatarColor: "3" });
				chat.reloadConversation();
				await expect(page.locator(".meeting-recording-bot [data-bot-face]")).toBeVisible();
				await expect.poll(portraits).toHaveLength(2);
				expect((await portraits())[1]?.avatar.slice(0, 3)).toEqual([255, 216, 255]);
				Object.assign(agent ?? {}, { avatarColor: null });
				chat.reloadConversation();
				await expect.poll(portraits).toHaveLength(3);
				expect((await portraits())[2]).toEqual({ ...scope, avatar: [] });
			}
			expect(
				await page.evaluate(() =>
					(window as unknown as { __meetingRecorderCalls: string[] }).__meetingRecorderCalls.filter((command) =>
						["permission_status", "start", "stop"].includes(command),
					),
				),
			).toEqual(mobile ? ["start"] : ["permission_status", "start"]);
			await stop.click();
			await page
				.getByRole("dialog", { name: "结束这次录音？", exact: true })
				.getByRole("button", { name: "结束录音", exact: true })
				.click();
			await expect(page.locator(".meeting-capsule")).toHaveCount(0);
			await expect.poll(() => submitted).toBe(true);
			expect(manifest).toMatchObject({
				clientRecordingId: "new-recording",
				conversationId: conversation.id,
				title: "录音笔记",
				transportMode: "live",
			});
		});
	});
}

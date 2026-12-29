import { devices, expect, test } from "@playwright/test";
import { conversation, isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 13"];

test.use({
	reducedMotion: "reduce",
	launchOptions: {
		args: ["--no-zygote", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
	},
});

for (const mobile of [false, true]) {
	test.describe(mobile ? "iPhone-sized camera" : "desktop camera", () => {
		test.use(mobile ? iphone : { viewport: { width: 1180, height: 820 } });

		test("supports repeated captures and scoped photo review without closing the recording", async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			let next = 0;
			let clientRecordingId = "";
			let startedAtMs = 0;
			const started = Promise.withResolvers<void>();
			const clips: Array<{ id: string; sourceId: string; serverAtMs: number; durationMs: number; byteLength: number }> =
				[];
			let signed = 0;
			let failPut = true;
			let failCommit = true;
			const uploads = new Map<string, Buffer>();
			await page.route("**/camera-upload/*", (route) => {
				if (failPut) {
					failPut = false;
					return route.fulfill({ status: 403 });
				}
				const id = route.request().url().split("/").at(-1) ?? "";
				uploads.set(id, route.request().postDataBuffer() ?? Buffer.alloc(0));
				return route.fulfill({ status: 200 });
			});
			await page.route("**/camera-play/*", (route) =>
				route.fulfill({
					contentType: "video/webm",
					body: uploads.get(route.request().url().split("/").at(-1) ?? "") ?? Buffer.alloc(0),
				}),
			);
			await page.route("**/v1/meetings/**", async (route) => {
				const request = route.request();
				const url = new URL(request.url());
				if (url.pathname === "/v1/meetings/live") {
					const body = request.postDataJSON();
					clientRecordingId = body.clientRecordingId;
					startedAtMs = body.startedAt;
					started.resolve();
				}
				if (url.pathname === "/v1/meetings/live/current") {
					await started.promise;
					return route.fulfill({
						json: {
							live: {
								meetingId: "camera-fixture",
								clientRecordingId,
								conversationId: conversation.id,
								title: "录音笔记",
								startedAtMs,
								captureState: "recording",
								photos: [],
								clips,
								transcript: "",
								sources: [
									{
										id: "primary",
										deviceId: "phone",
										deviceName: "iPhone",
										role: "primary_audio",
										joinedAt: startedAtMs,
										leftAt: null,
										clockOffsetMs: 0,
									},
								],
							},
						},
					});
				}
				if (url.pathname.endsWith("/live/clips")) {
					expect(request.postDataJSON().contentType).toMatch(/^video\/(webm|mp4)$/);
					const clipId = `clip-${++signed}`;
					return route.fulfill({ json: { clipId, uploadUrl: `${url.origin}/camera-upload/${clipId}`, headers: {} } });
				}
				if (url.pathname.endsWith("/download"))
					return route.fulfill({ json: { url: `${url.origin}/camera-play/${url.pathname.split("/").at(-2)}` } });
				const id = url.pathname.match(/clips\/(.+)\/commit$/)?.[1];
				if (id) {
					if (failCommit) {
						failCommit = false;
						return route.fulfill({ status: 400, json: { code: "invalid_request", message: "retry" } });
					}
					const clip = { id, sourceId: "primary", ...request.postDataJSON() };
					expect(uploads.get(id)?.length).toBe(clip.byteLength);
					expect(clip.byteLength).toBeGreaterThan(0);
					clips.push(clip);
					return route.fulfill({ json: clip });
				}
				if (request.method() === "DELETE" && url.pathname.includes("/media/clip/")) {
					const index = clips.findIndex((item) => url.pathname.endsWith(`/${item.id}`));
					expect(index).toBeGreaterThanOrEqual(0);
					clips.splice(index, 1);
					return route.fulfill({ json: { ok: true } });
				}

				const segment = /\/segments\/(\d+)$/.exec(new URL(route.request().url()).pathname);
				if (segment) next = Math.max(next, Number(segment[1]) + 1);
				return route.fulfill({
					json: {
						meetingId: "camera-fixture",
						nextSegmentIndex: next,
						committedThroughSegmentIndex: next - 1,
						transcript: "",
						captureState: "recording",
						lastClientSeenAt: Date.now(),
						errorCode: null,
						recording: true,
					},
				});
			});
			await page.goto("/messages/main");
			await page.getByRole("button", { name: "添加附件" }).click();
			await page.getByRole("button", { name: "录音笔记", exact: true }).click();
			const recording = page.locator("[data-recording-panel]");
			await recording
				.locator(".meeting-recording-actions")
				.getByRole("button", { name: "摄像头", exact: true })
				.click();
			const shutter = page.locator(".meeting-camera").getByRole("button", { name: "拍摄照片" });
			await expect(shutter).toBeEnabled();
			if (mobile) {
				await expect(page.locator(".meeting-camera-layer .meeting-camera")).toBeVisible();
			} else {
				const finder = recording.locator(".meeting-camera[data-compact]");
				await expect(finder).toBeVisible();
				await expect(page.locator(".meeting-camera-layer")).toHaveCount(0);
				const transcript = recording.getByRole("log");
				await expect(transcript).toBeInViewport();
				const preview = await finder.boundingBox();
				const text = await transcript.boundingBox();
				if (!preview || !text) throw new Error("missing camera or transcript");
				expect(preview.y + preview.height).toBeLessThanOrEqual(text.y + 1);
			}
			const photos = recording.getByRole("log").getByRole("button", { name: /录音照片/ });
			await expect(photos).toHaveCount(0);
			await shutter.click();
			await expect(photos.first().locator("img")).toBeVisible();
			await expect(shutter).toBeEnabled();
			await shutter.click();
			await expect(shutter).toBeEnabled();
			await expect(photos).toHaveCount(2);
			await expect(page.locator(".meeting-camera video")).toBeVisible();
			await page.screenshot({ path: info.outputPath("camera-timeline.png"), animations: "disabled", scale: "css" });

			await page.locator(".meeting-camera-thumbnail").click();
			const gallery = page.locator(".photo-viewer");
			await expect(gallery).toBeVisible();
			if (mobile) expect((await gallery.boundingBox())?.width).toBe(page.viewportSize()?.width);
			await expect(gallery.getByRole("button", { name: "下一张" })).toHaveAttribute("aria-disabled", "true");
			const image = gallery.locator(".attachment-image-area img");
			await expect(image).toBeVisible();
			const bounds = await image.boundingBox();
			if (!bounds) throw new Error("Expected preview image bounds");
			const startX = bounds.x + bounds.width * 0.3;
			const y = bounds.y + bounds.height * 0.5;
			await page.mouse.move(startX, y);
			await page.mouse.down();
			await page.mouse.move(startX + bounds.width * 0.4, y, { steps: 5 });
			await page.mouse.up();
			await expect(gallery.getByRole("button", { name: "上一张" })).toHaveAttribute("aria-disabled", "true");
			await page.screenshot({
				path: info.outputPath("camera-session-gallery.png"),
				animations: "disabled",
				scale: "css",
			});
			await gallery.getByRole("button", { name: "关闭预览", exact: true }).first().click();
			await expect(shutter).toBeEnabled();
			expect(signed).toBe(0);
			await shutter.hover();
			await page.mouse.down();
			await shutter.dispatchEvent("pointercancel", { pointerId: 1, isPrimary: true });
			await page.mouse.move(1, 1);
			await page.mouse.up();
			await expect(photos).toHaveCount(2);
			if (mobile) {
				const zoom = page.locator(".meeting-camera-zoom").getByRole("button", { name: "2×" });
				await zoom.click();
				await expect(zoom).toHaveAttribute("aria-pressed", "true");
			}
			const camera = page.locator(".meeting-camera");
			const stop = camera.getByRole("button", { name: "停止录像" });
			// The control changes before the encoder has received a frame. Film a second of
			// live video before each save, including a simultaneous still photo.
			const frameTime = () =>
				camera
					.locator("video")
					.evaluate(
						(video: HTMLVideoElement) =>
							new Promise<number>((resolve) => video.requestVideoFrameCallback((_, frame) => resolve(frame.mediaTime))),
					);
			const recordVideo = async () => {
				await expect(stop).toBeVisible();
				const start = await frameTime();
				await expect.poll(frameTime).toBeGreaterThanOrEqual(start + 1);
			};
			await shutter.click({ delay: 600 });
			await expect(photos).toHaveCount(3);
			expect(signed).toBe(0);
			await camera.getByRole("button", { name: "视频", exact: true }).click();
			await camera.getByRole("button", { name: "开始录像" }).click();
			await recordVideo();
			await camera.getByRole("button", { name: "拍摄照片" }).click();
			await expect(photos).toHaveCount(4);
			await expect(stop).toBeEnabled();
			await stop.click();
			const retry = camera.getByRole("button", { name: "重试" });
			await expect(retry).toBeEnabled();
			await expect(camera.getByRole("button", { name: "开始录像" })).toBeDisabled();
			const draft = () =>
				page.evaluate(
					() =>
						new Promise<{ size: number; receipt?: string } | null>((resolve, reject) => {
							const open = indexedDB.open("yonder-camera-drafts");
							open.onerror = () => reject(open.error);
							open.onsuccess = () => {
								const read = open.result.transaction("clips").objectStore("clips").get("camera-fixture");
								read.onsuccess = () =>
									resolve(
										read.result ? { size: read.result.blob.size, receipt: read.result.info.receipt?.clipId } : null,
									);
								read.onerror = () => reject(read.error);
								open.result.close();
							};
						}),
				);
			expect((await draft())?.size).toBeGreaterThan(0);
			await page.screenshot({ path: info.outputPath("retry.png"), scale: "css" });
			await retry.click();
			await expect.poll(() => failCommit).toBe(false);
			await expect(retry).toBeEnabled();
			await expect(camera.getByRole("button", { name: "开始录像" })).toBeDisabled();
			expect((await draft())?.receipt).toBe("clip-2");
			await camera.getByRole("button", { name: "关闭", exact: true }).click();
			await recording.locator(".meeting-clip-recovery").getByRole("button", { name: "重试" }).click();
			await expect.poll(() => clips.length).toBe(1);
			await expect.poll(draft).toBeNull();
			await recording
				.locator(".meeting-recording-actions")
				.getByRole("button", { name: "摄像头", exact: true })
				.click();
			await camera.getByRole("button", { name: "视频", exact: true }).click();
			expect(signed).toBe(2);
			await expect(camera.getByRole("button", { name: "开始录像" })).toBeEnabled();
			if (mobile) await page.locator(".meeting-camera-zoom").getByRole("button", { name: "1×" }).click();
			await camera.getByRole("button", { name: "视频", exact: true }).click();
			await camera.getByRole("button", { name: "开始录像" }).click();
			await recordVideo();
			await page.screenshot({ path: info.outputPath("video-mode.png"), animations: "disabled", scale: "css" });
			await stop.click();
			await expect.poll(() => clips.length).toBe(2);
			await camera.getByRole("button", { name: "开始录像" }).click();
			await recordVideo();
			await camera.getByRole("button", { name: "关闭", exact: true }).click();
			await expect.poll(() => clips.length).toBe(3);
			await expect(camera).toHaveCount(0);
			await expect(recording.getByRole("button", { name: "结束录音", exact: true })).toBeVisible();
			await expect(recording.locator(".meeting-transcript-entry img")).toHaveCount(4);
			await expect(recording.getByRole("button", { name: "移除照片" })).toHaveCount(0);
			await photos.first().click();
			await gallery.getByRole("button", { name: "移除照片" }).click();
			await gallery.getByRole("button", { name: "取消" }).click();
			await expect(photos).toHaveCount(4);
			await gallery.getByRole("button", { name: "移除照片" }).click();
			await gallery.getByRole("button", { name: "从录音中移除" }).click();
			await expect(gallery).toHaveCount(0);
			await expect(photos).toHaveCount(3);
			await recording.locator(".meeting-transcript-clip").first().click();
			await expect
				.poll(() =>
					recording
						.locator("video")
						.first()
						.evaluate((video: HTMLVideoElement) => video.videoWidth),
				)
				.toBeGreaterThan(0);
			await page.screenshot({ path: info.outputPath("clip-preview.png"), animations: "disabled", scale: "css" });
			await recording.getByRole("button", { name: "移除视频" }).first().click();
			await recording.getByRole("button", { name: "从录音中移除" }).click();
			await expect(recording.locator(".meeting-transcript-clip")).toHaveCount(2);
			await expect(recording.getByRole("button", { name: "移除视频" })).toHaveCount(0);
			expect(clips).toHaveLength(2);
		});
	});
}

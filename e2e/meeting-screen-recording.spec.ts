import { expect, test } from "@playwright/test";
import type { MeetingLiveClip } from "@yonder/protocol";
import { conversation, isolateChat } from "./chat-fixture.ts";

test.use({
	viewport: { width: 1180, height: 820 },
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("switches between transcript and visual controls while saving two screens before ending", async ({
	page,
}, info) => {
	await isolateChat(page, { items: [] });
	const displays = [
		"MacBook Pro Built-in Liquid Retina XDR Display — 3456 × 2234",
		"Studio Display 27-inch 5K extended desktop — 5120 × 2880",
	] as const;
	await page.addInitScript((names) => {
		let screen = 0;
		Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
			value: async (options: DisplayMediaStreamOptions) => {
				if (options.audio !== false) throw new Error("Screen previews should not capture audio");
				const canvas = document.createElement("canvas");
				canvas.width = 160;
				canvas.height = 90;
				const context = canvas.getContext("2d");
				if (!context) throw new Error("Missing canvas context");
				const number = ++screen;
				let frame = 0;
				const draw = () => {
					context.fillStyle = number === 1 ? "#0866d9" : "#0b8551";
					context.fillRect(0, 0, 160, 90);
					context.fillStyle = "white";
					context.fillRect(frame++ % 120, 30, 20, 30);
				};
				draw();
				const stream = canvas.captureStream(20);
				const [track] = stream.getVideoTracks();
				Object.defineProperty(track, "label", { value: names[number - 1] });
				const ticker = setInterval(() => (track.readyState === "ended" ? clearInterval(ticker) : draw()), 50);
				return stream;
			},
		});
	}, displays);
	const meetingId = "screen-recording-fixture";
	const caption = "现在记录这两路屏幕的画面。";
	const clips: MeetingLiveClip[] = [];
	const uploads = new Map<string, number>();
	const calls: string[] = [];
	let clientRecordingId = "";
	let startedAtMs = 0;
	let audioParts = 0;
	let signed = 0;
	const liveStarted = Promise.withResolvers<void>();
	await page.route("**/recording-test-clip/*", (route) => {
		const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
		expect(route.request().method()).toBe("PUT");
		calls.push(`put:${id}`);
		uploads.set(id, route.request().postDataBuffer()?.length ?? 0);
		return route.fulfill({ status: 200 });
	});
	await page.route("**/v1/meetings/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (url.pathname === "/v1/meetings/live") {
			const body = request.postDataJSON();
			expect(body.transportMode).toBe("live");
			expect(body.previewEnabled ?? true).toBe(true);
			clientRecordingId = body.clientRecordingId;
			startedAtMs = body.startedAt;
			liveStarted.resolve();
		}
		if (url.pathname === "/v1/meetings/live/current") {
			await liveStarted.promise;
			return route.fulfill({
				json: {
					live: clientRecordingId
						? {
								meetingId,
								clientRecordingId,
								conversationId: conversation.id,
								title: "录音笔记",
								startedAtMs,
								captureState: "recording",
								pausedBy: null,
								endedBy: null,
								photos: [],
								clips,
								transcript: "",
								sources: [
									{
										id: "primary",
										deviceId: "desktop",
										deviceName: "这台电脑",
										role: "primary_audio",
										joinedAt: startedAtMs,
										leftAt: null,
										clockOffsetMs: 0,
									},
									{
										id: "phone",
										deviceId: "other",
										deviceName: "我的 iPhone",
										role: "camera",
										joinedAt: startedAtMs,
										leftAt: null,
										clockOffsetMs: 0,
									},
								],
							}
						: null,
				},
			});
		}
		const photo = /\/photos\/([^/]+)$/.exec(url.pathname);
		if (photo) {
			expect(request.headers()["content-type"]).toContain("image/jpeg");
			const bytes = request.postDataBuffer();
			expect(bytes?.readUInt16BE(0)).toBe(0xffd8);
			return route.fulfill({
				json: {
					clientPhotoId: photo[1],
					elapsedMs: Number(url.searchParams.get("elapsedMs")),
					byteLength: bytes?.length,
				},
			});
		}
		if (url.pathname.endsWith("/live/clips")) {
			expect(request.postDataJSON()).toMatchObject({ sourceId: "primary", contentType: "video/webm" });
			const clipId = `clip-${++signed}`;
			return route.fulfill({
				json: { clipId, objectKey: clipId, uploadUrl: `${url.origin}/recording-test-clip/${clipId}`, headers: {} },
			});
		}
		const commit = /\/clips\/(.+)\/commit$/.exec(url.pathname);
		if (commit) {
			const id = commit[1];
			const { serverAtMs, durationMs, byteLength } = request.postDataJSON();
			expect(serverAtMs).toBeGreaterThanOrEqual(startedAtMs);
			expect(durationMs).toBeGreaterThan(0);
			expect(byteLength).toBeGreaterThan(0);
			expect(uploads.get(id)).toBe(byteLength);
			const clip = { id, sourceId: "primary", objectKey: id, serverAtMs, durationMs, byteLength };
			calls.push(`commit:${id}`);
			clips.push(clip);
			return route.fulfill({ json: clip });
		}
		if (url.pathname.endsWith("/finalize")) {
			expect(request.postDataJSON().photoCount).toBe(1);
			calls.push("finalize");
			return route.fulfill({ json: { id: meetingId, status: "queued" } });
		}
		const segment = /\/segments\/(\d+)$/.exec(url.pathname);
		if (segment) audioParts = Math.max(audioParts, Number(segment[1]) + 1);
		return route.fulfill({
			json: {
				meetingId,
				nextSegmentIndex: audioParts,
				committedThroughSegmentIndex: audioParts - 1,
				transcript: audioParts > 0 ? caption : "",
				captureState: "recording",
				lastClientSeenAt: Date.now(),
				errorCode: null,
				recording: true,
				previewEnabled: true,
			},
		});
	});

	await page.goto("/messages/main");
	await page.getByRole("button", { name: "添加附件" }).click();
	await page.getByRole("button", { name: "录音笔记", exact: true }).click();
	const panel = page.locator("[data-recording-panel]");
	await expect(page.getByRole("tab", { name: "录音笔记", exact: true })).toBeVisible();
	await expect(panel).toHaveAccessibleName("录音笔记");
	await expect(panel.getByRole("heading")).toHaveCount(0);
	const footer = panel.locator("footer");
	const visual = panel.getByRole("radio", { name: /^画面/ });
	const speech = panel.getByRole("radio", { name: "转写", exact: true });
	const stage = panel.getByRole("region", { name: "本机画面预览" });
	await expect(stage).toHaveCount(0);
	await expect(panel.locator(".meeting-screen-dock")).toHaveCount(0);
	await expect(panel.getByText("2 台设备", { exact: true })).toHaveCount(0);
	await visual.click();
	await stage.getByRole("button", { name: "选择窗口或屏幕" }).click();
	await expect(stage.getByText("仅预览", { exact: true })).toBeVisible();
	expect(calls).toEqual([]);
	await speech.click();
	await expect(stage).toHaveCount(0);
	await expect(panel.getByText("仅预览", { exact: true })).toBeVisible();
	await visual.click();
	await stage.getByRole("button", { name: "添加画面" }).click();
	await expect(stage.getByText("我的 iPhone")).toHaveCount(0);
	await expect(stage.getByRole("menu")).toHaveCount(0);
	await expect(stage.getByText("仅预览", { exact: true })).toHaveCount(2);
	await expect(stage.locator("video")).toHaveCount(2);
	const firstScreen = stage.getByRole("group", { name: displays[0], exact: true });
	const secondScreen = stage.getByRole("group", { name: displays[1], exact: true });
	const previewHeight = await firstScreen.evaluate((element) => element.clientHeight);
	await firstScreen.getByRole("button", { name: "截图", exact: true }).click();
	await expect(stage.getByText("截图已加入录音。")).toHaveClass(/sr-only/);
	expect(await firstScreen.evaluate((element) => element.clientHeight)).toBe(previewHeight);
	await firstScreen.getByRole("button", { name: "录屏", exact: true }).click();
	await expect(firstScreen.getByText("正在录屏")).toBeVisible();
	await expect(secondScreen.getByText("仅预览")).toBeVisible();
	await secondScreen.getByRole("button", { name: "录屏", exact: true }).click();
	const recordingLabels = stage.getByText("正在录屏", { exact: true });
	await expect(recordingLabels).toHaveCount(2);
	await expect(recordingLabels.first()).toBeVisible();
	await expect(recordingLabels.last()).toBeVisible();
	await expect(panel.locator(".meeting-recording-status").getByText("正在录音", { exact: true })).toBeVisible();
	for (const display of displays) {
		const name = stage.getByTitle(display, { exact: true });
		await expect(name).toHaveText(display);
		await expect(name).toHaveCSS("white-space", "nowrap");
		await expect(name).toHaveCSS("text-overflow", "ellipsis");
		expect(
			await name.evaluate((element) => {
				const range = document.createRange();
				range.selectNodeContents(element);
				const lines = new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
				return { lines, clipped: element.scrollWidth > element.clientWidth };
			}),
		).toEqual({ lines: 1, clipped: true });
	}
	for (const source of [firstScreen, secondScreen]) {
		const bounds = await source.evaluate((element) => {
			const video = element.querySelector("video")?.getBoundingClientRect();
			const header = element.querySelector(".meeting-local-media-label")?.getBoundingClientRect();
			const controls = element.querySelector(".meeting-screen-actions")?.getBoundingClientRect();
			if (!video || !header || !controls) return false;
			return (
				header.top >= video.top - 1 &&
				controls.bottom <= video.bottom + 1 &&
				header.bottom < controls.top &&
				Math.abs(element.clientHeight - video.height) <= 1
			);
		});
		expect(bounds).toBe(true);
	}
	const snapshotButton = firstScreen.getByRole("button", { name: "截图", exact: true });
	await snapshotButton.hover();
	await expect(snapshotButton).toHaveCSS("color", "rgb(255, 255, 255)");
	await expect(snapshotButton).toHaveCSS("background-color", /rgba\(0, 0, 0,/);
	const videos = stage.locator("video");
	const playback = () =>
		videos.evaluateAll((elements) => Math.min(...elements.map((video) => (video as HTMLVideoElement).currentTime)));
	const start = await playback();
	await expect.poll(playback).toBeGreaterThan(start + 0.5);
	await expect(footer.getByRole("button", { name: "录屏", exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("two-local-screens.png"), animations: "disabled", scale: "css" });
	await speech.click();
	await expect(stage).toHaveCount(0);
	await expect(panel.getByRole("log").getByText(caption, { exact: true })).toBeVisible();
	await expect(panel.getByText("录屏中", { exact: true })).toBeVisible();
	await visual.click();
	await expect(stage).toBeVisible();
	await expect(recordingLabels).toHaveCount(2);
	await firstScreen.getByRole("button", { name: `停止录屏 · ${displays[0]}`, exact: true }).click();
	await expect.poll(() => clips.length).toBe(1);
	await expect(stage.locator("video")).toHaveCount(1);
	await expect(stage.locator("..").locator(".meeting-transcript-clip")).toHaveCount(1);
	await panel.getByRole("button", { name: "结束录音", exact: true }).click();
	await page.getByRole("button", { name: "继续录音", exact: true }).click();
	await expect(stage.locator("video")).toHaveCount(1);
	expect(clips).toHaveLength(1);
	await panel.getByRole("button", { name: "结束录音", exact: true }).click();
	await page
		.getByRole("dialog", { name: "结束这次录音？", exact: true })
		.getByRole("button", { name: "结束录音", exact: true })
		.click();
	await expect.poll(() => calls).toEqual(["put:clip-1", "commit:clip-1", "put:clip-2", "commit:clip-2", "finalize"]);
	await expect(panel).toHaveCount(0);
});

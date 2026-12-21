import { devices, expect, test } from "@playwright/test";
import type { MeetingRecord, Message } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({
	...phone,
	reducedMotion: "reduce",
	launchOptions: {
		args: [
			"--disable-gpu",
			"--disable-software-rasterizer",
			"--no-zygote",
			"--use-fake-device-for-media-stream",
			"--use-fake-ui-for-media-stream",
		],
	},
});

test("live recording keeps audio and consecutive photos through reconnect and ends with one task", async ({
	page,
}, info) => {
	await page.addInitScript(() => {
		let locationRequests = 0;
		const blocked = () => {
			locationRequests++;
			throw new Error("Unexpected coordinate collection");
		};
		Object.defineProperties(navigator.geolocation, {
			getCurrentPosition: { value: blocked },
			watchPosition: { value: blocked },
		});
		Object.defineProperty(window, "locationRequests", { get: () => locationRequests });
	});
	const notices: Message[] = [];
	const api = await isolateChat(page, { items: notices });
	const id = "mtg-live-check";
	const recorded = new Set<number>();
	const acceptedPhotoIds = new Set<string>();
	const photoTimes = new Map<string, number>();
	let clientId = "";
	let startedAt = 0;
	let offline = false;
	let acceptedButLost = false;
	let firstRequestRejected = false;
	let releaseTranscript = false;
	let finalizations = 0;
	let finalResponse: MeetingRecord | null = null;
	const finalization = Promise.withResolvers<void>();
	const caption = "先验证断网恢复，再检查手机端的录音体验。";
	const notice = {
		...message("meeting-live-notice-08", "", true),
		meeting: { id, title: "录音笔记" },
	};

	function progress() {
		return {
			meetingId: id,
			nextSegmentIndex: recorded.size,
			committedThroughSegmentIndex: releaseTranscript && recorded.size >= 2 ? recorded.size - 1 : -1,
			transcript: releaseTranscript && recorded.size >= 2 ? caption : "",
			errorCode: null,
			captureState: "recording",
			lastClientSeenAt: Date.now(),
			recording: finalResponse === null,
			previewEnabled: true,
		};
	}
	await page.route("**/v1/meetings/**", async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (offline) return route.abort("internetdisconnected");
		if (url.pathname === "/v1/meetings/live") {
			const input = request.postDataJSON();
			expect(input).toMatchObject({ conversationId: conversation.id, transportMode: "live" });
			expect(input.previewEnabled ?? true).toBe(true);
			if (clientId) expect(input.clientRecordingId).toBe(clientId);
			clientId = input.clientRecordingId;
			startedAt = input.startedAt;
		}
		if (url.pathname.endsWith("/cursor")) {
			const input = request.postDataJSON();
			expect(input.previewEnabled ?? true).toBe(true);
		}
		const segment = /\/segments\/(\d+)$/.exec(url.pathname);
		if (segment) {
			const index = Number(segment[1]);
			const audio = request.postDataBuffer();
			expect(audio?.toString("ascii", 0, 4)).toBe("RIFF");
			expect(audio?.toString("ascii", 8, 12)).toBe("WAVE");
			expect(index).toBeLessThanOrEqual(recorded.size);
			if (index === 0 && !firstRequestRejected) {
				firstRequestRejected = true;
				return route.fulfill({ status: 503, json: { error: { code: "upstream_unavailable" } } });
			}
			recorded.add(index);
			if (!acceptedButLost && index === 1) {
				acceptedButLost = true;
				return route.abort("connectionreset");
			}
		}
		const photo = /\/photos\/([^/]+)$/.exec(url.pathname);
		if (photo) {
			expect(request.headers()["content-type"]).toContain("image/jpeg");
			const elapsedMs = Number(url.searchParams.get("elapsedMs"));
			expect(elapsedMs).toBeGreaterThan(0);
			const clientPhotoId = photo[1] ?? "";
			photoTimes.set(clientPhotoId, elapsedMs);
			acceptedPhotoIds.add(clientPhotoId);
			return route.fulfill({
				json: {
					clientPhotoId,
					elapsedMs: Number(url.searchParams.get("elapsedMs")),
					byteLength: request.postDataBuffer()?.length,
				},
			});
		}
		if (url.pathname.endsWith("/finalize")) {
			const input = request.postDataJSON();
			for (const field of ["locality", "latitude", "longitude", "coordinates"]) expect(input).not.toHaveProperty(field);
			expect(input).toMatchObject({ segmentCount: recorded.size, photoCount: acceptedPhotoIds.size, state: "ended" });
			finalizations++;
			await finalization.promise;
			finalResponse = {
				id,
				clientRecordingId: clientId,
				conversationId: conversation.id,
				title: "录音笔记",
				sourceState: "ended",
				startedAt,
				endedAt: input.endedAt,
				durationMs: input.endedAt - startedAt,
				uploadedDurationMs: input.endedAt - startedAt,
				status: "summarizing",
				segments: [],
				batches: [],
				transcript: caption,
				summary: null,
				summaryRunId: null,
				resultMessageId: null,
				failedStage: null,
				errorCode: null,
			};
			notices.push(notice);
			const result = await route.fulfill({ json: finalResponse });
			api.create(notice);
			return result;
		}
		await route.fulfill({ json: progress() });
	});

	await page.goto("/messages/main");
	await page.getByRole("button", { name: "添加附件" }).click();
	await page.getByRole("button", { name: "录音笔记", exact: true }).click();

	const recorder = page.locator("[data-recording-panel]");
	const recordingPage = page.getByRole("dialog", { name: "录音笔记", exact: true }).filter({ has: recorder });
	await expect(recorder).toBeVisible();
	await expect(recordingPage.getByText("录音笔记", { exact: true })).toBeVisible();
	await expect(recorder.getByRole("heading")).toHaveCount(0);
	await expect(recorder.getByText("等待上传第一段录音…")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("00-waiting-upload.png"), animations: "disabled", scale: "css" });
	await expect(recorder.getByText("录音同步失败，正在重试。")).toBeVisible({ timeout: 15000 });
	await expect.poll(() => recorded.size, { timeout: 15000 }).toBeGreaterThan(0);
	await expect(recorder.getByText("音频已送达，等待转写…")).toHaveCount(0);
	await page.screenshot({
		path: info.outputPath("00-waiting-transcription.png"),
		animations: "disabled",
		scale: "css",
	});
	releaseTranscript = true;
	await expect(recorder.getByRole("button", { name: "暂停录音" })).toHaveCount(0);
	await expect(recorder.getByText(caption)).toBeVisible({ timeout: 20_000 });
	await expect(recorder.locator("footer").getByRole("button", { name: "实时转写", exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("01-live-default.png"), animations: "disabled", scale: "css" });
	const beforeExtraAudio = recorded.size;
	await expect.poll(() => recorded.size).toBeGreaterThan(beforeExtraAudio);

	offline = true;
	await page.evaluate(() => {
		Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
		window.dispatchEvent(new Event("offline"));
	});
	await expect(recorder.getByText("网络已断开，联网后自动同步。")).toBeVisible();
	await page.screenshot({ path: info.outputPath("02-offline.png"), animations: "disabled", scale: "css" });
	await recorder.locator(".meeting-recording-actions").getByRole("button", { name: "摄像头", exact: true }).click();
	const shutter = page.locator(".meeting-camera").getByRole("button", { name: "拍摄照片" });
	await expect(shutter).toBeEnabled();
	await page.screenshot({ path: info.outputPath("03-camera.png"), animations: "disabled", scale: "css" });
	const track = await page.locator(".meeting-camera video").evaluateHandle((video: HTMLVideoElement) => {
		const stream = video.srcObject as MediaStream;
		if (stream.getAudioTracks().length) throw new Error("The camera must not capture audio");
		return stream.getVideoTracks()[0];
	});
	await shutter.click();
	await expect(shutter).toBeEnabled();
	await expect(shutter).toBeVisible();
	expect(
		await page.locator(".meeting-camera video").evaluate((video: HTMLVideoElement, expected) => {
			return (video.srcObject as MediaStream).getVideoTracks()[0] === expected && expected.readyState === "live";
		}, track),
	).toBe(true);
	await shutter.click();
	await expect(shutter).toBeEnabled();
	await page.locator(".meeting-camera").getByRole("button", { name: "关闭", exact: true }).click();
	await expect(recorder.getByRole("img", { name: /录音照片/ })).toHaveCount(2);
	await expect.poll(() => track.evaluate((part) => part.readyState)).toBe("ended");
	await page.screenshot({ path: info.outputPath("04-photo.png"), animations: "disabled", scale: "css" });

	await page.evaluate(() => {
		const media = navigator.mediaDevices;
		const request = media.getUserMedia.bind(media);
		media.getUserMedia = (constraints) =>
			constraints?.video
				? Promise.reject(new DOMException("Denied by fixture", "NotAllowedError"))
				: request(constraints);
	});
	await recorder.locator(".meeting-recording-actions").getByRole("button", { name: "摄像头", exact: true }).click();
	await expect(page.getByText("未获得相机权限，录音仍在继续。")).toBeVisible();
	await expect(page.locator(".meeting-camera").getByRole("button", { name: "拍摄照片" })).toBeDisabled();
	await page.screenshot({ path: info.outputPath("06-camera-denied.png"), animations: "disabled", scale: "css" });
	await page.locator(".meeting-camera").getByRole("button", { name: "关闭", exact: true }).click();

	offline = false;
	await page.evaluate(() => {
		Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
		window.dispatchEvent(new Event("online"));
	});
	await expect.poll(() => recorded.size, { timeout: 20_000 }).toBeGreaterThan(1);
	await expect(recorder.getByText("网络已断开，联网后自动同步。")).toHaveCount(0, { timeout: 15_000 });
	await recordingPage.getByRole("button", { name: "返回", exact: true }).click();
	const compact = page.locator(".meeting-capsule");
	await expect(compact.getByText(caption)).toHaveCount(0);
	await expect(compact.getByText("正在听", { exact: true })).toBeVisible();
	await expect(compact.getByRole("status", { name: "录制时长" })).toHaveCSS("white-space", "nowrap");
	await expect
		.poll(async () => {
			const [box, avatar] = await Promise.all([
				compact.boundingBox(),
				page.locator("[data-chat-agent-avatar]").boundingBox(),
			]);
			return Boolean(
				box &&
					avatar &&
					Math.abs(box.x + box.width / 2 - avatar.x - avatar.width / 2) < 1 &&
					box.y >= avatar.y + avatar.height,
			);
		})
		.toBe(true);
	await page.screenshot({ path: info.outputPath("05-collapsed.png"), animations: "disabled", scale: "css" });
	await page.getByRole("button", { name: "展开录音" }).click();
	await recorder.getByRole("button", { name: "结束录音" }).click();
	await page
		.getByRole("dialog", { name: "结束这次录音？", exact: true })
		.getByRole("button", { name: "结束录音", exact: true })
		.click();
	const localNote = page.locator('article[data-message-sender="self"] [data-meeting-task-card]');
	try {
		await expect(localNote).toHaveCount(1);
		await expect(localNote.getByRole("status")).toHaveText(/等待上传|正在上传已保存音频/);
		await expect(page.getByRole("button", { name: "查看录音笔记 · 录音笔记" })).toHaveCount(0);
		await page.screenshot({
			path: info.outputPath("07-stopped-upload-pending.png"),
			animations: "disabled",
			scale: "css",
		});
		await page.getByRole("button", { name: "持续关注", exact: true }).click();
		await expect(page.getByRole("heading", { name: "持续关注", exact: true })).toBeVisible();
		// Pending recordings belong to the original chat. Switching tabs must not lose or duplicate one.
		await expect(page.locator("[data-meeting-task-card]")).toHaveCount(0);
		await page.getByRole("button", { name: "聊天", exact: true }).click();
		await expect(localNote).toHaveCount(1);
		await expect(localNote.getByRole("status")).toBeVisible();
		await expect(localNote.getByRole("status")).toHaveText(/等待上传|正在上传已保存音频/);
		await page.screenshot({
			path: info.outputPath("08-upload-pending-after-return.png"),
			animations: "disabled",
			scale: "css",
		});
	} finally {
		finalization.resolve();
	}
	await expect(page.getByRole("button", { name: "查看录音笔记 · 录音笔记" })).toHaveCount(1, { timeout: 20_000 });
	await expect(page.locator("[data-meeting-task-card]")).toHaveCount(1);
	expect(finalizations).toBe(1);
	expect(await page.evaluate(() => (window as unknown as { locationRequests: number }).locationRequests)).toBe(0);
	expect(acceptedPhotoIds.size).toBe(2);
	const offsets = [...photoTimes.values()];
	expect(offsets).toHaveLength(2);
	expect(offsets[1]).toBeGreaterThanOrEqual(offsets[0]);
	expect(api.sent).toEqual([]);
});

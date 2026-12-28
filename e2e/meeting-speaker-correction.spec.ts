import { devices, expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({
	...phone,
	reducedMotion: "reduce",
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("a late speaker correction replaces the provisional sentence without repeating it", async ({ page }, info) => {
	await isolateChat(page, { items: [] });
	const original = "为什么会这样？";
	let transcript = "";
	let recorded = 0;
	let sent = false;
	await page.route("**/v1/meetings/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		const segment = /\/segments\/(\d+)$/.exec(path);
		if (segment) recorded = Math.max(recorded, Number(segment[1]) + 1);
		return route.fulfill({
			json: {
				meetingId: "speaker-correction-fixture",
				nextSegmentIndex: recorded,
				committedThroughSegmentIndex: recorded - 1,
				transcript,
				captureState: "recording",
				lastClientSeenAt: Date.now(),
				errorCode: null,
				recording: true,
				previewEnabled: true,
				previewTransport: "stream",
			},
		});
	});
	await page.routeWebSocket("**/v1/audio/transcriptions/realtime?*", (socket) => {
		let sessionId: string | undefined;
		socket.onMessage((raw) => {
			if (typeof raw === "string") {
				const req = JSON.parse(raw);
				if (req.type === "start") {
					sessionId = req.sessionId;
					socket.send(JSON.stringify({ type: "ready", sessionId, startMs: 0, durableThroughMs: 0 }));
				}
				return;
			}
			if (!sessionId || sent) return;
			sent = true;
			socket.send(
				JSON.stringify({
					type: "transcript",
					sessionId,
					sentenceId: 1,
					text: original,
					final: true,
					startMs: 0,
					endMs: 1000,
				}),
			);
		});
	});
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "添加附件" }).click();
	await page.getByRole("button", { name: "录音笔记", exact: true }).click();
	const log = page.locator("[data-recording-panel]").getByRole("log");
	await expect(log.getByText(original, { exact: true })).toHaveCount(1, { timeout: 12_000 });
	transcript = [
		`00:00:00.000–00:00:01.000 第1段说话人1：${original}`,
		"00:00:02.000–00:00:03.000 第1段说话人2：这样看就顺了。",
	].join("\n");
	const speakers = log.locator(".meeting-transcript-meta > span");
	await expect(speakers).toHaveText(["说话人 1", "说话人 2"], { timeout: 12_000 });
	await expect(speakers.first()).toBeVisible();
	await expect(log.getByRole("combobox", { name: "选择正确的说话人 · 00:00" })).toHaveValue("1");
	await expect(log.getByRole("combobox", { name: "选择正确的说话人 · 00:02" })).toHaveValue("2");
	await expect(log.getByText(original, { exact: false })).toHaveCount(1);
	await expect(log.getByText("这样看就顺了。", { exact: false })).toBeVisible();
	await page.screenshot({ path: info.outputPath("speaker-correction.png"), animations: "disabled", scale: "css" });
});

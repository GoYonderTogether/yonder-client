import { expect, test } from "@playwright/test";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { conversation, isolateChat } from "./chat-fixture.ts";

test("remote capture reports interruptions, lost contact and a pending stop", async ({ page }, info) => {
	await isolateChat(page);
	const scene: MeetingLiveCurrent = {
		meetingId: "remote",
		conversationId: conversation.id,
		title: "录音笔记",
		serverAtMs: Date.now(),
		startedAtMs: Date.now() - 300000,
		captureState: "paused",
		pausedBy: null,
		endedBy: null,
		captureInterrupted: true,
		captureConfirmedAt: Date.now(),
		sources: [
			{
				id: "primary",
				deviceId: "phone",
				deviceName: "iPhone",
				role: "primary_audio",
				joinedAt: Date.now() - 300000,
				leftAt: null,
				clockOffsetMs: 0,
			},
		],
		photos: [],
		clips: [],
		transcript: "",
	};
	let ended = false;
	await page.route("**/v1/meetings/**", async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/live/current")) return route.fulfill({ json: { live: ended ? null : scene } });
		if (path.endsWith("/live/state")) {
			ended = true;
			return route.fulfill({ json: { captureState: "ended", pausedBy: null, endedBy: "viewer", stopRequested: true } });
		}
		return route.fallback();
	});
	await page.goto("/messages/main");
	const capsule = page.getByRole("button", { name: "展开录音" });
	await expect(capsule).toContainText("录音已中断");
	await page.screenshot({ animations: "disabled", path: info.outputPath("interrupted.png") });
	scene.captureState = "recording";
	scene.captureInterrupted = false;
	scene.captureConfirmedAt = Date.now() - 180000;
	await page.reload();
	await expect(capsule).toContainText("录音状态待确认");
	await page.screenshot({ animations: "disabled", path: info.outputPath("unknown.png") });
	await capsule.click();
	const panel = page.locator("[data-recording-panel]");
	await expect(panel.locator("header")).toContainText("录音状态待确认");
	await page.screenshot({ animations: "disabled", path: info.outputPath("panel.png") });
	await panel.getByRole("button", { name: "结束录音", exact: true }).click();
	await page
		.getByRole("dialog", { name: "结束这次录音？" })
		.getByRole("button", { name: "结束录音", exact: true })
		.click();
	await expect(panel).toHaveCount(0);
	await expect(page.getByText("已请求结束，等待录音设备同步")).toBeVisible();
	await page.screenshot({ animations: "disabled", path: info.outputPath("saving.png") });
});

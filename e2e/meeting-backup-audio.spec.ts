import { devices, expect, test } from "@playwright/test";
import type { MeetingLiveCurrent } from "@yonder/protocol";
import { conversation, isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({
	...phone,
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("the second device records durable WAV parts into the existing note and stops locally", async ({ page }, info) => {
	await isolateChat(page);
	const meetingId = "existing-note";
	const sourceId = "phone-backup";
	const startedAtMs = Date.now() - 10_000;
	const scene: MeetingLiveCurrent = {
		meetingId,
		conversationId: conversation.id,
		title: "Meeting",
		startedAtMs,
		captureState: "recording",
		pausedBy: null,
		endedBy: null,
		photos: [],
		clips: [],
		transcript: "",
		sources: [
			{
				id: "mac-primary",
				deviceId: "mac",
				deviceName: "MacBook",
				role: "primary_audio",
				joinedAt: startedAtMs,
				leftAt: null,
				clockOffsetMs: 0,
			},
		],
	};
	const uploaded: number[] = [];
	const roles: string[] = [];
	const accidentalStartsOrSeals: string[] = [];
	function progress() {
		return {
			meetingId,
			recording: true,
			captureState: "recording",
			nextSegmentIndex: uploaded.length,
			committedThroughSegmentIndex: -1,
			lastClientSeenAt: Date.now(),
			transcript: "",
			errorCode: null,
		};
	}
	await page.route("**/v1/meetings/**", async (route) => {
		const { pathname, searchParams } = new URL(route.request().url());
		if (pathname.endsWith("/live/current")) return route.fulfill({ json: { live: scene } });
		if (pathname.endsWith("/live/sources")) {
			const input = route.request().postDataJSON();
			roles.push(input.role);
			return route.fulfill({
				json: {
					sourceId,
					serverAtMs: Date.now(),
					sources: [
						...scene.sources,
						{
							id: sourceId,
							deviceId: input.deviceId,
							deviceName: input.deviceName,
							role: input.role,
							joinedAt: Date.now(),
							leftAt: null,
							clockOffsetMs: 0,
						},
					],
				},
			});
		}
		if (pathname.endsWith(`/live/sources/${sourceId}`)) return route.fulfill({ json: { sources: scene.sources } });
		if (pathname === `/v1/meetings/${meetingId}/live`) {
			expect(searchParams.get("source")).toBe(sourceId);
			return route.fulfill({ json: progress() });
		}
		const segment = /^\/v1\/meetings\/existing-note\/live\/segments\/(\d+)$/.exec(pathname);
		if (segment) {
			expect(searchParams.get("source")).toBe(sourceId);
			expect(Number(searchParams.get("capturedAtMs"))).toBeGreaterThan(startedAtMs);
			expect(route.request().postDataBuffer()?.toString("ascii", 0, 4)).toBe("RIFF");
			expect(route.request().postDataBuffer()?.toString("ascii", 8, 12)).toBe("WAVE");
			expect(Number(segment[1])).toBe(uploaded.length);
			uploaded.push(Number(segment[1]));
			return route.fulfill({ json: progress() });
		}
		if (/\/live(?:\/state|\/finalize)?$/.test(pathname) && route.request().method() === "POST")
			accidentalStartsOrSeals.push(pathname);
		return route.fallback();
	});
	await page.route("**/v1/devices", (route) =>
		route.fulfill({
			json: {
				items: [
					{ id: "desktop", name: "MacBook", status: "online" },
					{ id: "other", name: "Windows", status: "offline" },
				],
			},
		}),
	);
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "展开录音" }).click();
	const panel = page.locator("[data-recording-panel]");
	const start = panel.getByRole("button", { name: "也用这台录音" });
	await expect(start).toBeVisible();
	const devicesButton = panel.locator("header .meeting-recording-device-trigger");
	const menu = panel.locator(".meeting-recording-devices");
	await devicesButton.click();
	await expect(menu.getByText("在线", { exact: true })).toBeVisible();
	await expect(menu.getByText("离线", { exact: true })).toBeVisible();
	await expect(menu.getByText("Windows")).toBeVisible();
	await page.screenshot({ path: info.outputPath("observer-devices.png") });
	await devicesButton.press("Escape");
	await expect(menu).toHaveCount(0);
	expect(roles).toEqual([]);
	await start.click();
	await expect(panel.getByRole("button", { name: "停止本机录音" })).toBeVisible();
	await devicesButton.click();
	await expect(menu.getByText("备份，不转写")).toBeVisible();
	await devicesButton.press("Escape");
	await expect.poll(() => uploaded.length, { timeout: 15_000 }).toBeGreaterThan(0);
	await panel.getByRole("button", { name: "停止本机录音" }).click();
	await expect(start).toBeVisible();
	await expect(panel).toBeVisible();
	expect(roles).toEqual(["backup_audio", "backup_audio", "backup_audio"]);
	expect(accidentalStartsOrSeals).toEqual([]);
});

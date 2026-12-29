import { devices, expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 13"];

test.use({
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

for (const mobile of [false, true]) {
	test.describe(mobile ? "iPhone-sized recording" : "desktop recording", () => {
		test.use(mobile ? iphone : { viewport: { width: 1180, height: 820 } });

		test("advances audio samples and adds a compact photo without introducing control labels", async ({
			page,
		}, info) => {
			await isolateChat(page, { items: [] });
			await page.route("**/v1/storage/quota", (route) =>
				route.fulfill({
					json: {
						attachments: { limitBytes: 3 * 1024 ** 3, usedBytes: 0 },
						meetings: { limitBytes: 7 * 1024 ** 3, usedBytes: 1024 ** 3 },
						maxAttachmentBytes: 50 * 1024 ** 2,
					},
				}),
			);
			await page.addInitScript(() => {
				// Fixture input to the real recorder's level reader, not a UI mock that supplies bars.
				const readings = [0, 0.035, 0.14, 0.46, 0.28, 0.64, 0.33, 0.19, 0.045, 0, 0.07, 0.31, 0.16, 0.08, 0.02];
				let index = 0;
				AnalyserNode.prototype.getFloatTimeDomainData = (buffer) => {
					buffer.fill(0);
					buffer[0] = readings[index++ % readings.length] ?? 0;
				};
			});
			let audioCount = 0;
			let photoElapsed = 0;
			let late = false;
			const lateSpeech = "稍后补上的一句，应该排在照片后面。";
			const lastSpeechEndMs = 5_100;
			const elapsed = (ms: number) => new Date(ms).toISOString().slice(11, 23);
			const speech = [
				"这周先把手机端的录音流程走一遍。",
				"现场记下容易卡住的地方。",
				"拍一张照片，留在这段录音里。",
				"我说的「归属待确认」是另一个议题。",
			];
			const transcript = [
				`00:00:00.500–00:00:01.300 第1段说话人1：${speech[0]}`,
				`00:00:01.600–00:00:03.500 第1段说话人1：${speech[1]}`,
				`00:00:03.900–${elapsed(lastSpeechEndMs)} 归属待确认：${speech[2]}`,
				"第2段 · 说话人归属待确认",
				speech[3],
			].join("\n");
			await page.route("**/v1/meetings/**", (route) => {
				const path = new URL(route.request().url()).pathname;
				const segment = /\/segments\/(\d+)$/.exec(path);
				if (segment) audioCount = Math.max(audioCount, Number(segment[1]) + 1);
				return route.fulfill({
					json: path.endsWith("/finalize")
						? { id: "visual-recording", status: "summarizing" }
						: {
								meetingId: "visual-recording",
								nextSegmentIndex: audioCount,
								committedThroughSegmentIndex: audioCount - 1,
								transcript: audioCount
									? late && photoElapsed && audioCount * 4_000 >= photoElapsed + 2_000
										? `${transcript}\n${elapsed(photoElapsed + 1000)}–${elapsed(photoElapsed + 2000)} 第3段说话人1：${lateSpeech}`
										: transcript
									: "",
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
			const dialog = page.locator("[data-recording-panel]");
			await expect(dialog).toBeVisible();
			await expect(dialog.getByText("会议媒体剩余 6 GiB / 7 GiB", { exact: true })).toHaveCount(0);
			await expect(dialog.getByRole("textbox")).toHaveCount(0);
			await expect(dialog.locator("header").getByText("正在录音", { exact: true })).toBeVisible();
			await expect(dialog.locator(".meeting-recording-dot")).toHaveCount(0);
			const samples = dialog.locator(".meeting-level-bars > span");
			await expect.poll(() => samples.count(), { timeout: 8_000 }).toBeGreaterThan(5);
			const earlySamples = await samples.count();
			await expect.poll(() => samples.count(), { timeout: 10_000 }).toBeGreaterThan(Math.max(45, earlySamples));
			expect(
				await samples.evaluateAll((bars) => new Set(bars.map((bar) => getComputedStyle(bar).height)).size),
			).toBeGreaterThan(4);
			const camera = dialog.locator(".meeting-recording-actions").getByRole("button", { name: "摄像头", exact: true });
			const stop = dialog.getByRole("button", { name: "结束录音", exact: true });
			await expect(camera).toHaveText("");
			await expect(stop).toHaveText("结束");
			const actions = dialog.locator(".meeting-recording-actions");
			const note = actions.getByRole("button", { name: "随手记", exact: true });
			// Resolve the scaled control tokens in the same document as the recorder.
			const control = await actions.evaluate((bar, mobile) => {
				const probe = document.createElement("div");
				probe.style.cssText =
					"position:absolute;visibility:hidden;height:var(--control-md);border-radius:var(--radius-control);color:var(--color-danger)";
				probe.style.width = mobile ? "var(--control-lg)" : "var(--control-md)";
				bar.append(probe);
				const style = getComputedStyle(probe);
				const tokens = { width: style.width, height: style.height, radius: style.borderRadius, danger: style.color };
				probe.remove();
				return tokens;
			}, mobile);
			for (const button of [camera, note, stop]) {
				await expect(button).toHaveCSS("border-radius", control.radius);
				await expect(button).toHaveCSS("height", control.height);
			}
			await expect(camera).toHaveCSS("width", control.width);
			await expect(note).toHaveCSS("width", control.width);
			await expect(stop).toHaveCSS("color", control.danger);
			const [bar, lens, pencil, end] = await Promise.all(
				[actions, camera, note, stop].map((button) => button.boundingBox()),
			);
			if (!bar || !lens || !pencil || !end) throw new Error("Missing recording controls");
			expect(lens.y).toBeCloseTo(end.y, 1);
			expect(pencil.y).toBeCloseTo(end.y, 1);
			expect(lens.x + lens.width).toBeLessThan(pencil.x);
			expect(pencil.x + pencil.width).toBeLessThan(end.x);
			expect(end.width).toBeGreaterThan(lens.width);
			expect(end.x + end.width).toBeCloseTo(bar.x + bar.width, 1);
			await expect(dialog.locator("footer .meeting-recording-device-trigger")).toHaveCount(0);
			await expect(dialog.locator("header .meeting-recording-device-trigger")).toHaveCount(0);
			const visuals = dialog.getByRole("radio", { name: "画面", exact: true });
			await expect(visuals).toHaveCount(mobile ? 0 : 1);
			await expect(dialog.getByRole("radio", { name: "转写", exact: true })).toBeChecked();
			const tabs = await dialog.locator(".meeting-recording-tabs").boundingBox();
			const status = await dialog.locator(".meeting-recording-header-end").boundingBox();
			if (!tabs || !status) throw new Error("Recording header is incomplete");
			expect(tabs.x + tabs.width <= status.x + 1 || tabs.y + tabs.height <= status.y + 1).toBe(true);
			const log = dialog.getByRole("log");
			await expect(log.locator("p")).toHaveText(speech);
			await expect(dialog.locator("footer").getByRole("button", { name: "实时转写", exact: true })).toHaveCount(0);
			// Editable sentences keep their own timestamps and correction controls even for one speaker.
			await expect(log.locator("time")).toHaveText(["00:00", "00:01", "00:03"]);
			await expect(log.locator(".meeting-transcript-meta > span")).toHaveText(["说话人 1", "说话人 1"]);
			for (const time of ["00:00", "00:01"]) {
				await expect(log.getByRole("combobox", { name: `选择正确的说话人 · ${time}` })).toHaveValue("1");
			}
			await expect(log).not.toContainText(/说话人归属待确认|归属待确认：/);
			await page.screenshot({ path: info.outputPath("before-photo.png"), animations: "disabled", scale: "css" });

			await camera.click();
			const shutter = page.locator(".meeting-camera").getByRole("button", { name: "拍摄照片" });
			await expect(shutter).toBeEnabled();
			// Start the photo after the last timed speech so their timeline order is meaningful.
			const clock = dialog.getByLabel("录制时长", { exact: true });
			await expect
				.poll(async () => {
					const fields = (await clock.textContent())?.split(":") ?? [];
					return fields.reduce((seconds, field) => seconds * 60 + Number(field), 0) * 1000;
				})
				.toBeGreaterThan(lastSpeechEndMs);
			await shutter.click();
			await expect(shutter).toBeEnabled();
			await page.locator(".meeting-camera").getByRole("button", { name: "关闭", exact: true }).click();
			const photo = dialog.getByRole("img", { name: /录音照片/ });
			await expect(photo).toBeVisible();
			photoElapsed = await page.evaluate(
				() =>
					new Promise<number>((resolve, reject) => {
						const open = indexedDB.open("yonder-meeting-photos", 1);
						open.onerror = () => reject(open.error);
						open.onsuccess = () => {
							const db = open.result;
							const read = db.transaction("photos").objectStore("photos").getAll();
							read.onerror = () => reject(read.error);
							read.onsuccess = () => {
								db.close();
								resolve(read.result[0]?.elapsedMs ?? 0);
							};
						};
					}),
			);
			expect(photoElapsed).toBeGreaterThan(lastSpeechEndMs);
			late = true;
			await expect(log.getByText(lateSpeech)).toBeVisible({ timeout: 12_000 });
			const photoSeconds = Math.floor(photoElapsed / 1000);
			const photoTime = `${String(Math.floor(photoSeconds / 60)).padStart(2, "0")}:${String(photoSeconds % 60).padStart(2, "0")}`;
			await expect(log.locator(":scope > figure").first().locator("time")).toHaveText(photoTime);
			const rows = log.locator(":scope > div, :scope > figure");
			await expect(rows).toHaveCount(speech.length + 2);
			await expect(rows.nth(speech.length).getByRole("img", { name: /录音照片/ })).toBeVisible();
			await expect(rows.last()).toContainText(lateSpeech);
			const bounds = await photo.boundingBox();
			expect(bounds?.width).toBeGreaterThan(80);
			expect(bounds?.width).toBeLessThanOrEqual(200);
			expect(bounds?.height).toBeLessThanOrEqual(180);
			await dialog.locator(".meeting-transcript").evaluate((scroll) => {
				scroll.scrollTop = 0;
			});
			await page.screenshot({ path: info.outputPath("after-photo.png"), animations: "disabled", scale: "css" });

			const photoButton = log.getByRole("button", { name: /录音照片/ });
			await photoButton.click();
			const gallery = page.locator(".photo-viewer");
			await expect(gallery.getByRole("img")).toBeVisible();
			await gallery.locator("header").getByRole("button", { name: "关闭预览", exact: true }).click();
			await expect(gallery).toHaveCount(0);
			await expect(photoButton).toBeFocused();
			await visuals.click();
			await expect(visuals).toBeChecked();
			await expect(log).toBeHidden();
			const saved = dialog.locator(".meeting-visuals").getByRole("button", { name: /录音照片/ });
			const grid = dialog.locator(".meeting-visual-gallery");
			await expect(dialog.getByRole("heading", { name: "已保存 1" })).toBeVisible();
			await expect(grid.locator("time")).toHaveText(photoTime);
			await expect(grid.getByRole("button", { name: "移除照片" })).toHaveCount(0);
			const thumbnail = await saved.boundingBox();
			const gridBox = await grid.boundingBox();
			if (!thumbnail || !gridBox) throw new Error("Expected a saved thumbnail");
			expect(thumbnail.width).toBeLessThanOrEqual(gridBox.width / 3);
			expect(thumbnail.width).toBeGreaterThan(gridBox.width / 4);
			await saved.click();
			await expect(gallery.locator("header h2")).toHaveText(`录音照片 ${photoTime}`);
			await expect(gallery.getByRole("img")).toBeVisible();
			await gallery.locator("header").getByRole("button", { name: "关闭预览", exact: true }).click();
			await expect(saved).toBeFocused();
			await dialog.getByRole("radio", { name: "纪要", exact: true }).click();
			await expect(dialog.locator(".meeting-live-summary")).toBeVisible();
			await dialog.getByRole("radio", { name: "转写", exact: true }).click();
			await expect(log.getByText(lateSpeech)).toBeVisible();
			await stop.click();
			await page
				.getByRole("dialog", { name: "结束这次录音？", exact: true })
				.getByRole("button", { name: "结束录音", exact: true })
				.click();
			await expect(dialog).toHaveCount(0);
		});
	});
}

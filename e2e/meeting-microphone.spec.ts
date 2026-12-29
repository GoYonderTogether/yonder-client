import { devices, expect, type Locator, type Page, test } from "@playwright/test";
import type { MeetingRecording } from "../apps/web/src/features/meetings/index.ts";
import { isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 13"];

test.use({
	reducedMotion: "reduce",
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const headsetName = "蓝牙耳机麦克风 · 无线降噪头戴式耳机（会议室备用设备）";

async function installMicrophones(page: Page, internalName: string, headsetName: string) {
	await page.addInitScript(
		({ internalName, headsetName }) => {
			const internal = { kind: "audioinput", deviceId: "internal", groupId: "internal", label: internalName };
			const headset = { kind: "audioinput", deviceId: "headset", groupId: "headset", label: headsetName };
			const media = navigator.mediaDevices;
			const getUserMedia = media.getUserMedia.bind(media);
			const opened: string[] = [];
			const tracks = new Map<string, MediaStreamTrack>();
			let connected = false;
			let headsetFails = false;
			Object.defineProperty(media, "enumerateDevices", {
				value: async () => [
					{ ...(connected ? headset : internal), deviceId: "default" },
					internal,
					...(connected ? [headset] : []),
				],
			});
			Object.defineProperty(media, "getUserMedia", {
				value: async ({ audio }: MediaStreamConstraints) => {
					const constraint = typeof audio === "object" ? audio.deviceId : undefined;
					const id =
						typeof constraint === "object" && typeof constraint.exact === "string" ? constraint.exact : "default";
					if (id === "headset" && (!connected || headsetFails))
						throw new DOMException("Unavailable", "NotReadableError");
					const stream = await getUserMedia({ audio: { echoCancellation: true } });
					const track = stream.getAudioTracks()[0];
					const groupId = id === "default" ? (connected ? "headset" : "internal") : id;
					Object.defineProperty(track, "getSettings", { value: () => ({ deviceId: id, groupId }) });
					tracks.set(id, track);
					opened.push(id);
					sessionStorage.setItem("meeting-opened-inputs", opened.join(","));
					return stream;
				},
			});
			window.addEventListener("connect-test-headset", () => {
				connected = true;
			});
			window.addEventListener("block-test-headset", () => {
				headsetFails = true;
			});
			window.addEventListener("allow-test-headset", () => {
				headsetFails = false;
			});
			window.addEventListener("disconnect-test-headset", () => {
				connected = false;
				const track = tracks.get("headset");
				track?.stop();
				track?.dispatchEvent(new Event("ended"));
			});
		},
		{ internalName, headsetName },
	);
}

async function expectSingleRow(dialog: Locator, microphone: Locator) {
	await expect(microphone).toBeVisible();
	const footer = dialog.locator("footer");
	const [timer, bar, buttons] = await Promise.all([
		dialog.locator(".meeting-recording-clock").boundingBox(),
		footer.boundingBox(),
		footer.locator("button:visible:not([role])").evaluateAll((controls) =>
			controls.map((control) => {
				const { left, right, top, height } = control.getBoundingClientRect();
				return { left, right, center: top + height / 2 };
			}),
		),
	]);
	if (!timer || !bar) throw new Error("Missing recording header or footer");
	expect(timer.y + timer.height).toBeLessThan(bar.y);
	expect(buttons.length).toBeGreaterThanOrEqual(3);
	for (const [index, button] of buttons.entries()) {
		expect(button.left).toBeGreaterThanOrEqual(bar.x);
		expect(button.right).toBeLessThanOrEqual(bar.x + bar.width + 1);
		expect(button.left).toBeGreaterThanOrEqual(buttons[index - 1]?.right ?? bar.x);
		expect(Math.abs(button.center - buttons[0].center)).toBeLessThan(2);
	}
	await expect(microphone).not.toHaveText("");
	const icons = footer.locator(".meeting-recording-tool:not(.meeting-recording-end) svg");
	for (const size of await icons.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width))) {
		expect(size).toBeGreaterThanOrEqual(16);
	}
}

for (const mobile of [false, true]) {
	test.describe(mobile ? "iPhone-sized recording" : "desktop recording", () => {
		test.use(mobile ? iphone : { viewport: { width: 1180, height: 820 } });

		test("pins the starting microphone and can switch or reconnect on the same note", async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			await installMicrophones(page, "内置麦克风", headsetName);
			const noteIds = new Set<string>();
			let parts = 0;
			const speech = "这段录音先用电脑的内置麦克风。";
			await page.route("**/v1/meetings/**", (route) => {
				const path = new URL(route.request().url()).pathname;
				const segment = /\/segments\/(\d+)$/.exec(path);
				if (path === "/v1/meetings/live" && route.request().method() === "POST")
					noteIds.add(route.request().postDataJSON().clientRecordingId);
				if (segment) parts = Math.max(parts, Number(segment[1]) + 1);
				return route.fulfill({
					json: path.endsWith("/finalize")
						? { id: "mic-switch-note", status: "queued" }
						: {
								meetingId: "mic-switch-note",
								nextSegmentIndex: parts,
								committedThroughSegmentIndex: parts - 1,
								transcript: parts ? `00:00:00.100–00:00:01.500 第1段说话人1：${speech}` : "",
								errorCode: null,
								captureState: "recording",
								lastClientSeenAt: Date.now(),
								recording: true,
							},
				});
			});
			const opened = () => page.evaluate(() => sessionStorage.getItem("meeting-opened-inputs"));
			const signal = (event: string) => page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
			const recording = () =>
				page.evaluate(
					() =>
						new Promise<MeetingRecording>((resolve, reject) => {
							const open = indexedDB.open("yonder-meeting-recorder", 1);
							open.onerror = () => reject(open.error);
							open.onsuccess = () => {
								const db = open.result;
								const read = db.transaction("records").objectStore("records").getAll();
								read.onerror = () => reject(read.error);
								read.onsuccess = () => {
									db.close();
									resolve(read.result[0]);
								};
							};
						}),
				);
			await page.goto("/messages/main");
			await page.getByRole("button", { name: "添加附件" }).click();
			await page.getByRole("button", { name: "录音笔记", exact: true }).click();
			const dialog = page.locator("[data-recording-panel]");
			await expect(dialog).toHaveAccessibleName("录音笔记");
			const microphone = dialog.getByRole("button", { name: /^麦克风：/ });
			const menu = page.getByRole("menu", { name: "选择麦克风" });
			const internal = menu.getByRole("menuitemradio", { name: "内置麦克风" });
			const headset = menu.getByRole("menuitemradio", { name: headsetName, exact: true });
			await expect(dialog.locator(".meeting-microphone-picker")).toHaveText("内置麦克风");
			await expect(microphone).toHaveCount(0);
			await expect(dialog.getByText(speech)).toBeVisible({ timeout: 15_000 });
			if (mobile) {
				const pencil = dialog.getByRole("button", { name: "随手记", exact: true });
				await pencil.tap();
				const editor = dialog.getByRole("textbox", { name: "随手记" });
				await expect(editor).toBeFocused();
				await editor.fill("保留草稿");
				const height = 335;
				const keyboard = (visibleHeight: number) =>
					page.evaluate((visibleHeight) => {
						window.dispatchEvent(
							new CustomEvent("yonder-keyboard", { detail: { height: innerHeight - visibleHeight } }),
						);
					}, visibleHeight);
				await keyboard(height);
				await expect
					.poll(async () => dialog.locator("footer").evaluate((bar) => bar.getBoundingClientRect().bottom))
					.toBeLessThanOrEqual(height + 1);
				await expect(dialog.getByText(speech)).toBeInViewport({ ratio: 0.99 });
				await expect(editor).toBeFocused();
				await dialog.getByRole("button", { name: "收起随手记" }).tap();
				await keyboard(page.viewportSize()?.height ?? height);
				await expect(editor).toHaveCount(0);
				await pencil.tap();
				await expect(editor).toHaveValue("保留草稿");
				await page.keyboard.press("Escape");
				await expect(editor).toHaveCount(0);
			}
			const original = await recording();
			await signal("connect-test-headset");
			await expect(microphone).toHaveAccessibleName("麦克风：内置麦克风", { timeout: 8000 });
			await microphone.click();
			await expect(internal).toHaveAttribute("aria-checked", "true");

			await expect(headset).toBeVisible();
			await expect(internal).toHaveAttribute("aria-checked", "true");
			expect(await opened()).toBe("default,internal");
			await expectSingleRow(dialog, microphone);
			await page.screenshot({ path: info.outputPath("microphone-picker.png"), animations: "disabled", scale: "css" });
			if (!mobile) {
				await page.keyboard.press("Escape");
				await expect(menu).toHaveCount(0);
				await expect(microphone).toBeFocused();
				await microphone.click();
				await signal("block-test-headset");
				await headset.click();
				await expect(page.getByRole("status").filter({ hasText: "无法切换麦克风" })).toBeVisible();
				await signal("allow-test-headset");
				await microphone.click();
				await expect(internal).toHaveAttribute("aria-checked", "true");
			}
			await headset.click();
			await expect.poll(opened).toBe("default,internal,headset");
			await expect(microphone).toHaveAccessibleName(`麦克风：${headsetName}`);

			await expectSingleRow(dialog, microphone);
			await expect(menu).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("microphone-switched.png"), animations: "disabled", scale: "css" });
			await microphone.click();
			await expect(headset).toHaveAttribute("aria-checked", "true");
			await expect
				.poll(async () => (await recording()).segments.length, { timeout: 15_000 })
				.toBeGreaterThan(original.segments.length);
			expect((await recording()).id).toBe(original.id);
			expect(noteIds).toEqual(new Set([original.id]));
			await page.keyboard.press("Escape");
			if (!mobile) {
				await signal("disconnect-test-headset");
				const recovery = page.getByRole("region", { name: "已中断" });
				await expect(recovery).toContainText("已录音频已保存，选择其他麦克风可继续");
				await recovery.getByRole("button", { name: "选择麦克风", exact: true }).click();
				await menu.getByRole("menuitemradio", { name: "内置麦克风" }).click();
				await expect(dialog).toBeVisible();
				expect((await recording()).id).toBe(original.id);
				await page.setViewportSize({ width: 720, height: 700 });
				await expect(dialog.locator(".meeting-microphone-picker")).toHaveText("内置麦克风");
				await expect(microphone).toHaveCount(0);
			}
			await dialog.getByRole("button", { name: "结束录音", exact: true }).click();
			const finalize = page.waitForRequest(
				(request) =>
					request.method() === "POST" &&
					new URL(request.url()).pathname === "/v1/meetings/mic-switch-note/live/finalize",
			);
			await page
				.getByRole("dialog", { name: "结束这次录音？", exact: true })
				.getByRole("button", { name: "结束录音", exact: true })
				.click();
			await finalize;
			await expect(dialog).toHaveCount(0);
		});
	});
}

test("keeps the English microphone control clear of the timer at 320px", async ({ page }, info) => {
	await page.setViewportSize({ width: 320, height: 700 });
	await isolateChat(page, { items: [], locale: "en" });
	const internalName = "Studio conference microphone with a very long device name";
	await installMicrophones(page, internalName, "Headset Microphone");
	await page.goto("/messages/main");
	await page.getByRole("button", { name: "Attach", exact: true }).click();
	await page.getByRole("button", { name: "Recording notes", exact: true }).click();
	// A narrow screen opens the recording as a page instead of a desktop tab.
	const panel = page.getByRole("region", { name: "Recording note", exact: true });
	await expect(panel).toBeVisible();
	const dialog = panel.getByRole("dialog", { name: "Recording notes", exact: true });
	await expect(dialog.getByRole("radio", { name: "Transcript", exact: true })).toBeChecked();
	const toggle = dialog.getByRole("button", { name: `Microphone: ${internalName}`, exact: true });

	await page.evaluate(() => window.dispatchEvent(new Event("connect-test-headset")));
	await expect(toggle).toBeVisible({ timeout: 8000 });
	const panelBox = await dialog.boundingBox();
	if (!panelBox) throw new Error("Recording panel not visible");
	for (const control of [
		dialog.locator(".meeting-recording-tabs"),
		dialog.locator(".meeting-recording-clock"),
		dialog.locator("footer"),
	]) {
		const box = await control.boundingBox();
		if (!box) throw new Error("Recording controls not visible");
		expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 1);
	}
	await expectSingleRow(dialog, toggle);
	await expect(dialog.getByText("1 device", { exact: true })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("recording-toolbar-320.png"), animations: "disabled", scale: "css" });
	await toggle.click();
	const menu = page.getByRole("menu", { name: "Choose microphone" });
	await expect(menu).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(toggle).toBeFocused();
	await dialog.getByRole("button", { name: "End recording", exact: true }).click();
	await page
		.getByRole("dialog", { name: "End this recording?" })
		.getByRole("button", { name: "End recording", exact: true })
		.click();
	await expect(dialog).toHaveCount(0);
});

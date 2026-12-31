import { devices, expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({
	...phone,
	reducedMotion: "reduce",
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("while the first finger records, another finger scrolls and opens a quote without interrupting audio", async ({
	page,
}, info) => {
	const items = Array.from({ length: 40 }, (_, i) =>
		message(`m-${String(i).padStart(2, "0")}`, `第 ${i + 1} 条历史消息`),
	);
	const original = message("m-05", "第 6 条历史消息");
	items[34] = {
		...message("m-34", "查看之前的安排"),
		replyToId: original.id,
		replyTo: { id: original.id, senderId: original.senderId, snippet: original.body ?? "" },
	};
	const wire = await isolateChat(page, { items });
	let bytes = 0;
	await page.routeWebSocket(
		(url) => url.pathname === "/v1/audio/transcriptions/realtime",
		(socket) => {
			socket.onMessage((data) => {
				if (typeof data !== "string") {
					bytes += data.length;
					return;
				}
				const event = JSON.parse(data);
				if (event.type === "start") socket.send(JSON.stringify({ type: "ready", sessionId: event.sessionId }));
			});
		},
	);
	await page.goto("/ai");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const overlay = page.locator(".composer-recording");
	await expect(hold.locator("span")).toHaveCSS("user-select", "none");
	const box = await hold.boundingBox();
	if (!box) throw Error("missing voice button");
	const cdp = await page.context().newCDPSession(page);
	const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
	const history = page.locator("main [data-conversation-scroll]");
	const before = await history.evaluate((el) => el.scrollTop);
	expect(before).toBeGreaterThan(150);
	const other = { x: 150, y: 220, id: 2 };
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
	await expect(overlay).toBeVisible();
	await expect(overlay).toHaveCSS("pointer-events", "none");
	await expect.poll(() => bytes).toBeGreaterThan(32000);
	const initialBytes = bytes;
	await page.screenshot({ path: info.outputPath("recording.png"), scale: "css" });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger, other] });
	for (const y of [240, 280, 320, 360]) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [finger, { ...other, y }] });
	}
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [{ ...other, y: 360 }] });
	await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBeLessThan(before - 80);
	await expect(overlay).toBeVisible();
	await expect(overlay).not.toHaveAttribute("data-cancel");
	await page.screenshot({ path: info.outputPath("scrolling.png"), scale: "css" });
	const quote = page.locator("button[data-message-quote]");
	await expect(quote).toBeInViewport();
	const rect = await quote.boundingBox();
	if (!rect) throw Error("missing message quote");
	const tap = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: 3 };
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger, tap] });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [tap] });
	await expect(page.locator('[data-message-id="m-05"]')).toHaveAttribute("data-message-highlighted");
	await expect(page.locator("[data-message-fullscreen]")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("quote-jump.png"), scale: "css" });
	await expect(overlay).toBeVisible();
	await expect.poll(() => bytes).toBeGreaterThan(initialBytes + 16000);
	await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...finger, y: finger.y - 80 }] });
	await expect(overlay).toHaveAttribute("data-cancel");
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await expect(overlay).toHaveCount(0);
	await cdp.detach();
	expect(wire.sent).toHaveLength(0);
});

test("the hold owns its finger until release or interruption, even before the microphone is ready", async ({
	page,
}) => {
	const wire = await isolateChat(page);
	await page.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = () => new Promise<MediaStream>(() => {});
	});
	await page.goto("/ai");
	await page.getByRole("button", { name: "语音输入", exact: true }).tap();
	const hold = page.getByRole("button", { name: "按住说话", exact: true });
	const overlay = page.locator(".composer-recording");
	await expect(hold.locator("span")).toHaveCSS("user-select", "none");
	const box = await hold.boundingBox();
	if (!box) throw Error("missing voice button");
	const cdp = await page.context().newCDPSession(page);
	const finger = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
	for (const interruption of ["blur", "pagehide", "touchend", "lostpointercapture", "native tab"]) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
		await expect(overlay.locator(".composer-recording-label")).toHaveCSS("user-select", "none");
		if (interruption === "native tab") {
			expect(
				await page.evaluate(() => {
					let switched = false;
					const switchTab = () => {
						switched = true;
					};
					window.addEventListener("yonder-native-tab", switchTab);
					window.dispatchEvent(new Event("yonder-native-tab"));
					window.removeEventListener("yonder-native-tab", switchTab);
					return switched;
				}),
			).toBe(true);
		} else if (interruption === "lostpointercapture") {
			await hold.evaluate((el) => {
				el.addEventListener(
					"gotpointercapture",
					(e) => {
						if (e.target instanceof Element) e.target.releasePointerCapture((e as PointerEvent).pointerId);
					},
					{ once: true },
				);
			});
			await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...finger, y: finger.y - 16 }] });
			await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...finger, y: finger.y - 32 }] });
		} else await page.evaluate((name) => window.dispatchEvent(new Event(name)), interruption);
		await expect(overlay, interruption).toHaveCount(0);
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect(page).toHaveURL(/\/ai$/);
	}
	await cdp.detach();
	expect(wire.sent).toHaveLength(0);
});

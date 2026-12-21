import { devices, expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.use({ ...phone, reducedMotion: "reduce" });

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
	const tab = await page
		.locator("[data-liquid-lens-bar]")
		.getByRole("button", { name: "时间线", exact: true })
		.boundingBox();
	if (!tab) throw Error("missing memory tab");
	const other = { x: tab.x + tab.width / 2, y: tab.y + tab.height / 2, id: 2 };
	for (const interruption of ["blur", "pagehide", "touchend", "lostpointercapture", "second finger", "native tab"]) {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
		await expect(overlay.locator(".composer-recording-label")).toHaveCSS("user-select", "none");
		expect(
			await page.evaluate(
				({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest(".composer-recording")),
				other,
			),
		).toBe(true);
		if (interruption === "second finger") {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger, other] });
		} else if (interruption === "native tab") {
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
			).toBe(false);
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

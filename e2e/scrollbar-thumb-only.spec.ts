import { expect, type Locator, test } from "@playwright/test";
import { conversation, isolateChat, message, person } from "./chat-fixture.ts";

async function expectThumbOnly(scroller: Locator) {
	const styles = await scroller.evaluate((element) => {
		const computed = getComputedStyle(element);
		const thumb = document.createElement("span");
		thumb.style.backgroundColor = computed.getPropertyValue("--color-border-strong").trim();
		return {
			standard: CSS.supports("scrollbar-color", "auto"),
			standardColor: computed.getPropertyValue("scrollbar-color"),
			thumbColor: getComputedStyle(element, "::-webkit-scrollbar-thumb").backgroundColor,
			expectedThumbColor: thumb.style.backgroundColor,
			tracks: ["track", "track-piece", "corner"].map((part) => {
				const style = getComputedStyle(element, `::-webkit-scrollbar-${part}`);
				return { color: style.backgroundColor, border: style.borderLeftWidth, shadow: style.boxShadow };
			}),
		};
	});
	if (styles.standard) {
		expect(styles.standardColor).toBe(`${styles.expectedThumbColor} rgba(0, 0, 0, 0)`);
	} else {
		expect(styles.thumbColor).toBe(styles.expectedThumbColor);
		for (const track of styles.tracks)
			expect(track).toEqual({ color: "rgba(0, 0, 0, 0)", border: "0px", shadow: "none" });
	}
}

for (const variant of ["desktop", "narrow", "phone"] as const) {
	test(`${variant} contacts scroll using a thumb without a visible track`, async ({ page }, info) => {
		const mobile = variant === "phone";
		const dark = variant === "narrow";
		await page.setViewportSize({ width: mobile ? 390 : dark ? 900 : 1440, height: 850 });
		if (mobile)
			await page.addInitScript(() =>
				Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 14) Mobile" }),
			);
		await isolateChat(page, { locale: "en", items: [], dark });
		await page.route("**/v1/contacts", (route) =>
			route.fulfill({
				json: {
					items: Array.from({ length: 50 }, (_, i) => ({
						...person,
						id: `contact-${i}`,
						displayName: `Friend ${i}`,
						handle: `friend${i}`,
					})),
				},
			}),
		);
		if (mobile) {
			await page.goto("/messages");
			await page.getByRole("button", { name: "New chat", exact: true }).click();
			await page.getByRole("menuitem", { name: "Contacts", exact: true }).click();
		} else {
			await page.goto("/contacts");
		}
		const first = page.getByRole("button", { name: /Friend 0\b/ });
		await expect(first).toBeVisible();
		const scroller = first.locator("xpath=ancestor::*[@data-frame-scroll or @data-overlay-body][1]");
		await expect.poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
		await expectThumbOnly(scroller);
		if (mobile) {
			await expect
				.poll(() => scroller.evaluate((node) => Math.abs(node.getBoundingClientRect().right - innerWidth)))
				.toBeLessThan(2);
		}
		await scroller.hover({ position: { x: 120, y: 120 } });
		await page.mouse.wheel(0, 500);
		await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(200);
		await scroller.screenshot({ path: info.outputPath(`scrollbar-${variant}-contacts.png`), animations: "disabled" });
	});
}

test("mobile chat keeps its intentional hidden scrollbar while the chat remains scrollable", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 850 });
	await page.addInitScript(() =>
		Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 14) Mobile" }),
	);
	await isolateChat(page, {
		items: Array.from({ length: 40 }, (_, i) =>
			message(`history-${i + 10}`, `Long chat history entry ${i}`, i % 2 === 0),
		),
	});
	await page.goto(`/messages/${conversation.id}`);
	const scroller = page.locator("main [data-conversation-scroll]");
	await expect(scroller).toHaveCSS("scrollbar-width", "none");
	await expect.poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
});

test("the desktop chat history uses the same transparent scroll track", async ({ page }, info) => {
	await page.setViewportSize({ width: 1280, height: 850 });
	await isolateChat(page, {
		items: Array.from({ length: 40 }, (_, i) => message(`history-${i + 10}`, `界面验收消息 ${i}`, i % 2 === 0)),
	});
	await page.goto(`/messages/${conversation.id}`);
	const scroller = page.locator("main [data-conversation-scroll]");
	await expect.poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
	await expectThumbOnly(scroller);
	await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(200);
	const initial = await scroller.evaluate((node) => node.scrollTop);
	await scroller.hover();
	await page.mouse.wheel(0, -300);
	await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeLessThan(initial - 150);
	await page.mouse.move(0, 0);
	await page.screenshot({ path: info.outputPath("scrollbar-desktop-chat.png"), animations: "disabled" });
});

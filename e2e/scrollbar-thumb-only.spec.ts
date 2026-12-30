import { expect, type Locator, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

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

/** The Memory files list: fifty notes in one group, long enough to need a scrollbar. */
async function memoryNotes(page: import("@playwright/test").Page) {
	await page.route("**/v1/memory/files", (route) =>
		route.fulfill({
			json: {
				items: Array.from({ length: 50 }, (_, index) => ({
					path: `/notes/note-${index}.md`,
					title: `Note ${index}`,
					kind: "note",
					updatedAt: "2026-11-15T00:00:00Z",
					size: 10,
				})),
				folders: [],
			},
		}),
	);
}

for (const variant of ["desktop", "narrow", "phone"] as const) {
	test(`${variant} lists scroll without a visible scrollbar`, async ({ page }, info) => {
		const mobile = variant === "phone";
		const dark = variant === "narrow";
		await page.setViewportSize({ width: mobile ? 390 : dark ? 900 : 1440, height: 850 });
		if (mobile)
			await page.addInitScript(() =>
				Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 14) Mobile" }),
			);
		await isolateChat(page, { locale: "en", items: [], dark });
		await memoryNotes(page);
		// A narrow window folds the home into its list; wider windows keep the list column. On a phone
		// (已停用的 Contacts 入口 retired with the paused People area) the tab strip leads to the files.
		await page.goto("/memory/g/notes");
		// Desktop also lists the same documents in the file tree. Test the content list.
		const first = page.getByRole("main").getByText("Note 0", { exact: true });
		await expect(first).toBeVisible();
		const scroller = first.locator("xpath=ancestor::*[@data-frame-scroll or @data-overlay-body][1]");
		await expect.poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(200);
		await expect(scroller).toHaveCSS("scrollbar-width", "none");
		if (mobile) {
			await expect
				.poll(() => scroller.evaluate((node) => Math.abs(node.getBoundingClientRect().right - innerWidth)))
				.toBeLessThan(2);
		}
		await scroller.hover({ position: { x: 120, y: 120 } });
		await page.mouse.wheel(0, 500);
		await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(200);
		await scroller.screenshot({ path: info.outputPath(`scrollbar-${variant}-notes.png`), animations: "disabled" });
	});
}

test("mobile chat keeps a visible thumb on a transparent track", async ({ page }) => {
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
	await expect(scroller).toHaveCSS("scrollbar-width", "thin");
	await expectThumbOnly(scroller);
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

import { devices, expect, type Locator, test } from "@playwright/test";
import { day, entry } from "../apps/web/src/pages/memory/memory-timeline-fixture.ts";
import { isolateChat } from "./chat-fixture.ts";

test.use({ serviceWorkers: "block" });

async function expectUncropped(image: Locator, maxHeight: number) {
	await expect(image).toBeVisible();
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	const dimensions = await image.evaluate((img: HTMLImageElement) => {
		const { width, height } = img.getBoundingClientRect();
		const box = img.closest("button")?.getBoundingClientRect();
		return { width, height, expected: (height * img.naturalWidth) / img.naturalHeight, box };
	});
	expect(dimensions.height).toBeGreaterThan(100);
	expect(dimensions.height).toBeLessThanOrEqual(maxHeight);
	expect(dimensions.width).toBeCloseTo(dimensions.expected, 0);
	expect(dimensions.box?.width).toBeCloseTo(dimensions.width, 0);
	expect(dimensions.box?.height).toBeCloseTo(dimensions.height, 0);
}

for (const width of [390, 1280]) {
	test.describe(`timeline media at ${width}px`, () => {
		// A narrow desktop still reserves the navigation rail. Exercise the phone layout with a phone context.
		if (width === 390) {
			const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
			test.use(phone);
		}
		for (const imageHeight of [1513, 720]) {
			test(`timeline and detail show the entire 1280×${imageHeight} image and open its original at ${width}px`, async ({
				page,
			}) => {
				await page.setViewportSize({ width, height: 850 });
				await isolateChat(page);
				const data = await page.evaluate((height) => {
					const canvas = document.createElement("canvas");
					canvas.width = 1280;
					canvas.height = height;
					return canvas.toDataURL().slice("data:image/png;base64,".length);
				}, imageHeight);
				const body = Buffer.from(data, "base64");
				const receipt = entry("receipt", "media", "提交回执", {
					kind: "photo",
					weight: 2,
					mediaCount: 1,
					media: [
						{
							attachment: {
								id: "receipt",
								kind: "image",
								name: "receipt.png",
								mimeType: "image/png",
								size: body.length,
							},
							durationMs: null,
						},
					],
				});
				const album = entry("album", "media", "活动照片", {
					kind: "photo",
					weight: 2,
					mediaCount: 2,
					media: ["one", "two"].map((id) => ({
						attachment: { id, kind: "image", name: `${id}.png`, mimeType: "image/png", size: body.length },
						durationMs: null,
					})),
				});
				await page.route("**/v1/memory/days?*", (route) =>
					route.fulfill({
						json: {
							items: [
								day("2026-11-16", [
									{ type: "entry", entry: receipt },
									{ type: "entry", entry: album },
								]),
							],
							nextCursor: null,
						},
					}),
				);
				await page.route("**/v1/attachments/*/content", (route) => route.fulfill({ contentType: "image/png", body }));
				await page.goto("/memory/timeline");
				const thumb = page.locator(".tl-step-photo .tl-strip-1 .memory-thumb img");
				await expectUncropped(thumb, 240);
				const pair = page.locator(".tl-step-photo .tl-strip-2 .memory-thumb img");
				await expect(pair).toHaveCount(2);
				await expect(pair.first()).toHaveCSS("object-fit", "cover");
				await page.getByRole("button", { name: "提交回执" }).click();
				const detail = page.locator(".memory-gallery-one .memory-thumb img");
				await expectUncropped(detail, 420);
				await detail.click();
				await expect(page.locator(".attachment-image-reader img").first()).toBeVisible();
			});
		}
	});
}

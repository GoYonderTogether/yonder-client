import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, type Locator, test } from "@playwright/test";
import type { Attachment } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const evidence = process.env.YONDER_E2E_EVIDENCE_DIR ?? "test-results/evidence/file-icons-20261116";
const fixtures = fileURLToPath(new URL("./fixtures/attachment-preview/", import.meta.url));
const samples = [
	{ name: "chinese.pdf", mime: "application/pdf", type: "pdf", buffer: readFileSync(`${fixtures}/chinese.pdf`) },
	{
		name: "document.docx",
		mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		type: "word",
		buffer: readFileSync(`${fixtures}/document.docx`),
	},
	{ name: "unknown.bin", mime: "application/octet-stream", type: "generic", buffer: Buffer.from([0, 1, 2, 3]) },
] as const;

async function artwork(icon: Locator) {
	await expect(icon).toBeVisible();
	return icon.evaluate(async (element: HTMLImageElement) => {
		await element.decode();
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 32;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("No canvas for the icon");
		context.drawImage(element, 0, 0, 32, 32);
		// Sample the body of the paper, away from the folded corner and lettering.
		return [...context.getImageData(10, 8, 1, 1).data];
	});
}

test("PDF, Word and unknown files keep distinct artwork in sent cards and draft filenames", async ({
	browser,
	baseURL,
}) => {
	for (const mobile of [false, true]) {
		const context = await browser.newContext({
			baseURL,
			...(mobile
				? { ...devices["iPhone 14 Pro Max"], viewport: { width: 430, height: 932 } }
				: { viewport: { width: 1280, height: 900 } }),
		});
		const page = await context.newPage();
		try {
			const attachments: Attachment[] = samples.map((file) => ({
				id: file.name,
				kind: "file",
				name: file.name,
				mimeType: file.mime,
				size: file.buffer.length,
			}));
			await isolateChat(page, {
				items: [
					message("message-01", "PDF、Word 和未知文件使用各自的文件图标。", true),
					{
						...message("message-02", "", true),
						attachments,
					},
				],
			});
			let originalRequests = 0;
			page.on("request", (request) => {
				if (/\/attachments\/[^/]+\/content/.test(request.url())) originalRequests++;
			});
			await page.goto(`/messages/${conversation.id}`);
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", mobile ? "mobile" : "wide");
			if (mobile) {
				expect(await page.evaluate(() => navigator.userAgent)).toMatch(/iPhone/);
				expect(await page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
				// The main Bot conversation is the first phone tab, so its dock carries the only navigation.
				await expect(page.getByRole("navigation")).toHaveCount(1);
				await expect(page.locator("[data-mobile-dock] nav")).toBeVisible();
				await expect
					.poll(() =>
						page
							.locator('[data-page-layer="detail"]')
							.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41),
					)
					.toBeCloseTo(0, 1);
			}
			const colors = new Map<string, number[]>();

			for (const sample of samples) {
				const icon = page.locator(`[data-attachment-id="${sample.name}"] .message-attachment-icon > .file-type-icon`);
				await expect(icon).toHaveAttribute("data-file-type", sample.type);
				const channels = await artwork(icon);
				const [red = 0, green = 0, blue = 0] = channels;
				expect(channels[3]).toBe(255);
				if (sample.type === "pdf") expect(red).toBeGreaterThan(blue * 2);
				if (sample.type === "word") expect(blue).toBeGreaterThan(red * 2);
				if (sample.type === "generic") expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThan(40);
				colors.set(sample.type, channels);
			}
			expect(originalRequests).toBe(0);
			await page
				.getByLabel("上传文件", { exact: true })
				.setInputFiles(samples.map((file) => ({ name: file.name, mimeType: file.mime, buffer: file.buffer })));
			for (const sample of samples) {
				const tile = page.locator(`[data-attachment-name="${sample.name}"]`);
				if (sample.type !== "generic") {
					await expect(tile.locator(sample.type === "pdf" ? "img.composer-file-document-image" : "pre")).toBeVisible();
					await expect(tile.locator(".composer-file-name")).toHaveCount(0);
					continue;
				}
				const nameIcon = tile.locator(".composer-file-icon > .file-type-icon");
				await expect(nameIcon).toHaveAttribute("data-file-type", sample.type);
				await expect(nameIcon).toBeVisible();
				expect(await artwork(nameIcon)).toEqual(colors.get(sample.type));
				await expect(tile.locator(".composer-file-name")).toContainText(sample.name);
			}
			await page.screenshot({ scale: "css", path: `${evidence}/${mobile ? "mobile" : "desktop"}-file-icons.png` });
		} finally {
			await context.close();
		}
	}
});

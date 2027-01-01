import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, expect, type Page, test } from "@playwright/test";
import type { Attachment } from "@yonder/protocol";
import { isolateChat, message } from "./chat-fixture.ts";

const fixtures = fileURLToPath(new URL("./fixtures/attachment-preview/", import.meta.url));
const evidence = process.env.YONDER_E2E_EVIDENCE_DIR ?? "test-results/evidence/attachment-preview-20261115";
const samples = [
	["document.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
	["chinese.pdf", "application/pdf"],
	["photo.heic", "image/heic"],
	["audio.wav", "audio/wav"],
	["video.mp4", "video/mp4"],
] as const;
async function setup(page: Page) {
	const files = new Map(samples.map(([name, mime]) => [name, { mime, bytes: readFileSync(`${fixtures}/${name}`) }]));
	files.set("note.txt", { mime: "text/plain", bytes: Buffer.from("文档开头的中文内容。\n".repeat(800)) });
	files.set("发布安排.md", {
		mime: "text/markdown",
		bytes: Buffer.from(
			"# 发布安排\n\n周四前完成登录页验收，周五整理手机端回归结果。\n\n## 交付清单\n\n- 更新登录页动效。\n- 核对 iOS 和 Android 的返回路径。\n- 整理验收截图，附到任务记录。",
		),
	});
	files.set("notes.md", {
		mime: "text/markdown",
		bytes: Buffer.from(
			"# 阅读标题\n\n**中文加粗**\n\n| 名称 | 内容 |\n| --- | --- |\n| 文件 | 正文 |\n\n<script>alert(1)</script>\n![blocked](https://external.invalid/track)",
		),
	});
	files.set("diagram.svg", {
		mime: "image/svg+xml",
		bytes: Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="teal"/><text x="20" y="80" fill="white">SVG Image</text><script>parent.svgExecuted=true</script></svg>',
		),
	});
	files.set("broken.mp4", { mime: "video/mp4", bytes: Buffer.from("not a media container") });
	const attachments: Attachment[] = [...files].map(([name, { mime, bytes }]) => ({
		id: name,
		name,
		mimeType: mime,
		size: bytes.length,
		kind: mime.startsWith("image/") ? "image" : "file",
	}));
	const saved = { ...message("message-05", "真实格式阅读验收", true), attachments };
	await isolateChat(page, { items: [saved] });
	await page.route("**/v1/attachments/*/content", async (route) => {
		const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-2) ?? "");
		const file = files.get(id);
		if (!file) throw new Error(id);
		await route.fulfill({
			status: route.request().headers().range ? 206 : 200,
			contentType: file.mime,
			body: route.request().headers().range ? file.bytes.subarray(0, 4096) : file.bytes,
		});
	});
	await page.goto("/ai");
	return files;
}
async function open(page: Page, name: string) {
	await page.getByRole("button", { name: `打开 ${name}`, exact: true }).click();
	if (name.endsWith(".wav")) {
		await expect(page.locator(".attachment-media-reader audio")).toBeVisible();
		await expect(page.locator(".attachment-preview-layer, [data-attachment-pane-reader]")).toHaveCount(0);
		return;
	}
	if (/\.(svg|heic|mp4)$/.test(name)) {
		const layer = page.locator(name.endsWith(".mp4") ? ".video-viewer" : ".photo-viewer");
		await expect(layer).toBeVisible();
		await expect(layer.locator(".attachment-reader-header")).toBeVisible();
		await expect(page.locator("[data-attachment-pane-reader]")).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => history.state?.attachmentPreview)).toBeTruthy();
		return;
	}
	await expect(page.locator("[data-attachment-pane-reader]:visible")).toBeVisible();
	if ((await page.locator("[data-layout-mode]").getAttribute("data-layout-mode")) === "mobile") {
		const dialog = page.getByRole("dialog", { name, exact: true });
		await expect
			.poll(() =>
				dialog.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					return Math.abs(bounds.left) < 1 && Math.abs(bounds.width - window.innerWidth) < 1;
				}),
			)
			.toBe(true);
	}
}
async function close(page: Page) {
	const overlay = page.locator(".attachment-preview-layer");
	if (await overlay.count()) {
		await overlay.locator(".attachment-reader-header").getByRole("button", { name: "关闭预览", exact: true }).click();
		await expect(overlay).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => history.state?.attachmentPreview ?? null)).toBeNull();
		return;
	}
	const desktop = page.locator("[data-detail-pane]");
	if (await desktop.isVisible()) {
		// Both exits retire the reader and its PDF worker. Collapsing a split pane keeps them alive.
		const split = await desktop.getByRole("button", { name: "收起详情", exact: true }).isVisible();
		await desktop.getByRole("button", { name: split ? /^(关闭|关闭全部)$/ : "返回", exact: true }).click();
		await expect(page.locator("[data-attachment-pane-reader]")).toHaveCount(0);
		return;
	}
	await page.getByRole("dialog").getByRole("button", { name: "返回", exact: true }).click();
	await expect(page.locator("[data-attachment-pane-reader]")).toHaveCount(0);
}

test("real image gestures and SVG isolation preserve the desktop conversation", async ({ page }) => {
	await setup(page);
	const before = await page.evaluate(() => history.length);
	await open(page, "diagram.svg");
	const image = page.locator(".attachment-image-area img");
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
	const layoutWidth = () => image.evaluate((img: HTMLImageElement) => img.offsetWidth);
	await expect.poll(layoutWidth).toBe(240);
	await image.click();
	await expect(image).toBeVisible();
	await image.dblclick();
	await expect(page.locator(".attachment-reader-toolbar output")).toHaveText("200%");
	await expect.poll(layoutWidth).toBe(480);
	const box = await image.boundingBox();
	if (!box) throw new Error("No image");
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	for (let n = 1; n <= 12; n++) await page.mouse.move(box.x + box.width / 2 + n, box.y + box.height / 2);
	await page.mouse.up();
	await expect(image).toBeVisible();
	expect(await page.evaluate(() => "svgExecuted" in window)).toBe(false);
	await expect(page.getByRole("button", { name: "适应窗口" })).toHaveCount(0);
	await page.locator("[data-media-toolbar-toggle]").click();
	await page.getByRole("button", { name: "适应窗口" }).click();
	await expect.poll(layoutWidth).toBe(240);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "适应窗口" })).toHaveCount(0);
	await page.locator(".attachment-image-area").press("Enter");
	await expect.poll(layoutWidth).toBe(480);
	await page.mouse.move(10, 100);
	await page.mouse.down();
	await page.mouse.move(90, 100);
	await page.mouse.up();
	await expect(image).toBeVisible();
	await page.locator(".attachment-image-area").click({ position: { x: 10, y: 10 } });
	await expect(page.locator(".photo-viewer")).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => history.state?.attachmentPreview ?? null)).toBeNull();
	await open(page, "diagram.svg");
	await expect.poll(() => page.evaluate(() => history.length)).toBe(before + 1);
	await expect(image).toBeVisible();
	await page.screenshot({ path: `${evidence}/desktop-single-image-preview.png`, animations: "disabled" });
	await page.mouse.click(8, 12);
	await expect(page.locator(".photo-viewer")).toHaveCount(0);
	await expect.poll(() => page.evaluate(() => history.state?.attachmentPreview ?? null)).toBeNull();
	await expect(page).toHaveURL(/\/ai$/);
});

test("desktop replaces the attachment without losing the PDF reading state", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 850 });
	await setup(page);
	await open(page, "chinese.pdf");
	const pane = page.locator("[data-detail-pane]");
	const download = pane.locator("[data-side-title-actions]").getByRole("button", { name: "下载原文件" });
	await expect(download).toBeVisible();
	await expect(download).toHaveAttribute("title", "下载原文件");
	await expect(pane.locator("[data-side-actions]")).toBeHidden();
	const pdfPage = pane.locator('[data-pdf-page="1"]:visible');
	const width = () => pdfPage.evaluate((element: HTMLElement) => Number.parseFloat(element.style.width));
	const fit = await width();
	await pane.locator("[data-media-toolbar-toggle]").click();
	await pane.getByRole("button", { name: "放大", exact: true }).click();
	await expect.poll(width).toBeGreaterThan(fit);
	const zoom = await width();
	await pane.getByRole("button", { name: "下一页", exact: true }).click();
	const reader = pane.locator(".attachment-pdf-scroll");
	await expect(pane.getByRole("spinbutton", { name: "页码" })).toHaveValue("2");
	await reader.evaluate((element) => {
		element.scrollTop += 85;
	});
	const previousTop = await reader.evaluate((element) => element.scrollTop);
	expect(previousTop).toBeGreaterThan(85);
	await open(page, "发布安排.md");
	await expect(pane.getByRole("heading", { name: "发布安排" })).toBeVisible();
	await page.getByRole("textbox", { name: /^(?:对|和) / }).fill("一边看文档，一边继续对话。");
	await expect(pane.getByRole("tab")).toHaveCount(1);
	await page.screenshot({ path: `${evidence}/desktop-attachment-tabs.png`, animations: "disabled" });
	await open(page, "chinese.pdf");
	await expect(pane.getByRole("tab")).toHaveCount(1);
	await expect(pane.getByRole("tab", { name: "chinese.pdf" })).toHaveAttribute("aria-selected", "true");
	await expect.poll(width).toBeCloseTo(zoom);
	await expect(pane.locator("[data-media-toolbar-toggle]")).toContainText("2 / 3");
	await pane.locator("[data-media-toolbar-toggle]").click();
	await expect(pane.getByRole("spinbutton", { name: "页码" })).toHaveValue("2");
	await expect.poll(() => reader.evaluate((element) => element.scrollTop)).toBeCloseTo(previousTop, -1);
	await close(page);
});

for (const viewport of [
	{ width: 1440, height: 850 },
	{ width: 850, height: 820 },
	{ width: 390, height: 844 },
]) {
	test(`image gallery keeps one preview with arrows and no image counter at ${viewport.width}px`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await setup(page);
		await open(page, "diagram.svg");
		const reader = page.locator(".photo-viewer.attachment-preview-layer");
		const previous = page.getByRole("button", { name: "上一张", exact: true });
		const next = page.getByRole("button", { name: "下一张", exact: true });
		const assertGallery = async (name: string) => {
			await expect(reader.getByRole("img", { name })).toBeVisible();
			await expect(page.locator("[data-detail-pane] .attachment-image-reader")).toHaveCount(0);
			await expect(page.getByText(/第 \d+ 张 \/ 共 \d+ 张/)).toHaveCount(0);
		};
		await assertGallery("diagram.svg");
		await expect(next).toHaveAttribute("aria-disabled", "true");
		await expect(previous).toBeEnabled();
		await previous.click();
		await assertGallery("photo.heic");
		await expect(previous).toHaveAttribute("aria-disabled", "true");
		await expect(next).toBeEnabled();
		if (viewport.width === 1440) {
			const header = reader.locator(".attachment-reader-header");
			await expect(header.getByRole("button", { name: "下载原文件" })).toBeVisible();
			await expect(header.getByRole("button", { name: "关闭预览", exact: true })).toBeVisible();
			await page.mouse.move(775, 100);
			await page.locator(".photo-viewer").screenshot({
				path: `${evidence}/image-gallery-desktop.png`,
				animations: "disabled",
			});
		}
		await next.press("ArrowRight");
		await assertGallery("diagram.svg");
		await reader.locator(".attachment-image-area").press("ArrowLeft");
		await assertGallery("photo.heic");
		await next.click();
		await assertGallery("diagram.svg");
		await close(page);
		await expect(page).toHaveURL(/\/ai$/);
	});
}

test("desktop pinch changes the actual image size before release, without swapping the original", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 850 });
	await setup(page);
	await open(page, "photo.heic");
	const area = page.locator(".attachment-image-area");
	const image = area.locator("img");
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.offsetWidth)).toBeGreaterThan(0);
	await image.evaluate(async (el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
	const initial = await image.evaluate((img: HTMLImageElement) => ({
		width: img.offsetWidth,
		source: img.currentSrc,
		naturalWidth: img.naturalWidth,
	}));
	const gesture = (type: string, scale: number) =>
		area.evaluate(
			(element, input) => {
				const event = Object.assign(new Event(input.type, { bubbles: true, cancelable: true }), {
					scale: input.scale,
				});
				element.dispatchEvent(event);
				return event.defaultPrevented;
			},
			{ type, scale },
		);

	expect(await gesture("gesturestart", 1)).toBe(true);
	await expect
		.poll(async () => {
			expect(await gesture("gesturechange", 1.8)).toBe(true);
			return image.evaluate((img: HTMLImageElement) => img.offsetWidth);
		})
		.toBeGreaterThan(initial.width * 1.7);
	await expect(page.locator(".attachment-reader-toolbar output")).toHaveText("180%");
	const readImage = () =>
		area.evaluate((viewport) => {
			const img = viewport.querySelector("img");
			if (!img) throw new Error("Missing image during pinch");
			return {
				width: img.offsetWidth,
				source: img.currentSrc,
				naturalWidth: img.naturalWidth,
				naturalHeight: img.naturalHeight,
				transform: getComputedStyle(img).transform,
				image: img.getBoundingClientRect().toJSON(),
				viewport: viewport.getBoundingClientRect().toJSON(),
			};
		});
	const during = await readImage();
	expect(during.source).toBe(initial.source);
	expect(during.naturalWidth).toBe(initial.naturalWidth);
	expect(during.transform).toBe("none");
	// The rounded pane corners can repaint independently of the photo. Round the intersection
	// outwards to compare every visible image pixel, including both partially clipped edges.
	const x = Math.floor(Math.max(during.image.left, during.viewport.left));
	const y = Math.floor(Math.max(during.image.top, during.viewport.top));
	const width = Math.ceil(Math.min(during.image.right, during.viewport.right)) - x;
	const height = Math.ceil(Math.min(during.image.bottom, during.viewport.bottom)) - y;
	const capture = () =>
		page.screenshot({
			clip: { x, y, width, height },
			animations: "disabled",
			style: ".attachment-reader-toolbar { visibility: hidden !important }",
		});
	const duringPixels = await capture();
	await page.locator(".photo-viewer").screenshot({
		path: `${evidence}/image-gallery-during-pinch.png`,
		animations: "disabled",
	});
	expect(await gesture("gestureend", 1.8)).toBe(true);
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.offsetWidth)).toBe(during.width);
	expect(await readImage()).toEqual(during);
	const afterPixels = await capture();
	// The browser can round the same composited color one level apart on a repaint.
	const maxDelta = await page.evaluate(
		async (frames) => {
			const [a, b] = await Promise.all(
				frames.map(async (data) => {
					const img = new Image();
					img.src = "data:image/png;base64," + data;
					await img.decode();
					const canvas = document.createElement("canvas");
					canvas.width = img.width;
					canvas.height = img.height;
					const ctx = canvas.getContext("2d");
					if (!ctx) throw new Error("Canvas unavailable");
					ctx.drawImage(img, 0, 0);
					return ctx.getImageData(0, 0, img.width, img.height).data;
				}),
			);
			if (!a || !b || a.length !== b.length) throw new Error("Mismatched screenshot size");
			let max = 0;
			for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(Number(a[i]) - Number(b[i])));
			return max;
		},
		[duringPixels.toString("base64"), afterPixels.toString("base64")],
	);
	expect(maxDelta).toBeLessThanOrEqual(1);
	await close(page);
});

test("real three-page Chinese PDF paints text and canvas; manual scrolling updates real page number", async ({
	page,
}) => {
	await setup(page);
	await open(page, "chinese.pdf");
	await expect(page.locator('[data-pdf-page="1"] .textLayer')).toContainText("附件阅读验收");
	await expect
		.poll(() =>
			page.locator('[data-pdf-page="1"] canvas').evaluate((canvas: HTMLCanvasElement) => {
				const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
				if (!data) return false;
				for (let index = 0; index < data.length; index += 4) if ((data[index] ?? 255) < 180) return true;
				return false;
			}),
		)
		.toBe(true);
	await page.locator('[data-pdf-page="2"]').scrollIntoViewIfNeeded();
	await expect(page.locator("[data-media-toolbar-toggle]")).toContainText("2 / 3");
	await expect(page.locator('[data-pdf-page="2"] .textLayer')).toContainText("第2页");
	await page.screenshot({ path: `${evidence}/desktop-pdf.png` });
	await page.locator("[data-media-toolbar-toggle]").click();
	await expect(page.getByRole("spinbutton", { name: "页码" })).toHaveValue("2");
	await page.getByRole("button", { name: "放大", exact: true }).click();
	await page.locator(".attachment-pdf-scroll").evaluate((element) => {
		element.scrollLeft = 0;
	});
	const leftReachable = await page.locator(".attachment-pdf-scroll").evaluate((element) => {
		const first = element.querySelector("[data-pdf-page]");
		return !!first && first.getBoundingClientRect().left >= element.getBoundingClientRect().left;
	});
	expect(leftReachable).toBe(true);
	const pdfWorkers = page.workers().filter((worker) => worker.url().includes("pdf.worker"));
	console.log(
		"Workers before PDF close:",
		page.workers().map((worker) => worker.url()),
	);
	expect(pdfWorkers).toHaveLength(1);
	await close(page);
	await expect(page.locator("canvas")).toHaveCount(0);
	await expect.poll(() => pdfWorkers.every((worker) => !page.workers().includes(worker))).toBe(true);
	console.log(
		"Workers after PDF close:",
		page.workers().map((worker) => worker.url()),
	);
});

test("real DOCX renders Chinese paragraphs, table and embedded image in continuous reading", async ({ page }) => {
	await setup(page);
	await open(page, "document.docx");
	const content = page.locator(".attachment-document-content");
	await expect(content).toContainText("中文");
	await expect(content.locator("table")).toBeVisible();
	await expect(content.locator("img")).toHaveCount(1);
	await expect
		.poll(() => content.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBeGreaterThan(0);
	await expect(page.getByText("连续阅读", { exact: true })).toBeVisible();
	await page.screenshot({ path: `${evidence}/desktop-docx.png` });
	await close(page);
});

test("genuine HEIC is decoded on demand and original download remains byte-identical", async ({ page }) => {
	test.setTimeout(120000);
	const files = await setup(page);
	await open(page, "photo.heic");
	const image = page.locator(".attachment-image-area img");
	await expect(image).toBeVisible({ timeout: 90000 });
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	const download = page.waitForEvent("download");
	await page.getByRole("button", { name: "下载原文件" }).click();
	const item = await download;
	const path = await item.path();
	if (!path) throw new Error("No downloaded file");
	expect(readFileSync(path).equals(files.get("photo.heic")?.bytes ?? Buffer.alloc(0))).toBe(true);
	await page.screenshot({ path: `${evidence}/desktop-heic.png` });
	await close(page);
});

test("real PCM audio and H264 video play; closing pauses media and invalid codec shows download guidance", async ({
	page,
}) => {
	await setup(page);
	for (const [name, tag] of [
		["audio.wav", "audio"],
		["video.mp4", "video"],
	] as const) {
		await open(page, name);
		const media = page.locator(`.attachment-media-reader ${tag}`);
		await expect.poll(() => media.evaluate((el: HTMLMediaElement) => el.readyState)).toBeGreaterThanOrEqual(1);
		await media.evaluate(async (el: HTMLMediaElement) => {
			(window as unknown as { lastMedia: HTMLMediaElement }).lastMedia = el;
			await el.play();
		});
		await expect.poll(() => media.evaluate((el: HTMLMediaElement) => el.currentTime)).toBeGreaterThan(0);
		if (tag === "audio") {
			await open(page, "发布安排.md");
			await expect(media).toHaveCount(0);
			await expect
				.poll(() => page.evaluate(() => (window as unknown as { lastMedia: HTMLMediaElement }).lastMedia.paused))
				.toBe(true);
		}
		if (tag === "video") await page.screenshot({ path: `${evidence}/desktop-video.png` });
		await close(page);
		expect(await page.evaluate(() => (window as unknown as { lastMedia: HTMLMediaElement }).lastMedia.paused)).toBe(
			true,
		);
	}
	await open(page, "broken.mp4");
	// The Bot chat header keeps its own status line; the codec notice belongs to the reader.
	await expect(page.locator(".video-viewer").getByRole("status")).toContainText("当前设备无法播放");
	await expect(page.getByRole("button", { name: "下载原文件" })).toBeVisible();
});

test.describe("phone attachment readers", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
		isMobile: true,
		hasTouch: true,
	});

	test("compact sent cards and safe Markdown share the mobile reader with drafts", async ({ page }) => {
		const files = await setup(page);
		await page.goto("/messages");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
		await expect(page.locator("[data-mobile-dock] nav")).toBeVisible();
		await expect(page.getByRole("navigation")).toHaveCount(1);
		await page.screenshot({ path: `${evidence}/mobile-message-list.png` });
		await page.goto("/ai");
		await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
		// The main Bot conversation is the first phone tab: one dock holds the composer and the tabs.
		await expect(page.getByRole("navigation")).toHaveCount(1);
		await expect(page.locator("[data-mobile-dock] nav")).toBeVisible();
		await expect(page.locator("[data-mobile-dock]").getByRole("textbox")).toBeVisible();
		const text = page.getByRole("button", { name: "打开 note.txt", exact: true });
		await expect(text).toBeVisible();
		await expect(text.locator("pre")).toHaveCount(0);
		await expect(text.locator("..").getByRole("button")).toHaveCount(1);
		await page.screenshot({ path: `${evidence}/mobile-sent-cards.png` });
		await open(page, "notes.md");
		await expect(page.getByRole("heading", { name: "阅读标题" })).toBeVisible();
		await expect(page.locator(".attachment-document-scroll script,.attachment-document-scroll img")).toHaveCount(0);
		await close(page);
		await open(page, "发布安排.md");
		await expect(page.getByRole("heading", { name: "交付清单" })).toBeVisible();
		const header = page.getByRole("dialog", { name: "发布安排.md" }).locator("[data-frame-header]");
		await expect(header.getByRole("button")).toHaveCount(2);
		await expect(header.getByRole("button", { name: "返回", exact: true })).toBeVisible();
		const reader = page.locator("[data-attachment-pane-reader]");
		const headerDownload = header.getByRole("button", { name: "下载原文件" });
		await expect(reader.getByRole("button", { name: "下载原文件" })).toHaveCount(0);
		await expect(headerDownload).toBeVisible();
		const [downloadBounds, headingBounds] = await Promise.all([
			headerDownload.boundingBox(),
			header.getByText("发布安排.md", { exact: true }).boundingBox(),
		]);
		if (!downloadBounds || !headingBounds) throw new Error("The reader heading and download action must be visible");
		expect(downloadBounds.y).toBeLessThan(headingBounds.y + headingBounds.height);
		expect(headingBounds.y).toBeLessThan(downloadBounds.y + downloadBounds.height);
		await expect(page.getByRole("tablist")).toHaveCount(0);
		await page.screenshot({ path: `${evidence}/phone-attachment-detail.png`, animations: "disabled" });
		const [download] = await Promise.all([page.waitForEvent("download"), headerDownload.click()]);
		expect(download.suggestedFilename()).toBe("发布安排.md");
		expect(readFileSync(await download.path())).toEqual(files.get("发布安排.md")?.bytes);
		await close(page);
		await page
			.getByLabel("上传文件", { exact: true })
			.setInputFiles({ name: "draft.txt", mimeType: "text/plain", buffer: Buffer.from("草稿预览正文\n第二行") });
		await page.getByRole("button", { name: "预览 draft.txt", exact: true }).click();
		await expect(page.getByRole("dialog", { name: "预览 draft.txt" })).toBeVisible();
		await expect(page.locator(".attachment-text-content")).toContainText("草稿预览正文");
		await page.screenshot({ path: `${evidence}/mobile-draft-reader.png` });
		await close(page);
	});

	test("mobile touch pinch zoom and Back close the image reader before the conversation", async ({
		browser,
		baseURL,
	}) => {
		const context = await browser.newContext({
			baseURL,
			viewport: { width: 390, height: 844 },
			userAgent:
				"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
			isMobile: true,
			hasTouch: true,
		});
		const page = await context.newPage();
		try {
			await setup(page);
			await open(page, "diagram.svg");
			const image = page.locator(".attachment-image-area img");
			await expect(image).toBeVisible();
			await image.evaluate(async (el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
			const box = await image.boundingBox();
			if (!box) throw new Error("No image");
			const x = box.x + box.width / 2,
				y = box.y + box.height / 2;
			const cdp = await context.newCDPSession(page);
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchStart",
				touchPoints: [
					{ x: x - 20, y, id: 1 },
					{ x: x + 20, y, id: 2 },
				],
			});
			await cdp.send("Input.dispatchTouchEvent", {
				type: "touchMove",
				touchPoints: [
					{ x: x - 50, y, id: 1 },
					{ x: x + 50, y, id: 2 },
				],
			});
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			await expect
				.poll(async () =>
					Number(((await page.locator(".attachment-reader-toolbar output").textContent()) ?? "").replace("%", "")),
				)
				.toBeGreaterThan(100);
			await page.screenshot({ path: `${evidence}/mobile-touch-image.png` });
			await page.goBack();
			await expect(page.locator(".photo-viewer")).toHaveCount(0);
			await expect(page).toHaveURL(/\/ai$/);
		} finally {
			await context.close();
		}
	});
});

for (const mode of ["desktop download", "mobile download", "mobile share"]) {
	const mobile = mode !== "desktop download";
	const share = mode === "mobile share";
	test.describe(mode, () => {
		test.use({
			serviceWorkers: "block",
			viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 850 },
			...(mobile ? { userAgent: devices["iPhone 15"].userAgent } : {}),
			hasTouch: mobile,
			isMobile: mobile,
		});

		test("same-name Bot files keep their original bytes and message identity", async ({ page }, info) => {
			const name = "融资计划 BP（初稿）.md";
			const delivery = (title: string, index: number) => {
				const id = `file-${index}`;
				const bytes = Buffer.from(`# ${title}\n\n第${index + 1}版正文。\n`);
				const attachment: Attachment = { id, name, kind: "file", mimeType: "text/plain", size: bytes.length };
				return { id, title, bytes, item: { ...message(`delivery-0${index}`, null), attachments: [attachment] } };
			};
			const first = delivery("初稿", 0);
			const second = delivery("修订", 1);
			const latest = second.item;
			const api = await isolateChat(page, { items: [first.item] });
			// Never invoke a system chooser. Exercise browser downloads even on share-capable devices.
			await page.addInitScript((enabled) => {
				Object.defineProperty(navigator, "canShare", { value: () => enabled });
				Object.defineProperty(navigator, "share", {
					value: async ({ files = [] }: ShareData) => {
						const payload = await Promise.all(
							files.map(async (file) => ({
								name: file.name,
								bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
							})),
						);
						sessionStorage.setItem("sharedFiles", JSON.stringify(payload));
					},
				});
			}, share);
			for (const { id, bytes } of [first, second]) {
				await page.route(`**/v1/attachments/${id}/content`, (route) =>
					route.fulfill({ contentType: "text/plain", body: bytes }),
				);
			}
			await page.goto("/ai");
			const row = (id: string) => page.getByRole("log").locator(`[data-message-id="${id}"]`);
			if (mobile) await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
			await expect(row(first.item.id)).toBeVisible();
			await page.screenshot({ path: info.outputPath("history.png"), animations: "disabled" });
			await expect.poll(api.connected).toBe(true);
			api.create({ ...latest, attachments: [], streaming: true });
			api.update({ ...latest, version: 2, streaming: true });
			await expect(row(latest.id).getByRole("button", { name: `打开 ${name}`, exact: true })).toBeVisible();
			api.update({ ...latest, version: 3, body: "已更新。" });
			await expect(row(latest.id)).toContainText("已更新。");
			for (const { item, title, bytes } of [second, first]) {
				await row(item.id)
					.getByRole("button", { name: `打开 ${name}`, exact: true })
					.click();
				const reader = page.locator("[data-attachment-pane-reader]:visible");
				await expect(reader.getByRole("heading", { name: title, exact: true })).toBeVisible();
				await page.screenshot({ path: info.outputPath(`${item.id}.png`), animations: "disabled" });
				const save = page.getByRole("button", { name: "下载原文件", exact: true });
				if (share) {
					await page.evaluate(() => sessionStorage.removeItem("sharedFiles"));
					await save.click();
					await expect
						.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("sharedFiles") ?? "null")))
						.toEqual([{ name, bytes: Array.from(bytes) }]);
				} else {
					const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
					expect(download.suggestedFilename()).toBe(name);
					expect(readFileSync(await download.path())).toEqual(bytes);
				}
				await close(page);
			}

			if (!mobile) {
				await row(first.item.id)
					.getByRole("button", { name: `打开 ${name}`, exact: true })
					.click({ button: "right" });
				await page.getByRole("menuitem", { name: "回复", exact: true }).click();
				const body = "从这个版本继续修改。";
				await page.getByRole("textbox", { name: /^(?:对|和) / }).fill(body);
				await page.getByRole("button", { name: "发送", exact: true }).click();
				await expect.poll(() => api.sent).toMatchObject([{ body, replyToId: first.item.id }]);
			}
		});
	});
}

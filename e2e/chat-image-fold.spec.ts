import { readFileSync } from "node:fs";
import { join } from "node:path";
import { devices, expect, type Locator, test } from "@playwright/test";
import { bot, conversation, isolateChat, message } from "./chat-fixture.ts";

const evidenceDir = process.env.YONDER_E2E_EVIDENCE_DIR;
const photoDir = process.env.YONDER_E2E_CHAT_PHOTO_DIR;
const sample = readFileSync(new URL("./fixtures/meeting-check-photo.jpg", import.meta.url));
const photos = ["海岸", "山坡", "灯塔", "小路", "礁石", "日落"].map((name, index) => ({
	name: `${name}.jpg`,
	id: `photo-${index + 1}`,
	bytes: photoDir ? readFileSync(join(photoDir, `${index + 1}.jpg`)) : sample,
}));

async function waitForPhoto(photo: Locator) {
	await expect
		.poll(() => photo.evaluate((button) => button.querySelector("img")?.naturalWidth ?? 0))
		.toBeGreaterThan(0);
}

for (const mobile of [false, true]) {
	const device = mobile ? "mobile" : "desktop";
	test.describe(device, () => {
		test.use({
			viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
			...(mobile ? { userAgent: devices["iPhone 13"].userAgent } : {}),
			hasTouch: mobile,
			isMobile: mobile,
		});

		test("folds a photo message without losing direct access to the whole group", async ({ page }) => {
			const items = [
				message("message-01", "昨天海边的照片也发一下吧。"),
				message("message-02", "来了，挑了这几张。", true),
				{
					...message("message-03", null, true),
					attachments: photos.map(({ id, name, bytes }) => ({
						id,
						name,
						mimeType: "image/jpeg",
						size: bytes.length,
						kind: "image" as const,
					})),
				},
				message("message-04", "灯塔那张我想留一张。"),
			];
			await isolateChat(page, { items });
			const signed: string[] = [];
			await page.route("**/v1/attachments/*/download?variant=*", async (route) => {
				const url = new URL(route.request().url());
				const id = url.pathname.split("/").at(-2);
				const variant = url.searchParams.get("variant");
				signed.push(`${id}/${variant}`);
				await route.fulfill({ json: { url: `https://media.test/${id}/${variant}` } });
			});
			await page.route("https://media.test/photo-*/**", async (route) => {
				const id = new URL(route.request().url()).pathname.split("/")[1];
				const photo = photos.find((item) => item.id === id);
				if (!photo) return route.fulfill({ status: 404 });
				await route.fulfill({
					body: photo.bytes,
					contentType: "image/jpeg",
					headers: { "access-control-allow-origin": "*" },
				});
			});

			await page.goto(`/messages/${conversation.id}`);
			if (mobile) {
				await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", "mobile");
				await expect(page.locator("[data-mobile-dock] nav")).toBeVisible();
			}
			const group = page.locator('[data-message-id="message-03"]');
			const images = group.getByRole("button", { name: /^打开 .+\.jpg$/ });
			const cover = group.getByRole("button", { name: "打开 海岸.jpg", exact: true });
			const expand = group.getByRole("button", { name: "展开 6 张", exact: true });
			const collapse = group.getByRole("button", { name: "收起", exact: true });
			const screenshot = (state: string) =>
				evidenceDir && page.screenshot({ path: join(evidenceDir, `${device}-${state}.png`), animations: "disabled" });
			const activate = (button: Locator) => (mobile ? button.tap() : button.click());
			const reader = page.locator(".photo-viewer.attachment-preview-layer");
			const closeButton = reader.getByRole("button", { name: "关闭预览", exact: true });
			const close = async () => {
				await activate(closeButton);
				await expect(reader).toHaveCount(0);
				await expect.poll(() => page.evaluate(() => history.state?.attachmentPreview ?? null)).toBeNull();
				await expect(page).toHaveURL(conversationUrl);
			};
			await expect(expand).toBeVisible();
			await expect(expand.locator("svg")).toHaveCount(0);
			await expect(images).toHaveCount(1);
			await waitForPhoto(cover);
			const conversationUrl = page.url();
			expect(signed).toEqual(["photo-1/thumb"]);
			await screenshot("collapsed");

			if (!mobile) await expand.focus();
			const before = await cover.boundingBox();
			if (mobile) await activate(expand);
			else await expand.press("Enter");
			await expect(collapse).toBeVisible();
			await expect(collapse.locator("svg")).toHaveCount(0);
			await expect(images).toHaveCount(6);
			await expect(cover).toBeInViewport();
			await expect.poll(() => cover.boundingBox()).toEqual(before);
			if (!mobile) await collapse.evaluate((button) => button.blur());
			for (const photo of photos.slice(1, 3)) {
				const button = group.getByRole("button", { name: `打开 ${photo.name}`, exact: true });
				const bounds = await button.boundingBox();
				if (bounds && bounds.y + bounds.height / 2 < (page.viewportSize()?.height ?? 0) - 80) {
					await waitForPhoto(button);
				}
			}
			await screenshot("expanded");
			await activate(group.getByRole("button", { name: "打开 灯塔.jpg", exact: true }));
			await expect(reader.getByRole("img", { name: "灯塔.jpg" })).toBeVisible();
			await expect(reader.getByText(/第 \d 张 \/ 共 \d 张/)).toHaveCount(0);
			await close();
			await expect(images).toHaveCount(6);
			await expect(collapse).toBeVisible();
			await activate(collapse);
			await expect(images).toHaveCount(1);

			await activate(cover);
			await expect(reader.getByRole("img", { name: "海岸.jpg" })).toBeVisible();
			await expect(page.getByRole("button", { name: "上一张", exact: true })).toBeDisabled();
			const stage = reader.locator(".attachment-image-area");
			if (mobile) {
				const dialog = reader.getByRole("dialog", { name: "预览 海岸.jpg", exact: true });
				await expect
					.poll(() => dialog.evaluate((element) => Math.abs(element.getBoundingClientRect().left)))
					.toBeLessThan(1);
				// The thumbnail is already visible midway through its expansion. Start the swipe on the fitted photo.
				await stage.locator("img").evaluate(async (image) => {
					await Promise.all(image.getAnimations().map((animation) => animation.finished));
				});
				const bounds = await stage.boundingBox();
				if (!bounds) throw new Error("Image viewer must be visible");
				const swipe = await page.context().newCDPSession(page);
				const y = bounds.y + bounds.height / 2;
				await swipe.send("Input.dispatchTouchEvent", {
					type: "touchStart",
					touchPoints: [{ x: bounds.x + bounds.width * 0.75, y }],
				});
				await swipe.send("Input.dispatchTouchEvent", {
					type: "touchMove",
					touchPoints: [{ x: bounds.x + bounds.width * 0.25, y }],
				});
				await swipe.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await swipe.detach();
			} else {
				await stage.press("ArrowRight");
			}
			await expect(reader.getByRole("img", { name: "山坡.jpg" })).toBeVisible();
			await expect(reader.getByRole("button", { name: "下载原文件", exact: true })).toBeVisible();
			await screenshot("viewer");
			await close();
			await expect(expand).toBeVisible();
			await expect(images).toHaveCount(1);
			if (mobile) {
				await test.step("cancelled or dragged touches keep the photo open, a tap alone closes it", async () => {
					await activate(cover);
					await expect(reader.getByRole("img", { name: "海岸.jpg" })).toBeVisible();
					const point = await closeButton.evaluate((button) => {
						const box = button.getBoundingClientRect();
						return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
					});
					const touch = await page.context().newCDPSession(page);
					await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
					await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
					await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
					await touch.send("Input.dispatchTouchEvent", {
						type: "touchMove",
						touchPoints: [{ x: point.x, y: point.y + 64 }],
					});
					await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
					await touch.detach();
					await expect(closeButton).toBeVisible();
					await expect(reader).not.toHaveAttribute("data-closing", "");
					// A drag can leave the browser suppressing the next synthetic mouse click.
					await closeButton.evaluate((button) => {
						button.addEventListener("touchstart", (e) => e.preventDefault(), { once: true, passive: false });
					});
					await close();
				});
				await page.setViewportSize({ width: 320, height: 720 });
				const sentPhoto = await cover.boundingBox();
				const sentToggle = await expand.boundingBox();
				if (!sentPhoto || !sentToggle) throw new Error("Sent photo and fold control must be visible");
				expect(sentToggle.x).toBeGreaterThanOrEqual(0);
				expect(sentToggle.x + sentToggle.width).toBeLessThanOrEqual(sentPhoto.x);
				expect(sentToggle.height).toBeGreaterThanOrEqual(44);
				expect(sentPhoto.x + sentPhoto.width).toBeLessThanOrEqual(320);
				const saved = items[2];
				if (!saved) throw new Error("Missing photo message");
				items[2] = { ...saved, senderId: bot.id, senderKind: "bot", version: saved.version + 1 };
				await page.reload();
				await expect(group).toHaveAttribute("data-message-sender", "other");
				const receivedPhoto = await cover.boundingBox();
				const receivedToggle = await expand.boundingBox();
				if (!receivedPhoto || !receivedToggle) throw new Error("Received photo and fold control must be visible");
				expect(receivedPhoto.x).toBeGreaterThanOrEqual(0);
				expect(receivedPhoto.x + receivedPhoto.width).toBeLessThanOrEqual(receivedToggle.x);
				expect(receivedToggle.x + receivedToggle.width).toBeLessThanOrEqual(320);
				await waitForPhoto(cover);
				expect(signed.filter((request) => request === "photo-1/thumb")).toHaveLength(1);
			}
		});
	});
}

import { expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

test("Click and Tab leave the composer unframed and highlight only its focused action", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/ai");
	const box = page.locator(".composer-box:visible");
	const input = box.locator("textarea");
	const add = box.getByRole("button", { name: "添加附件", exact: true });
	const voice = box.getByRole("button", { name: "语音输入", exact: true });
	await input.click();
	await expect(input).toBeFocused();
	await expect(input).toHaveCSS("outline-style", "none");
	await expect(box).toHaveCSS("outline-style", "none");
	for (const target of [add, input, voice]) {
		await page.keyboard.press(target === add ? "Shift+Tab" : "Tab");
		await expect(target).toBeFocused();

		for (const element of [box, add, input, voice]) {
			await expect(element).toHaveCSS("outline-style", element === target && target !== input ? "solid" : "none");
		}
	}
});

test("Tab moves from the bubble directly to the file and Escape returns to the file", async ({ page }) => {
	await isolateChat(page, {
		items: [
			message("review-01", "把周末计划整理一下，我想转给群里。", true),
			{
				...message("review-05", null),
				attachments: [
					{ id: "review-file", name: "周末计划.pdf", mimeType: "application/pdf", size: 48200, kind: "file" },
				],
			},
		],
	});
	await page.goto("/ai");
	const bubble = page.locator(".message-bubble-outgoing");
	const file = page.getByRole("button", { name: "打开 周末计划.pdf" });
	await bubble.focus();
	await expect(bubble).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(file).toBeFocused();
	await page.keyboard.press("Shift+F10");
	const menu = page.getByRole("menu", { name: "消息菜单" });
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();
	await expect(file).toBeFocused();
});

test("the first and last settings rows paint through all four clipped corners", async ({ page }) => {
	await isolateChat(page);
	await page.goto("/me/about");
	const rows = page.locator("[data-list-group] > ul > li > button[data-list-row]:visible");
	await expect(rows).toHaveCount(2);
	for (const index of [0, 1]) {
		const row = rows.nth(index);
		await row.focus();
		await expect(row).toHaveCSS("outline-style", "solid");
		// transition-colors includes outline-color. Read the same settled color that the screenshot paints.
		await row.evaluate((button) =>
			Promise.all(button.getAnimations().map((animation) => animation.finished.then(() => undefined))),
		);
		const png = await row.screenshot({ animations: "disabled", scale: "css" });
		// A square outline clipped by the card still reports the correct outline in computed styles.
		// Check the painted arc at 45° on both ends, away from the straight edges.
		const corners = await row.evaluate(
			async (button, { bytes, bottom }) => {
				const card = button.closest("ul");
				if (!card) throw new Error("Expected a grouped settings row");
				const radius = Number.parseFloat(getComputedStyle(card).borderTopLeftRadius);
				// Sample the center of the inset ring, not its antialiased outer edge.
				const inset = Number.parseFloat(getComputedStyle(button).outlineWidth) / 2;
				const diagonal = Math.round(radius - (radius - inset) * Math.SQRT1_2);
				const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
				const canvas = document.createElement("canvas");
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext("2d");
				if (!context) throw new Error("Canvas unavailable");
				context.drawImage(image, 0, 0);
				context.fillStyle = getComputedStyle(button).outlineColor;
				context.fillRect(0, 0, 1, 1);
				const color = context.getImageData(0, 0, 1, 1).data;
				const y = bottom ? image.height - diagonal - 1 : diagonal;
				return [diagonal, image.width - diagonal - 1].map((x) => {
					const pixels = context.getImageData(x - 1, y - 1, 3, 3).data;
					return pixels.some(
						(_, i) => i % 4 === 0 && color.every((value, channel) => Math.abs(value - (pixels[i + channel] ?? 0)) < 24),
					);
				});
			},
			{ bytes: Array.from(png), bottom: index === 1 },
		);
		expect(corners).toEqual([true, true]);
	}
});

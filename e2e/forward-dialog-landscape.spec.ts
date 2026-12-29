import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

for (const width of [1440, 600]) {
	test(`forward picker is a landscape dialog with full-width target rows at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 900 });
		const source = message("forward-layout-01", "需要转发的消息");
		const targets = [
			"设计评审群",
			"开发讨论群",
			"项目同步群",
			...Array.from({ length: 12 }, (_, i) => `测试会话 ${i + 1}`),
		];
		await isolateChat(page, { items: [source] });
		await page.route("**/v1/conversations", (route) =>
			route.fulfill({
				json: {
					items: [
						conversation,
						...targets.map((title, i) => ({
							...conversation,
							id: `forward-target-${i}`,
							kind: "group",
							title,
							isPrimary: false,
						})),
					],
				},
			}),
		);
		await page.goto(`/messages/${conversation.id}`);
		await page
			.getByRole("log")
			.locator(".message-bubble")
			.filter({ hasText: source.body ?? "" })
			.click({ button: "right" });
		await page.getByRole("menuitem", { name: "转发", exact: true }).click();

		await page.getByRole("dialog", { name: "分享给" }).getByRole("button", { name: "选择聊天" }).click();
		const dialog = page.getByRole("dialog", { name: "选择聊天" });
		await dialog.getByRole("button", { name: "多选" }).click();
		const checkbox = dialog.getByRole("checkbox", { name: "设计评审群", exact: true });
		const row = checkbox.locator("xpath=ancestor::label");
		// The sticky header and footer leave the first recipient visible.
		await expect(dialog.getByRole("checkbox").first().locator("xpath=ancestor::label")).toBeInViewport({ ratio: 1 });
		await row.evaluate((item) => item.scrollIntoView({ block: "center", behavior: "instant" }));
		await expect(row).toBeInViewport({ ratio: 1 });
		const bounds = await dialog.boundingBox();
		const rowBounds = await row.boundingBox();
		const labelBounds = await dialog.locator("[data-overlay-body]").boundingBox();
		if (!bounds || !rowBounds || !labelBounds) throw new Error("Expected a visible dialog and recipient");
		expect(bounds.width).toBeGreaterThan(bounds.height);
		expect(bounds.width).toBeLessThan(width);
		expect(labelBounds.width).toBeCloseTo(rowBounds.width, 0);

		const idle = await row.evaluate((node) => getComputedStyle(node).backgroundColor);
		const rightEdge = { x: rowBounds.x + rowBounds.width - 6, y: rowBounds.y + rowBounds.height / 2 };
		await page.mouse.move(rightEdge.x, rightEdge.y);
		const hover = await row.evaluate((node) => getComputedStyle(node).backgroundColor);
		expect(hover).not.toBe(idle);
		await dialog.screenshot({ path: info.outputPath("forward-dialog-landscape.png"), animations: "disabled" });
		await page.mouse.click(rightEdge.x, rightEdge.y);
		await expect(checkbox).toBeChecked();

		const body = dialog.locator("[data-overlay-body]");
		expect(await body.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
		await body.evaluate((node) => node.scrollTo(0, node.scrollHeight));
		await expect(dialog.getByRole("checkbox", { name: "测试会话 12", exact: true })).toBeInViewport();
		await expect(dialog.getByRole("button", { name: "下一步（1）", exact: true })).toBeInViewport();
		await dialog.screenshot({ path: info.outputPath("forward-dialog-last.png"), animations: "disabled" });
	});
}

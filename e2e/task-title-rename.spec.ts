import { devices, expect, test } from "@playwright/test";
import type { ItemDetail } from "@yonder/protocol";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];

test.use({ timezoneId: "America/New_York" });

for (const [width, locale] of [
	[1178, "zh-CN"],
	[800, "en"],
	[320, "en"],
] as const) {
	test.describe(`${width}px (${locale})`, () => {
		if (width === 320) test.use(phone);

		test("task title editing stays on one row", async ({ page }, info) => {
			await page.setViewportSize({ width, height: 758 });
			await isolateChat(page, { locale });
			const task: ItemDetail = {
				id: "cnv-task-rename",
				source: "conversation",
				title: "录音笔记：项目讨论与现场问答完整纪要",
				state: "completed",
				botMemberId: bot.id,
				conversationId: "cnv-task-rename",
				startedAt: "2026-11-28T07:36:00Z",
				endedAt: "2026-11-28T18:46:00Z",
				failureReason: null,
				result: null,
				instruction: null,
				steps: [],
				cancellable: false,
				pausable: false,
			};
			const original = task.title;
			const renameLabel = locale === "zh-CN" ? "重命名事项" : "Rename task";
			const saveLabel = locale === "zh-CN" ? "保存" : "Save";
			const cancelLabel = locale === "zh-CN" ? "取消" : "Cancel";
			await page.route(`**/v1/items/${task.id}`, (route) => route.fulfill({ json: task }));
			await page.route(`**/v1/items/${task.id}/session`, (route) => {
				if (route.request().method() === "PATCH") task.title = route.request().postDataJSON().title;
				return route.fulfill({
					json: { conversation: { ...conversation, id: task.id, isPrimary: false, title: task.title } },
				});
			});
			await page.route(`**/v1/conversations/${task.id}/messages**`, (route) =>
				route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } }),
			);

			await page.goto(`/tasks/${task.id}`);
			const header = page.locator("[data-task-chat]");
			await expect(header.locator("time")).toHaveAttribute("datetime", task.endedAt ?? "");
			await expect(page.locator("[data-task-pane-reader]")).toHaveCount(0);
			const title = header.getByRole("heading", { name: original });
			const trigger = title.getByRole("button", { name: renameLabel });
			const input = page.getByRole("textbox", { name: renameLabel });
			const save = page.getByRole("button", { name: saveLabel, exact: true });
			const cancel = page.getByRole("button", { name: cancelLabel, exact: true });
			await expect(title).toBeVisible();
			await expect(trigger).toHaveText(original);
			await title.getByText(original, { exact: true }).click();
			await expect(title).toHaveCount(0);
			await expect(input).toBeFocused();
			await expect(input).toHaveValue(original);
			await expect(save).toBeDisabled();
			const inputBox = await input.boundingBox();
			const saveBox = await save.boundingBox();
			const cancelBox = await cancel.boundingBox();
			if (!inputBox || !saveBox || !cancelBox) throw new Error("The inline title editor must be visible");
			expect(inputBox.width).toBeGreaterThan(0);
			expect(inputBox.y).toBeGreaterThanOrEqual(saveBox.y);
			expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(saveBox.y + saveBox.height);
			expect(cancelBox.y).toBe(saveBox.y);
			expect(cancelBox.x + cancelBox.width).toBeLessThanOrEqual(width);
			await page.screenshot({ path: info.outputPath("task-title-editing.png"), animations: "disabled" });

			await input.fill("放弃的标题");
			await cancel.click();
			await expect(title).toBeVisible();
			await expect(trigger).toBeFocused();
			await trigger.press("Enter");
			await input.fill("临时标题");
			await input.press("Escape");
			await expect(trigger).toBeFocused();
			await trigger.press("Space");
			await expect(input).toHaveValue(original);
			await input.fill("现场问答纪要");
			await save.click();
			await expect(header.getByRole("heading", { name: "现场问答纪要" })).toBeVisible();
			await expect(input).toHaveCount(0);
		});
	});
}

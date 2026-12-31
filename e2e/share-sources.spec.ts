import { devices, expect, type Page, test } from "@playwright/test";
import { memoryFileRoute } from "../apps/web/src/pages/memory/memory-view.ts";
import { conversation, isolateChat } from "./chat-fixture.ts";

const date = "2026-11-18T09:30:00Z";
const group = {
	...conversation,
	id: "meeting",
	members: conversation.members.map((m) => ({ ...m, kind: "person" })),
	isPrimary: false,
	kind: "group",
	title: "周末计划群",
};
async function data(page: Page) {
	const chat = await isolateChat(page);
	await page.route("**/v1/conversations", (route) => route.fulfill({ json: { items: [conversation, group] } }));
	return chat;
}
for (const width of [1200, 390]) {
	test.describe(`${width}`, () => {
		if (width === 390) test.use({ userAgent: devices["iPhone 15"].userAgent, isMobile: true, hasTouch: true });
		test.use({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
		test("memory excerpt", async ({ page }, info) => {
			const chat = await data(page);
			const path = "/notes/test.md";
			const file = {
				path,
				title: "产品讨论",
				kind: "note",
				content: "下周一确认发布窗口。\n\n再补充项目内部记录。",
				version: 1,
				updatedAt: date,
				visibility: "private",
				updatedBy: "bot:weekly",
				updatedByName: "小助手",
				userEdited: false,
				draft: false,
				sources: [],
				links: [],
				limit: { length: 65536, unit: "bytes" },
			};
			await page.route("**/v1/memory/**", (route) =>
				route.fulfill({
					json: new URL(route.request().url()).pathname.endsWith("/content") ? file : { items: [file], folders: [] },
				}),
			);
			const url = memoryFileRoute(path);
			await page.route(url, async (route) =>
				route.fulfill({ response: await route.fetch({ url: new URL("/memory", route.request().url()).href }) }),
			);
			await page.goto(url);
			await expect(page.getByRole("article").getByText(/下周一确认发布窗口/)).toBeVisible();
			await page.getByRole("main").getByRole("button", { name: "更多", exact: true }).click();
			await expect(page.getByRole("menuitem", { name: "编辑" })).toBeVisible();
			await page.screenshot({ path: info.outputPath("memory.png"), animations: "disabled" });
			await page.getByRole("menuitem", { name: "分享摘录" }).click();
			const next = page.getByRole("button", { name: "选择接收人" });
			await expect(next).toBeDisabled();
			const field = page.getByRole("textbox", { name: "选择正文" });
			await field.focus();
			await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, "下周一确认发布窗口。".length));
			await next.click();
			await expect(page.getByRole("dialog").last()).not.toContainText("内部记录");
			await page.screenshot({ path: info.outputPath("preview.png"), animations: "disabled" });
			await deliver(page);
			await expect.poll(() => chat.sent.length).toBe(1);
			expect(chat.sent[0]?.body).toBe("下周一确认发布窗口。");
		});
	});
}

async function deliver(page: Page) {
	const dialog = page.getByRole("dialog").last();
	await expect(dialog.getByPlaceholder("搜索联系人和群聊")).toBeVisible();
	await expect(dialog.getByRole("checkbox")).toHaveCount(1);
	await dialog.getByRole("checkbox", { name: "周末计划群" }).click();
	await dialog.getByRole("button", { name: "发送", exact: true }).click();
}

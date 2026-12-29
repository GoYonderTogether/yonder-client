import { devices, expect, test } from "@playwright/test";
import { memoryFileRoute } from "../apps/web/src/pages/memory/memory-view.ts";
import { bot, isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
for (const mobile of [true, false])
	test.describe(mobile ? "phone" : "desktop", () => {
		test.use({
			...(mobile ? phone : { viewport: { width: 1440, height: 875 } }),
			reducedMotion: "reduce",
			deviceScaleFactor: 1,
		});
		test("quoting a Bot suggestion is explicit and reversible; only confirmed draft text reaches the conversation", async ({
			page,
		}, info) => {
			const text = "准备季度复盘 · 把三月的决定整理出来";
			const suggestion = message("idea-1", text);
			const api = await isolateChat(page, { items: [suggestion] });
			await page.goto("/ai");
			const quote = async () => {
				await page.locator(".message-bubble").filter({ hasText: text }).click({ button: "right" });
				await page.getByRole("menuitem", { name: "引用", exact: true }).click();
			};
			const editor = page.locator("textarea.composer-text:visible").last();
			await expect(editor).toHaveAccessibleName(`和 ${bot.displayName} 说…`);
			if (mobile) await expect(editor).toHaveAttribute("placeholder", "发消息或按住说话…");
			await expect(page.locator("[data-reading-source]")).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("suggestion.png") });
			await editor.fill("帮我核对");
			await editor.press("ArrowLeft");
			await quote();
			await expect(page).toHaveURL(/\/ai$/);
			await expect(editor).toBeFocused();
			await expect(editor).toHaveValue("帮我核对");
			expect(await editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(3);
			const bar = page.locator("[data-message-quote-draft]:visible");
			await expect(bar).toContainText(text);
			await page.screenshot({ path: info.outputPath("quoted.png") });
			await bar.getByRole("button", { name: "取消引用" }).click();
			await expect(bar).toHaveCount(0);
			await expect(editor).toHaveValue("帮我核对");
			expect(api.sent).toHaveLength(0);
			await quote();
			await expect(editor).toBeFocused();
			await page.getByRole("button", { name: "发送", exact: true }).last().click();
			await expect.poll(() => api.sent).toMatchObject([{ body: "帮我核对", replyToId: suggestion.id }]);
		});
		test("a linked file replaces the reading area and Back reopens the first file", async ({ page }) => {
			await isolateChat(page);
			const first = "/notes/徒步计划.md";
			const second = "/notes/上次路线.md";
			await page.route("**/v1/memory/files/content?*", (route) => {
				const path = new URL(route.request().url()).searchParams.get("path");
				return route.fulfill({
					json: {
						path,
						title: path === first ? "徒步计划" : "上次路线",
						kind: "note",
						content: path === first ? "参考 [[上次路线]]" : "上次从东门出发",
						updatedAt: new Date().toISOString(),
						updatedBy: "user",
						userEdited: false,
						draft: false,
						visibility: "private",
						version: 1,
						sources: [],
						links: [second],
					},
				});
			});
			await page.route("**/v1/memory/files", (route) => route.fulfill({ json: { items: [], folders: [] } }));
			const url = memoryFileRoute(first);
			await page.route(url, async (route) =>
				route.fulfill({ response: await route.fetch({ url: new URL("/memory", route.request().url()).href }) }),
			);
			await page.goto(url);
			await page.getByRole("button", { name: "上次路线", exact: true }).click();
			await expect(page.locator("article.memory-document")).toHaveText(/上次从东门出发/);
			await page.getByRole("button", { name: "返回", exact: true }).click();
			await expect(page.getByRole("heading", { name: "徒步计划", exact: true })).toBeVisible();
		});
	});

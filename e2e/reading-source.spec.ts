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
		test("only a chosen timeline entry is quoted and cancelling preserves the question", async ({ page }) => {
			const api = await isolateChat(page, { items: [] });
			const now = new Date();
			const today = now.toISOString().slice(0, 10);
			const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
			const entry = (id: string, title: string, at: string) => ({
				type: "entry",
				entry: {
					id,
					at,
					endsAt: null,
					kind: "voice",
					size: "note",
					activity: null,
					title,
					text: null,
					body: null,
					place: null,
					media: [],
					mediaCount: 0,
					materials: [],
					tags: [],
					people: [],
					quote: null,
					links: [],
					visibility: "private",
					weight: 2,
					sources: [],
					deletable: true,
				},
			});
			await page.route(/\/v1\/memory\/days(?:\?|$)/, (route) =>
				route.fulfill({
					json: {
						items: [
							{
								date: today,
								state: "ready",
								failure: null,
								digest: { steps: null, places: 0, photos: 0 },
								digestPath: null,
								blocks: [
									entry("reading-a", "整理周末读书会计划", hoursAgo(1)),
									entry("reading-b", "准备下一周行程", hoursAgo(2)),
								],
							},
						],
						nextCursor: null,
					},
				}),
			);
			await page.goto("/memory/timeline");
			const source = page.locator("[data-reading-source]:visible").last();
			const editor = page.locator("textarea.composer-text:visible").last();
			await expect(source).toHaveAccessibleName("引用");
			await editor.fill("进展如何？");
			await source.click();
			await expect(editor).toHaveValue("进展如何？");
			await page.getByRole("menuitem", { name: /整理周末读书会计划/ }).click();
			await expect(editor).toBeFocused();
			await expect(editor).toHaveValue("进展如何？");
			const quoteBar = page.locator("[data-reading-quote-draft]:visible").last();
			await expect(quoteBar).toContainText("整理周末读书会计划");
			await page.getByRole("button", { name: "取消引用", exact: true }).last().click();
			await expect(quoteBar).toHaveCount(0);
			await expect(editor).toHaveValue("进展如何？");
			expect(api.sent).toHaveLength(0);
			if (mobile) await page.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();
			await source.click();
			await page.getByRole("menuitem", { name: /整理周末读书会计划/ }).click();
			await page.getByRole("button", { name: "发送", exact: true }).last().click();
			await expect.poll(() => api.sent.map((item) => item.body)).toEqual(["【时间线】整理周末读书会计划\n进展如何？"]);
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
		test("memory paragraphs suggest visible text, never hidden link destinations", async ({ page }) => {
			const api = await isolateChat(page);
			const file = {
				path: "/notes/visit.md",
				title: "开会记录",
				kind: "note",
				content: "会议设在[楼下](https://example.com/private)的小花园。\n\n<!-- contact-member:abc -->",
				updatedAt: new Date().toISOString(),
				updatedBy: "user",
				userEdited: false,
				draft: false,
				visibility: "private",
				version: 1,
				sources: [],
				links: [],
			};
			await page.route("**/v1/memory/files/content?*", (route) => route.fulfill({ json: file }));
			await page.route("**/v1/memory/files", (route) => route.fulfill({ json: { items: [file] } }));
			const url = memoryFileRoute(file.path);
			await page.route(url, async (route) =>
				route.fulfill({ response: await route.fetch({ url: new URL("/memory", route.request().url()).href }) }),
			);
			await page.goto(url);
			const source = page.getByRole("button", { name: "引用", exact: true });
			await expect(source).toBeVisible();
			if (!mobile) await expect(page.locator('[data-work-views-area="list"]')).toBeHidden();
			const editor = page.locator("textarea.composer-text:visible").last();
			await source.click();
			await expect(editor).toHaveValue("");
			await page.getByRole("menuitem", { name: /会议设在楼下的小花园。/ }).click();
			await expect(editor).toHaveValue("");
			await expect(page.locator("[data-reading-quote-draft]:visible").last()).toContainText("会议设在楼下的小花园。");
			await page.getByRole("button", { name: "取消引用", exact: true }).click();
			await expect(editor).toHaveValue("");
			await editor.fill("只发这句话");
			await page.getByRole("button", { name: "发送", exact: true }).last().click();
			await expect.poll(() => api.sent.map((item) => item.body)).toEqual(["只发这句话"]);
		});
	});

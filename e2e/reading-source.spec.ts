import { devices, expect, test } from "@playwright/test";
import { memoryFileRoute } from "../apps/web/src/pages/memory/memory-view.ts";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
for (const mobile of [true, false])
	test.describe(mobile ? "phone" : "desktop", () => {
		test.use({
			...(mobile ? phone : { viewport: { width: 1440, height: 875 } }),
			reducedMotion: "reduce",
			deviceScaleFactor: 1,
		});
		test("quoting an idea is explicit and reversible; only confirmed draft text reaches the conversation", async ({
			page,
		}, info) => {
			const api = await isolateChat(page);
			const idea = {
				id: "idea-1",
				state: "proposed",
				botId: bot.id,
				conversationId: conversation.id,
				title: "准备季度复盘",
				outcome: "把三月的决定整理出来",
				system: null,
				changedAt: new Date().toISOString(),
			};
			await page.route("**/v1/goals", (route) =>
				route.fulfill({ json: { items: [idea], onboarding: { version: 1, disabled: false } } }),
			);
			await page.goto("/ideas");
			await page.getByRole("radio", { name: "建议", exact: true }).click();
			const source = page.getByRole("button", { name: "引用", exact: true }).first();
			const editor = page.locator("textarea.composer-text:visible").last();
			await expect(editor).toHaveAttribute("placeholder", `给 ${bot.displayName} 发送消息`);
			await expect(page.locator("[data-reading-source]")).toHaveCount(0);
			await page.screenshot({ path: info.outputPath("suggestion.png") });
			await editor.fill("帮我核对");
			await source.click();
			const quoted = `> 「${idea.title} · ${idea.outcome}」\n\n帮我核对`;
			await expect(page).toHaveURL(/\/ideas$/);
			await expect(editor).toBeFocused();
			await expect(editor).toHaveValue("帮我核对");
			const bar = page.locator("[data-message-quote-draft]:visible");
			await expect(bar).toContainText(idea.title);
			await page.screenshot({ path: info.outputPath("quoted.png") });
			await bar.getByRole("button", { name: "取消引用" }).click();
			await expect(bar).toHaveCount(0);
			await expect(editor).toHaveValue("帮我核对");
			expect(api.sent).toHaveLength(0);
			await source.click();
			await page.getByRole("button", { name: "发送", exact: true }).last().click();
			await expect.poll(() => api.sent.map((item) => item.body)).toEqual([quoted]);
		});
		test("only a chosen task is quoted and cancelling preserves the question", async ({ page }) => {
			const api = await isolateChat(page, { items: [] });
			const tasks = ["整理周末读书会计划", "准备下一周行程"].map((title, i) => ({
				id: `fold-${i}`,
				source: "conversation",
				title,
				state: "completed",
				botMemberId: bot.id,
				conversationId: `fold-${i}`,
				startedAt: new Date().toISOString(),
				endedAt: new Date().toISOString(),
				steps: [],
				result: null,
				failureReason: null,
			}));
			await page.route(/\/v1\/items(?:\?|$)/, (r) =>
				r.fulfill({ json: { items: tasks, nextCursor: null, hasMore: false } }),
			);
			await page.goto("/tasks");
			const source = page.locator("[data-reading-source]:visible").last();
			const editor = page.locator("textarea.composer-text:visible").last();
			await expect(source).toHaveText("引用");
			await editor.fill("进展如何？");
			await source.click();
			await expect(editor).toHaveValue("进展如何？");
			await page.getByRole("menuitem", { name: /整理周末读书会计划/ }).click();
			await expect(editor).toHaveValue("【事情】整理周末读书会计划\n进展如何？");
			await source.click();
			await expect(editor).toHaveValue("进展如何？");
			expect(api.sent).toHaveLength(0);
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
			const source = page.locator("[data-reading-source]:visible").last();
			await expect(source).toContainText("会议设在楼下的小花园。");
			const editor = page.locator("textarea.composer-text:visible").last();
			await editor.click();
			await expect(editor).toBeFocused();
			await expect(source).toContainText("会议设在楼下的小花园。");
			await source.click();
			await expect(editor).toHaveValue("【开会记录】会议设在楼下的小花园。\n");
			await source.click();
			await expect(editor).toHaveValue("");
			await editor.fill("只发这句话");
			await page.getByRole("button", { name: "发送", exact: true }).last().click();
			await expect.poll(() => api.sent.map((item) => item.body)).toEqual(["只发这句话"]);
		});
	});

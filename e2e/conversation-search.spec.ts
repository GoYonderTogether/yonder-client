import { devices, expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
for (const width of [390, 1366])
	test.describe(`Conversation search at ${width}`, () => {
		test.use({
			...(width === 390 ? phone : {}),
			viewport: { width, height: 844 },
			deviceScaleFactor: 1,
			locale: "zh-CN",
			reducedMotion: "reduce",
		});
		test("filter conversation by type and sender, follow the keyboard and return to the trigger", async ({ page }) => {
			await isolateChat(page, {
				items: [
					{
						...message("search-01", "这是上周的运动照片", true),
						attachments: [{ name: "训练.png", id: "image-01", kind: "image", size: 3300, mimeType: "image/png" }],
					},
					{
						...message("search-02", "本周健康周报 https://example.org/report"),
						attachments: [{ name: "健康周报.html", id: "file-01", kind: "file", size: 12900, mimeType: "text/html" }],
					},
				],
			});
			await page.goto("/ai");
			const open = page.getByRole("button", { name: "查找聊天记录", exact: true });
			await open.click();
			const dialog = page.getByRole("dialog", { name: "查找聊天记录" });
			const q = dialog.getByRole("searchbox");
			await expect(q).toBeFocused();
			await q.fill("周报");
			await expect(dialog.getByRole("status")).toContainText("找到 2 条");
			if (width === 1366) {
				const field = await q.boundingBox();
				const categories = await dialog.getByRole("navigation").boundingBox();
				if (!field || !categories) throw new Error("Missing desktop search controls");
				expect(field.y + field.height).toBeLessThan(categories.y);
				const trigger = await open.boundingBox();
				const panel = await dialog.boundingBox();
				if (!trigger || !panel) throw new Error("Missing search anchor or panel");
				expect(panel.width).toBeLessThan(width / 2);
				expect(panel.y).toBeGreaterThanOrEqual(trigger.y + trigger.height - 1);
				expect(panel.y).toBeLessThan(trigger.y + trigger.height + 20);
				expect(Math.abs(panel.x + panel.width - trigger.x - trigger.width)).toBeLessThan(2);
			}
			await q.fill("");
			await dialog.getByRole("button", { name: "文件", exact: true }).click();
			if (width === 390) {
				await page.evaluate(() =>
					window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height: 317, duration: 0 } })),
				);
				await expect.poll(async () => Math.round((await dialog.boundingBox())?.height ?? 0)).toBe(527);
				await page.evaluate(() =>
					window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height: 0, duration: 0 } })),
				);
			}
			await expect(dialog.getByText("界面验收 BOT · HTML · 13 KB")).toBeVisible();
			await dialog.getByRole("button", { name: "链接", exact: true }).click();
			await expect(dialog.getByTitle("https://example.org/report")).toBeVisible();
			await dialog.getByRole("button", { name: /来自/ }).click();
			await dialog.getByRole("option", { name: "界面验收用户" }).click();
			await expect(dialog.getByRole("status")).toContainText("找到 0 条");
			await dialog.getByRole("button", { name: "图片", exact: true }).click();
			await expect(dialog.getByText("训练.png")).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(dialog).toBeHidden();
			await expect(open).toBeFocused();
		});
		test("a literal brace finds pasted JSON but no cached connector event or tool details", async ({ page }) => {
			const url = "https://example.org/article";
			const reply = message("reply-03", url);
			await isolateChat(page, {
				items: [
					{ ...message("event-01", '{"connectors":[{"id":"internal"}]}'), clientNonce: "connector:event" },
					message("paste-02", '{"connectors":["visible"]}', true),
					{
						...reply,
						run: {
							id: "run",
							conversationId: reply.conversationId,
							messageId: "reply-03",
							userMessageId: "paste-02",
							status: "completed",
							activity: [{ label: "tool", sources: [{ title: "internal {tool}", url }] }],
						},
					},
				],
			});
			await page.goto("/ai");
			await page.getByRole("button", { name: "查找聊天记录", exact: true }).click();
			await expect(page.locator('[data-message-id="event-01"]')).toHaveCount(0);
			const dialog = page.getByRole("dialog", { name: "查找聊天记录" });
			const query = dialog.getByRole("searchbox");
			await query.fill("{");
			await expect(dialog.getByRole("status")).toContainText("找到 1 条");
			await expect(dialog.getByText(/visible/)).toBeVisible();
			await expect(dialog).not.toContainText("internal");
			await query.fill("article");
			await expect(dialog.getByTitle(url)).toContainText(url);
			await expect(dialog).not.toContainText("internal");
		});
		test("jump to a message and resume the same search position until dismissed", async ({ page }) => {
			const items = Array.from({ length: 45 }, (_, i) =>
				message(`row-${i + 10}`, `${i % 2 ? "周报" : "聊天"} ${i}`, true),
			);
			await isolateChat(page, { items });
			await page.goto("/ai");
			const open = page.getByRole("button", { name: "查找聊天记录", exact: true });
			const dialog = page.getByRole("dialog", { name: "查找聊天记录" });
			const query = dialog.getByRole("searchbox");
			const keyboard = async (height: number) => {
				if (width !== 390) return;
				await page.evaluate(
					(height) => window.dispatchEvent(new CustomEvent("yonder-keyboard", { detail: { height, duration: 0 } })),
					height,
				);
				if (height)
					await expect.poll(async () => Math.round((await dialog.boundingBox())?.height ?? 0)).toBe(844 - height);
			};
			await open.click();
			await keyboard(317);
			await query.fill("周报");
			const result = dialog.getByRole("button", { name: /周报 9/ });
			await result.scrollIntoViewIfNeeded();
			await expect(result).toBeInViewport();
			if (width === 1366) await expect(query).toBeInViewport();
			const top = await result.evaluate((el) => el.getBoundingClientRect().top);
			if (width === 390) await result.tap();
			else await result.press("Enter");
			await expect(dialog).toBeHidden();
			await keyboard(0);
			const bubble = page.locator('[data-message-id="row-19"] .message-bubble');
			await expect(bubble).toBeInViewport();
			if (width !== 390) await expect(bubble).toBeFocused();
			await open.click();
			await expect(query).toHaveValue("周报");
			await keyboard(317);
			await expect(result).toBeInViewport();
			await expect.poll(() => result.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
			await page.keyboard.press("Escape");
			await expect(open).toBeFocused();
			await open.click();
			await expect(query).toHaveValue("");
		});
		test("fill sparse results automatically, suspend offscreen and stop on a repeated cursor", async ({ page }) => {
			await isolateChat(page);
			const requests: string[] = [];
			const batch = (start: number, text: string) =>
				Array.from({ length: 20 }, (_, i) => message(`row-${start + i}`, `${text} ${i}`));
			await page.route("**/v1/conversations/*/messages?*", (route) => {
				const cursor = new URL(route.request().url()).searchParams.get("cursor");
				if (cursor) requests.push(cursor);
				const json = !cursor
					? { items: batch(40, "聊天"), nextCursor: "first" }
					: cursor === "first"
						? { items: [message("row-39", "无关")], nextCursor: "second" }
						: cursor === "second"
							? { items: batch(15, "周报"), nextCursor: "third" }
							: { items: [message("row-14", "最早周报")], nextCursor: "first" };
				return route.fulfill({ json: { ...json, hasMore: true } });
			});
			await page.goto("/ai");
			await page.getByRole("button", { name: "查找聊天记录", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "查找聊天记录" });
			await dialog.getByRole("searchbox").fill("周报");
			await expect(dialog.getByRole("status")).toContainText("找到 20 条");
			await expect(dialog.getByText("查找更早的消息")).toHaveCount(0);
			expect(requests).toEqual(["first", "second"]);
			await dialog.getByText("周报 0", { exact: true }).scrollIntoViewIfNeeded();
			await dialog.getByRole("button", { name: "继续查找更早消息" }).click();
			await expect(dialog.getByText("最早周报")).toBeVisible();
			await expect(dialog.getByRole("status")).toContainText("找到 21 条");
			await dialog.getByRole("searchbox").fill("不存在");
			await expect(dialog.getByRole("status")).toContainText("找到 0 条");
			await expect(dialog.locator("[aria-hidden].h-px")).toHaveCount(0);
			expect(requests).toEqual(["first", "second", "third"]);
		});
		test("do not loop after a failed load and retry on request", async ({ page }) => {
			await isolateChat(page);
			let attempts = 0;
			await page.route("**/v1/conversations/*/messages?*", (route) => {
				if (!new URL(route.request().url()).searchParams.has("cursor")) {
					const items = Array.from({ length: 20 }, (_, i) => message(`row-${20 + i}`, "聊天"));
					return route.fulfill({ json: { items, nextCursor: "earlier", hasMore: true } });
				}
				if (++attempts === 1) return route.fulfill({ status: 400, json: { code: "bad_request" } });
				return route.fulfill({ json: { items: [message("row-09", "上周周报")], nextCursor: null, hasMore: false } });
			});
			await page.goto("/ai");
			await page.getByRole("button", { name: "查找聊天记录", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "查找聊天记录" });
			await dialog.getByRole("searchbox").fill("周报");
			await dialog.getByRole("button", { name: "重试加载更早的消息" }).click();
			await expect(dialog.getByText("上周周报")).toBeVisible();
			expect(attempts).toBe(2);
		});
	});

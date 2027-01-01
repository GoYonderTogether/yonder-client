import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message, recordingTask } from "./chat-fixture.ts";

for (const width of [1180, 390]) {
	test.describe(`${width}px`, () => {
		test.use({ viewport: { width, height: 820 }, reducedMotion: "reduce" });
		for (const kind of ["messages", "meeting"] as const) {
			test(`${kind} keeps direct actions without public links`, async ({ page }, info) => {
				const text = "周五试用新版录音笔记，周一收集反馈。";
				const source = message("share-source-01", kind === "messages" ? text : "");
				const meeting = {
					id: "share-meeting",
					title: "录音笔记试用",
					status: "completed" as const,
					transcriptPreview: "仅原文可见",
				};
				if (kind === "meeting") source.meeting = meeting;
				await isolateChat(page, { items: [source] });
				if (kind === "meeting")
					await recordingTask(page, { ...meeting, startedAt: Date.parse(source.createdAt), durationMs: 9000 });
				await page.route(`**/v1/meetings/${meeting.id}`, (route) =>
					route.fulfill({
						json: {
							...meeting,
							conversationId: conversation.id,
							sourceState: "ended",
							startedAt: Date.parse(source.createdAt),
							durationMs: 9000,
							segments: [],
							batches: [],
							transcript: "仅原文可见",
							summary: text,
							progress: { completedBatches: 1, totalBatches: 1, percent: 100 },
						},
					}),
				);
				const calls: string[] = [];
				page.on("request", (request) => {
					if (new URL(request.url()).pathname.startsWith("/v1/links")) calls.push(request.method());
				});
				await page.addInitScript(() => {
					Object.defineProperty(navigator, "share", {
						value: async (data: ShareData) => {
							document.body.dataset.shared = JSON.stringify(data);
						},
					});
				});
				await page.goto(`/messages/${conversation.id}`);
				const row = page.locator('[data-message-id="share-source-01"]');
				if (kind === "messages") {
					await row.locator(".message-bubble").click({ button: "right" });
					await page.getByRole("menuitem", { name: "转发", exact: true }).click();
					await expect(
						page.getByRole("dialog", { name: "分享给" }).getByRole("button", { name: "选择聊天" }),
					).toBeVisible();
				} else {
					await row.getByRole("button").click();
					await page
						.locator("[data-item-recording]")
						.getByRole("button", { name: /查看录音笔记/ })
						.click();
					const reader = page.getByRole("region", { name: meeting.title });
					await reader.getByRole("radio", { name: "整理稿" }).click({ force: true });
					await expect(reader.getByText(text)).toBeVisible();
				}
				await page.evaluate(() => document.fonts.ready);
				await page.screenshot({ path: info.outputPath(`${kind}-${width}.png`), animations: "disabled" });
				await expect(page.getByRole("button", { name: "分享链接", exact: true })).toHaveCount(0);
				if (kind === "messages") {
					const share = page.getByRole("dialog", { name: "分享给" }).getByRole("button", { name: "系统分享" });
					await expect(share).toBeInViewport({ ratio: 1 });
					await share.click();
					await expect(page.locator("body")).toHaveAttribute("data-shared", JSON.stringify({ text }));
				} else {
					await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
					await page.getByRole("button", { name: "复制 Markdown" }).click();
					await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
				}
				expect(calls).toEqual([]);
			});
		}
		test("account settings omit public links", async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			await page.goto("/me/account");
			await expect(page.getByRole("button", { name: "查看设备" })).toBeVisible();
			await page.evaluate(() => document.fonts.ready);
			await page.screenshot({ path: info.outputPath(`account-${width}.png`), animations: "disabled" });
			await expect(page.getByRole("button", { name: "我的分享链接" })).toHaveCount(0);
		});
	});
}
for (const locale of ["zh-CN", "en"] as const) {
	test(`chat uses system sharing without probing WeChat in ${locale}`, async ({ page }, info) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await isolateChat(page, { locale, items: [message("share-row", "East Lake")] });
		await page.setViewportSize({ width: 390, height: 820 });
		await page.goto("/ai");
		const bubble = page.locator('[data-message-id="share-row"] .message-bubble');
		await expect(bubble).toBeVisible();
		await page.evaluate(() => {
			Object.defineProperty(window, "__TAURI_INTERNALS__", {
				value: {
					invoke: async (name: string) => {
						if (name.startsWith("plugin:yonder-wechat|")) document.body.dataset.wechatCall = name;
						return name === "plugin:yonder-wechat|available";
					},
				},
			});
			Object.defineProperty(navigator, "share", { value: async () => {} });
		});
		await bubble.click({ button: "right" });
		await page.getByRole("menuitem", { name: locale === "en" ? "Forward" : "转发", exact: true }).click();
		const buttons = page.locator(".forward-share-actions button");
		await expect(buttons).toHaveText(
			locale === "en" ? ["Chats", "System share", "Copy text"] : ["选择聊天", "系统分享", "复制文字"],
		);
		await expect(page.locator("body")).not.toHaveAttribute("data-wechat-call", /.+/);
		await page.evaluate(() => document.fonts.ready);
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 820 });
			for (const button of await buttons.all()) {
				await expect(button).toBeInViewport({ ratio: 1 });
			}
			const positions = await buttons.evaluateAll((items) =>
				items.map((button) => {
					const box = button.getBoundingClientRect();
					const icon = button.querySelector("span");
					if (!icon || !button.lastChild) throw Error("Missing share icon or label");
					const label = document.createRange();
					label.selectNodeContents(button.lastChild);
					const text = label.getBoundingClientRect();
					return {
						y: box.top,
						fits:
							label.getClientRects().length === 1 &&
							text.left >= box.left - 1 &&
							text.right <= box.right + 1 &&
							text.top >= icon.getBoundingClientRect().bottom,
					};
				}),
			);
			expect(positions.every((item) => item.fits)).toBe(true);
			expect(new Set(positions.map((item) => item.y)).size).toBe(1);
			await page.screenshot({ path: info.outputPath(`channels-${locale}-${width}.png`), animations: "disabled" });
		}
	});
}

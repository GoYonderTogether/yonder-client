import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const code = "1".repeat(32);
const expiresAt = "2027-01-28T12:00:00Z";

for (const width of [1180, 390]) {
	test.describe(`${width}px`, () => {
		test.use({ viewport: { width, height: 820 }, reducedMotion: "reduce" });
		for (const kind of ["messages", "meeting"] as const) {
			test(`review only the chosen ${kind} text before publishing and revoke it`, async ({ page }, info) => {
				const text = "周五试用新版录音笔记，周一收集反馈。";
				const source = message("share-source", kind === "messages" ? text : "");
				const meeting = {
					id: "share-meeting",
					title: "录音笔记试用",
					status: "completed" as const,
					transcriptPreview: "仅原文可见",
				};
				if (kind === "meeting") source.meeting = meeting;
				await isolateChat(page, { items: [source] });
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
				const calls: unknown[] = [];
				await page.route("**/v1/links**", (route) => {
					const request = route.request();
					if (request.method() === "POST") {
						calls.push(request.postDataJSON());
						if (calls.length === 1)
							return route.fulfill({ status: 409, json: { error: { code: "conflict_version" } } });
						return route.fulfill({ json: { code, expiresAt, kind, text } });
					}
					calls.push(request.method());
					return route.fulfill({ json: { ok: true } });
				});
				await page.goto(`/messages/${conversation.id}`);
				const row = page.locator('[data-message-id="share-source"]');
				if (kind === "messages") {
					await row.locator(".message-bubble").click({ button: "right" });
					await page.getByRole("menuitem", { name: "转发", exact: true }).click();
					await expect(page.getByRole("dialog", { name: "转发消息" }).getByRole("checkbox").first()).toBeVisible();
				} else {
					await row.getByRole("button").click();
					const reader = page.getByRole("region", { name: meeting.title });
					await reader.getByRole("radio", { name: "整理稿" }).click({ force: true });
					await expect(reader.getByText(text)).toBeVisible();
				}
				await page.evaluate(() => document.fonts.ready);
				await page.screenshot({ path: info.outputPath(`${kind}-${width}.png`), animations: "disabled" });
				const open = page.getByRole("button", { name: "分享链接", exact: true });
				await open.click();
				const preview = page.getByRole("dialog", { name: "预览公开内容" });
				await expect(preview).toContainText(text);
				await expect(preview).not.toContainText("仅原文可见");
				await page.keyboard.press("Escape");
				await expect(open).toBeVisible();
				expect(calls).toHaveLength(0);
				await open.click();
				await page.screenshot({ path: info.outputPath(`preview-${kind}-${width}.png`), animations: "disabled" });
				const create = preview.getByRole("button", { name: "创建公开链接" });
				await create.click();
				await expect(preview).toContainText("原文已更新");
				const payload = {
					source: kind === "messages" ? { kind, messageIds: [source.id] } : { kind, meetingId: meeting.id },
					text,
				};
				expect(calls).toEqual([payload]);
				await preview.getByRole("button", { name: "关闭" }).click();
				await open.click();
				await create.click();
				const created = page.getByRole("dialog", { name: "分享链接" });
				await expect(created).toContainText(text);
				await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
				await created.getByRole("button", { name: "复制链接" }).click();
				await expect
					.poll(() => page.evaluate(() => navigator.clipboard.readText()))
					.toBe(`https://yonderbot.net/s/${code}`);
				await page.screenshot({ path: info.outputPath(`created-${kind}-${width}.png`), animations: "disabled" });
				await created.getByRole("button", { name: "撤销链接" }).click();
				expect(calls).toEqual([payload, payload]);
				await created.getByRole("button", { name: "确认撤销" }).click();
				await expect(created).toContainText("链接已失效");
				expect(calls).toEqual([payload, payload, "DELETE"]);
			});
		}
		test("owner can manage links without the original", { tag: "@links" }, async ({ page }, info) => {
			await isolateChat(page, { items: [] });
			await page.route("**/v1/links", (route) =>
				route.fulfill({
					json: { links: [{ code, expiresAt, text: "公开的文字\n第二行\n第三行\n第四行", kind: "messages" }] },
				}),
			);
			await page.route(`**/v1/links/${code}`, (route) => route.fulfill({ json: { ok: true } }));
			await page.goto("/me/account");
			await expect(page.getByRole("button", { name: "查看设备" })).toBeVisible();
			await page.evaluate(() => document.fonts.ready);
			await page.screenshot({ path: info.outputPath(`account-${width}.png`), animations: "disabled" });
			await page.getByRole("button", { name: "我的分享链接" }).click();
			const list = page.getByRole("dialog", { name: "我的分享链接" });
			await expect(list).toContainText("公开的文字");
			await list.locator("summary").click();
			await expect(list.locator("details p")).toContainText("第四行");
			await list.getByRole("button", { name: "撤销链接" }).click();
			await list.getByRole("button", { name: "确认撤销" }).click();
			await expect(list).not.toContainText("公开的文字");
		});
	});
}

for (const locale of ["zh-CN", "en"] as const) {
	test(`four mobile sharing actions keep complete, balanced rows in ${locale}`, async ({ page }) => {
		await isolateChat(page, { locale, items: [message("share-row", "East Lake")] });
		await page.setViewportSize({ width: 390, height: 820 });
		await page.goto("/ai");
		const bubble = page.locator('[data-message-id="share-row"] .message-bubble');
		await expect(bubble).toBeVisible();
		await page.evaluate(() => {
			Object.defineProperty(window, "__TAURI_INTERNALS__", {
				value: { invoke: async (name: string) => name === "plugin:yonder-wechat|available" },
			});
			Object.defineProperty(navigator, "share", { value: async () => {} });
		});
		await bubble.click({ button: "right" });
		await page.getByRole("menuitem", { name: locale === "en" ? "Forward" : "转发", exact: true }).click();
		const buttons = page.locator(".forward-share-actions button");
		await expect(buttons).toHaveCount(4);
		await page.evaluate(() => document.fonts.ready);
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 820 });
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
			const [first, second, third, fourth] = positions.map((item) => item.y);
			expect(first).toBe(second);
			expect(third).toBe(fourth);
			if (locale === "zh-CN" && width === 390) expect(second).toBe(third);
		}
	});
}

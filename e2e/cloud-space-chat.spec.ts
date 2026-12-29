import { devices, expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 13"];
for (const temporary of [false, true])
	for (const width of [390, 1280, 320])
		test(
			temporary
				? `temporary storage accepts the file and warns once at ${width}px`
				: `storage refusal keeps the queued attachment at ${width}px`,
			async ({ browser, baseURL }, info) => {
				const context = await browser.newContext({ ...(width < 640 ? iphone : {}), baseURL });
				try {
					const page = await context.newPage();
					await page.setViewportSize({ width, height: width === 320 ? 660 : width === 390 ? 844 : 820 });
					await isolateChat(page, { dark: width === 320 });
					let attempts = 0;
					const attachment = {
						id: "att-temp",
						name: "项目笔记.txt",
						kind: "file",
						mimeType: "text/plain",
						size: 4,
						expiresAt: "2027-01-05T12:00:00Z",
					};
					if (temporary)
						await page.route("**/v1/conversations/*/messages", (route) => {
							if (route.request().method() !== "POST") return route.fallback();
							const payload = route.request().postDataJSON();
							const saved = {
								...message("sent-11", payload.body, true),
								attachments: [attachment],
								clientNonce: payload.clientNonce,
							};
							return route.fulfill({ json: { message: saved, clientNonce: payload.clientNonce } });
						});
					const limit = 1e11;
					await page.route("**/v1/attachments", (route) => {
						attempts++;
						if (temporary) return route.fulfill({ json: attachment });
						return route.fulfill({
							status: 413,
							json: {
								error: { code: "upload_invalid", message: "upload_invalid", details: { reason: "storage_limit" } },
							},
						});
					});
					await page.route("**/v1/storage/quota", (route) =>
						route.fulfill({
							json: {
								...(temporary
									? {
											retention: {
												days: 7,
												temporaryBytes: attempts * 4,
												nextExpiry: attempts ? attachment.expiresAt : null,
											},
										}
									: {}),
								total: { usedBytes: limit + (temporary ? attempts * 4 : 0), limitBytes: limit },
								tier: "free",
								limits: { free: limit, plus: 5 * limit, pro: 20 * limit, max: 100 * limit },
								attachments: { usedBytes: limit + (temporary ? attempts * 4 : 0), limitBytes: limit },
								meetings: { usedBytes: 0, limitBytes: null },
								maxAttachmentBytes: 52428800,
							},
						}),
					);
					await page.goto(`/messages/${conversation.id}`);
					const editor = page.getByRole("textbox", { name: /^(?:对|和) 界面验收/ });
					const file = { name: "项目笔记.txt", mimeType: "text/plain", buffer: Buffer.from("mock") };
					if (width >= 640) {
						await editor.fill("请帮我整理这份文档");
						await page.getByLabel("上传文件", { exact: true }).setInputFiles(file);
						await page.getByRole("button", { name: "发送", exact: true }).click();
					} else {
						await page.getByRole("button", { name: "添加附件", exact: true }).click();
						const chooser = page.waitForEvent("filechooser");
						await page
							.locator(".composer-mobile-attachment-grid")
							.getByRole("button", { name: "发送文件", exact: true })
							.click();
						await (await chooser).setFiles(file);
					}
					await expect.poll(() => attempts).toBe(1);
					if (temporary) {
						await expect(page.locator('[data-attachment-id="att-temp"]').first()).toBeVisible();
						await expect(page.getByText(/云空间不足，超额.*7 天/)).toBeVisible();
					} else await expect(page.getByRole("button", { name: "重试", exact: true })).toBeVisible();
					const manage = page.getByRole("button", { name: "管理云空间" });
					await expect(manage).toBeVisible();
					await page.screenshot({ path: info.outputPath(`attachment-${width}.png`), animations: "disabled" });
					await editor.fill("下一条草稿");
					await manage.click();
					await expect(page).toHaveURL(/\/me\/quota\/storage$/);
					await expect(page.getByText(/100 GB/).first()).toBeVisible();
					await expect(manage).toHaveCount(0);
					await page.goBack();
					await expect(editor).toHaveValue("下一条草稿");
					if (temporary) await expect(manage).toHaveCount(0);
					else await expect(manage).toBeVisible();
					expect(attempts).toBe(1);
				} finally {
					await context.close();
				}
			},
		);

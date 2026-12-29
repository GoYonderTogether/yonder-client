import { expect, test } from "@playwright/test";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

test("a dropped local database connection recovers before the next edit and send", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const api = await isolateChat(page);
	await page.addInitScript(() => {
		const open = IDBFactory.prototype.open;
		IDBFactory.prototype.open = function (name, version) {
			const request = open.call(this, name, version);
			if (name === "yonder-chat")
				request.addEventListener("success", () => {
					window.addEventListener(
						"drop-storage",
						() => {
							request.result.close();
							request.result.dispatchEvent(new Event("close"));
						},
						{ once: true },
					);
				});
			return request;
		};
	});
	await page.goto(`/messages/${conversation.id}`);
	const input = page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…|发消息)$/u });
	await expect(input).toBeEditable();
	await expect.poll(api.connected).toBe(true);
	await page.evaluate(() => window.dispatchEvent(new Event("drop-storage")));
	const text = "请先确认设备，再继续下一步。";
	await input.fill(text);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				const opened = indexedDB.open("yonder-chat");
				return new Promise<string[]>((resolve, reject) => {
					opened.onsuccess = () => {
						const db = opened.result;
						const drafts = db
							.transaction("records")
							.objectStore("records")
							.getAll(IDBKeyRange.bound("draft:", "draft:\uffff"));
						drafts.onsuccess = () => resolve(drafts.result.map((draft) => draft.text));
						drafts.onerror = () => reject(drafts.error);
						db.close();
					};
					opened.onerror = () => reject(opened.error);
				});
			}),
		)
		.toContain(text);
	await page.screenshot({ path: testInfo.outputPath("edit.png"), animations: "disabled" });
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect(page.locator('[data-message-id="sent-11"]')).toContainText(text);
	await page.screenshot({ path: testInfo.outputPath("sent.png"), animations: "disabled" });
	await expect.poll(() => api.sent.length).toBe(1);
	await expect(input).toHaveValue("");
	await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a quoted correction survives blocked local writes and reaches the original chat once", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const original = message("bot-02", "家里这台电脑查清了。");
	const api = await isolateChat(page, { items: [original] });
	await page.route(`**/v1/conversations/${conversation.id}/messages`, async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const input = route.request().postDataJSON();
		api.sent.push(input);
		const replyTo = { id: original.id, senderId: original.senderId, snippet: original.body };
		return route.fulfill({
			json: {
				clientNonce: input.clientNonce,
				message: {
					...message("sent-11", input.body, true),
					clientNonce: input.clientNonce,
					replyToId: input.replyToId,
					replyTo,
				},
			},
		});
	});
	await page.goto(`/messages/${conversation.id}`);
	const input = page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…|发消息)$/u });
	await expect(input).toBeEditable();
	await expect.poll(api.connected).toBe(true);
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (typeof key === "string" && /^(draft|outbox):/.test(key)) {
				if (key.startsWith("outbox:")) sessionStorage.setItem("blocked", key.split(":").at(-1) ?? "");
				throw new DOMException("Write interrupted", "UnknownError");
			}
			return put.call(this, value, key);
		};
	});
	const row = page.locator('[data-message-id="bot-02"]');
	await row.locator(".message-bubble").hover();
	await row.getByRole("button", { name: "回复", exact: true }).click();
	const text = "修复问题";
	await input.fill(text);
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect(page.getByText(/尚未确认发送/).or(page.locator('[data-message-id="sent-11"]'))).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath("quoted.png"), animations: "disabled" });
	const nonce = await page.evaluate(() => sessionStorage.getItem("blocked"));
	expect(nonce).toBeTruthy();
	expect(api.sent).toEqual([expect.objectContaining({ body: text, clientNonce: nonce, replyToId: original.id })]);
	await expect(input).toHaveValue("");
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.locator('[data-message-id="sent-11"]')).toContainText(original.body ?? "");
});

test("a replaced login cannot send from an old tab even if the draft is still visible", async ({ page }) => {
	const api = await isolateChat(page);
	await page.goto(`/messages/${conversation.id}`);
	const input = page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…|发消息)$/u });
	await expect(input).toBeEditable();
	await expect.poll(api.connected).toBe(true);
	await input.fill("留在原账号");
	await page.evaluate(
		() =>
			new Promise<void>((resolve, reject) => {
				const opened = indexedDB.open("yonder-chat");
				opened.onsuccess = () => {
					const tx = opened.result.transaction("records", "readwrite");
					tx.objectStore("records").put("another-session", 0);
					tx.oncomplete = () => {
						opened.result.close();
						resolve();
					};
					tx.onabort = () => reject(tx.error);
				};
				opened.onerror = () => reject(opened.error);
			}),
	);
	await page.getByRole("button", { name: "发送", exact: true }).click();
	await expect(page.getByText(/尚未确认发送/)).toBeVisible();
	await expect(input).toHaveValue("留在原账号");
	expect(api.sent).toHaveLength(0);
});

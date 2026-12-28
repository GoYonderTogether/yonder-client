import { expect, test } from "@playwright/test";
import { conversation, isolateChat } from "./chat-fixture.ts";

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

test("blocked writes preserve the correction until a single successful retry", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1180, height: 760 });
	const api = await isolateChat(page);
	await page.goto(`/messages/${conversation.id}`);
	const input = page.getByRole("textbox", { name: /^(?:对 .*说点什么|和 .*说…|发消息)$/u });
	await expect(input).toBeEditable();
	await expect.poll(api.connected).toBe(true);
	const restore = await page.evaluateHandle(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (value, key) {
			if (typeof key === "string" && /^(draft|outbox):/.test(key))
				throw new DOMException("Write interrupted", "UnknownError");
			return put.call(this, value, key);
		};
		return () => {
			IDBObjectStore.prototype.put = put;
		};
	});
	const text = "请先确认设备，再继续下一步。";
	await input.fill(text);
	const send = page.getByRole("button", { name: "发送", exact: true });
	await send.click();
	await expect(page.getByText(/本地缓存读写失败/)).toBeVisible();
	await expect(page.getByText(/尚未确认发送/)).toBeVisible();
	await expect(input).toHaveValue(text);
	expect(api.sent).toHaveLength(0);
	await page.screenshot({ path: testInfo.outputPath("blocked.png"), animations: "disabled" });
	await restore.evaluate((allow) => allow());
	await send.click();
	await expect(page.locator('[data-message-id="sent-11"]')).toContainText(text);
	await expect.poll(() => api.sent.length).toBe(1);
	await expect(input).toHaveValue("");
	await expect(page.getByRole("alert")).toHaveCount(0);
});

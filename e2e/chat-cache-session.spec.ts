import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, type Page, test } from "@playwright/test";

type Cache = typeof import("../packages/ui/data/src/storage/chat-cache.ts");
declare global {
	interface Window {
		cache: Cache;
	}
}

// Two real documents share IndexedDB but have separate module state. No server or login credentials.
async function openTab(page: Page) {
	await page.route("http://127.0.0.1/**", async (route) => {
		if (route.request().url().endsWith("/chat-cache.ts")) {
			const source = readFileSync(new URL("../packages/ui/data/src/storage/chat-cache.ts", import.meta.url), "utf8");
			return route.fulfill({ contentType: "text/javascript", body: stripTypeScriptTypes(source) });
		}
		return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
	});
	await page.goto("http://127.0.0.1/");
	await page.evaluate(async () => {
		const url = "/chat-cache.ts";
		window.cache = await import(url);
		await window.cache.openChatCache();
	});
}

test("sign-out fences off an old tab even after the same owner signs back in", async ({ page, context }) => {
	await openTab(page);
	const old = await context.newPage();
	await openTab(old);
	await old.evaluate(() => window.cache.writeChatCache("draft:A:c", "before"));
	expect(await page.evaluate(() => window.cache.readChatCache("draft:A:c"))).toBe("before");
	await page.evaluate(() => window.cache.clearChatCache());
	const writeLate = () =>
		old.evaluate(async () => {
			const c = window.cache;
			await c
				.writeChatCache(c.outboxCacheKey("A", "c", "late"), { files: [{ blob: new Blob(["old"]) }] })
				.catch((error) => {
					if (error?.message !== "session_changed") throw error;
				});
		});
	await writeLate();
	const readLate = (tab: Page) =>
		tab.evaluate(async () => (await window.cache.readOutgoingAttachment("A", "outbox-attachment:c:late:0"))?.text());
	const observer = await context.newPage();
	await openTab(observer);
	expect(await readLate(observer)).toBeUndefined();
	await page.evaluate(() => window.cache.clearChatCache("login"));
	await page.evaluate(() => window.cache.writeChatCache("draft:A:c", "after"));
	// Losing the IndexedDB handle must not let the stale document adopt a new login.
	await old.evaluate(async () => {
		const db = (await window.cache.openChatCache()).transaction("records").db;
		db.close();
		db.dispatchEvent(new Event("close"));
	});
	await writeLate();
	expect(await readLate(page)).toBeUndefined();
	await old.evaluate(() => window.cache.clearChatCache());
	expect(await page.evaluate(() => window.cache.readChatCache("draft:A:c"))).toBe("after");
});

test("stale edits, deletion and direct transactions cannot mutate a new session", async ({ page, context }) => {
	await openTab(page);
	const old = await context.newPage();
	await openTab(old);
	await page.evaluate(async () => {
		const c = window.cache;
		await c.clearChatCache("login");
		await c.writeChatCache("draft:B:c", "new");
		await c.writeChatCache("outbox:B:c:1", { message: { createdAt: "1" } });
	});
	await old.evaluate(async () => {
		const c = window.cache;
		await c.updateChatCache("draft:B:c", () => "stale").catch(() => {});
		await c.removeChatCache("draft:B:c").catch(() => {});
		await c.discardOutgoingDraftRecords("B", "c").catch(() => {});
		const db = await c.openChatCache();
		await new Promise<void>((resolve) => {
			const tx = db.transaction("records", "readwrite");
			tx.objectStore("records").put("stale", "image");
			tx.onabort = tx.oncomplete = () => resolve();
		});
	});
	expect(await page.evaluate(() => window.cache.readChatCache("draft:B:c"))).toBe("new");
	expect(await page.evaluate(() => window.cache.chatCacheKeys(""))).toEqual(["draft:B:c", "outbox:B:c:1"]);
});

test("legacy records survive offline reload and tabs in one session can both edit", async ({ page, context }) => {
	await openTab(page);
	await page.evaluate(async () => {
		// Legacy version 1 data, without a session marker.
		const db = await new Promise<IDBDatabase>((resolve) => {
			const request = indexedDB.open("yonder-chat", 1);
			request.onsuccess = () => resolve(request.result);
		});
		const tx = db.transaction("records", "readwrite");
		tx.objectStore("records").put({ files: [{ blob: new Blob(["png"]) }] }, "outbox:A:c:1");
		await new Promise<void>((resolve) => {
			tx.oncomplete = () => resolve();
		});
		db.close();
	});
	await context.setOffline(true);
	await page.reload();
	await page.evaluate(async () => {
		const url = "/chat-cache.ts";
		window.cache = await import(url);
	});
	expect(
		await page.evaluate(async () =>
			(await window.cache.readOutgoingAttachment("A", "outbox-attachment:c:1:0"))?.text(),
		),
	).toBe("png");
	await page.evaluate(() => window.cache.clearChatCache("login"));
	const second = await context.newPage();
	await openTab(second);
	await second.evaluate(() => window.cache.writeChatCache("draft:A:c", "first"));
	await page.evaluate(() => window.cache.updateChatCache<string>("draft:A:c", (value) => `${value}+second`));
	expect(await second.evaluate(() => window.cache.listChatCache(""))).toEqual(["first+second"]);
	await second.evaluate(() => window.cache.removeChatCache("draft:A:c"));
	expect(await page.evaluate(() => window.cache.chatCacheKeys(""))).toEqual([]);
});

test("sign-out between two queued writes removes the first and aborts the second", async ({ page, context }) => {
	await openTab(page);
	const old = await context.newPage();
	await openTab(old);
	// Keep a writer open so all three operations are queued before anything commits.
	const release = await old.evaluateHandle(async () => {
		const tx = (await window.cache.openChatCache()).transaction("records", "readwrite");
		let hold = true;
		const wait = () => {
			if (hold) tx.objectStore("records").get("hold").onsuccess = wait;
		};
		wait();
		return () => {
			hold = false;
		};
	});
	const first = await old.evaluateHandle(() => ({ done: window.cache.writeChatCache("draft:A:first", "before") }));
	const clearing = await page.evaluateHandle(() => ({ done: window.cache.clearChatCache() }));
	const last = await old.evaluateHandle(() => ({
		committed: window.cache.writeChatCache("draft:A:last", "after").then(
			() => true,
			() => false,
		),
	}));
	await release.evaluate((resume) => resume());
	await first.evaluate((write) => write.done);
	await clearing.evaluate((clear) => clear.done);
	expect(await last.evaluate((write) => write.committed)).toBe(false);
	const observer = await context.newPage();
	await openTab(observer);
	expect(await observer.evaluate(() => window.cache.chatCacheKeys(""))).toEqual([]);
});

test("an interrupted login rolls back the clear and leaves the prior session usable", async ({ page }) => {
	await openTab(page);
	const result = await page.evaluate(async () => {
		const c = window.cache;
		await c.writeChatCache("draft:A:c", "before");
		const clear = IDBObjectStore.prototype.clear;
		IDBObjectStore.prototype.clear = function () {
			const request = clear.call(this);
			request.onsuccess = () => this.transaction.abort();
			return request;
		};
		const succeeded = await c.clearChatCache("login").then(
			() => true,
			() => false,
		);
		IDBObjectStore.prototype.clear = clear;
		await c.writeChatCache("draft:A:d", "after");
		return { succeeded, drafts: await c.listChatCache("draft:") };
	});
	expect(result).toEqual({ succeeded: false, drafts: ["before", "after"] });
});

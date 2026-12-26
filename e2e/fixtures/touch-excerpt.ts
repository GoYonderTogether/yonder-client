import { expect, type Locator, type Page } from "@playwright/test";

/** A double tap opens the reader. Selection starts from the long-press menu. */
export async function selectMessageText(page: Page, body: Locator) {
	await body.scrollIntoViewIfNeeded();
	const box = await body.boundingBox();
	if (!box) throw Error("Missing message content");
	const session = await page.context().newCDPSession(page);
	const select = page.getByRole("menu", { name: "消息菜单" }).getByRole("menuitem", { name: "选取文字" });
	try {
		await session.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + 8, y: box.y + 12 }],
		});
		await expect(select).toBeVisible();
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} finally {
		await session.detach();
	}
	await select.tap();
	await expect(page.locator("[data-excerpt-menu]")).toBeVisible();
}

export async function dragExcerptHandle(page: Page, body: Locator, edge: "start" | "end", offset: number) {
	const handle = page.locator(`[data-excerpt-handle=${edge}]`);
	await expect(handle).toBeVisible();
	const point = await body.evaluate((el, offset) => {
		const range = document.createRange();
		range.setStart(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text, offset);
		range.collapse(true);
		const r = range.getBoundingClientRect();
		return { x: r.left, y: r.top + r.height / 2 };
	}, offset);
	const box = await handle.boundingBox();
	if (!box) throw Error("Missing selection handle");
	const session = await page.context().newCDPSession(page);
	try {
		await session.send("Input.dispatchTouchEvent", {
			type: "touchStart",
			touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
		});
		await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
		await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} finally {
		await session.detach();
	}
}

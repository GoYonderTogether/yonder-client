import { expect, type Locator, type Page, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";
import { simulateDesktopListHost } from "./fixtures/desktop-list-host.ts";

test.beforeEach(({ page }) => simulateDesktopListHost(page));

async function bounds(locator: Locator) {
	const box = await locator.boundingBox();
	if (!box) throw new Error("Expected a visible pane");
	return box;
}

async function hoverSeam(page: Page, splitter: Locator, x: number, y: number) {
	await page.mouse.move(x, y);
	await expect
		.poll(() =>
			splitter.evaluate(
				(element, [x, y]) => {
					const hit = document.elementFromPoint(x, y);
					return hit === element && getComputedStyle(hit).cursor === "col-resize";
				},
				[x, y],
			),
		)
		.toBe(true);
}

test("desktop panel resizing starts at the visible card edges", async ({ page }, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page, {
		items: [
			{
				...message("doc-01", "我整理了本周笔记。"),
				attachments: [{ id: "notes", name: "笔记.md", kind: "file", mimeType: "text/markdown", size: 12 }],
			},
		],
	});
	await page.route("**/v1/attachments/notes/content", (route) =>
		route.fulfill({ contentType: "text/markdown", body: "# 本周笔记" }),
	);
	// A list tab (Memory) keeps the workspace list; the AI page is the Bot chat itself.
	await page.goto("/memory");

	const main = page.locator('main[data-work-views-area="content"]');
	const list = page.getByRole("separator", { name: "拖动调整列表宽度" });
	const listWidth = Number(await list.getAttribute("aria-valuenow"));
	const listEdge = Math.ceil((await bounds(main)).x);
	const y = 220;

	await hoverSeam(page, list, listEdge, y);
	await page.screenshot({ path: info.outputPath("list-boundary-hover.png"), animations: "disabled" });
	await page.mouse.down();
	await page.mouse.move(listEdge + 40, y);
	await page.mouse.up();
	await expect(list).toHaveAttribute("aria-valuenow", String(listWidth + 40));
	await list.press("ArrowLeft");
	await expect(list).toHaveAttribute("aria-valuenow", String(listWidth + 24));
	await list.press("Home");
	await expect(list).toHaveAttribute("aria-valuenow", (await list.getAttribute("aria-valuemin")) ?? "");

	// Opening an actual file creates the second resizable seam.
	await page.goto("/ai");
	const expand = page.getByRole("button", { name: "展开详情", exact: true });
	await expect(expand).toHaveCount(0);
	await page.getByRole("button", { name: "打开 笔记.md", exact: true }).click();
	const detail = page.getByRole("separator", { name: "调整详情窗格宽度" });
	const detailPane = page.locator("[data-detail-pane]");
	await expect(detailPane).toBeVisible();
	const detailWidth = Number(await detail.getAttribute("aria-valuenow"));
	expect(detailWidth).toBe(452);
	await page.setViewportSize({ width: 1080, height: 900 });
	await expect(detail).toHaveAttribute("aria-valuenow", "332");
	expect((await bounds(main)).width).toBeGreaterThan(560);
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(detail).toHaveAttribute("aria-valuenow", String(detailWidth));
	const mainBox = await bounds(main);
	await hoverSeam(page, detail, Math.ceil(mainBox.x + mainBox.width), y);
	const detailEdge = Math.ceil((await bounds(detailPane)).x);
	await hoverSeam(page, detail, detailEdge, y);
	await page.screenshot({ path: info.outputPath("details-boundary-hover.png"), animations: "disabled" });
	await page.mouse.down();
	await page.mouse.move(detailEdge - 40, y);
	await page.mouse.up();
	await expect(detail).toHaveAttribute("aria-valuenow", String(detailWidth + 40));
	await detail.press("ArrowRight");
	await expect(detail).toHaveAttribute("aria-valuenow", String(detailWidth + 24));
	await detail.press("End");
	await expect(detail).toHaveAttribute("aria-valuenow", (await detail.getAttribute("aria-valuemax")) ?? "");
});

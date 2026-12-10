import { expect, type Locator, type Page, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";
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
	await isolateChat(page, { items: [] });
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

	// The chat's own detail pane (opened from its toolbar) is the second resizable seam.
	await page.goto("/ai");
	const expand = page.getByRole("button", { name: "展开详情", exact: true });
	await expect(expand).toBeVisible();
	await expand.click();
	const detail = page.getByRole("separator", { name: "调整详情窗格宽度" });
	const detailPane = page.locator("[data-detail-pane]");
	await expect(detailPane).toBeVisible();
	const detailWidth = Number(await detail.getAttribute("aria-valuenow"));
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

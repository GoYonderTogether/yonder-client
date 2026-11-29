import { fileURLToPath } from "node:url";
import { devices, expect, type Page, test } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";

const fixturePath = fileURLToPath(new URL("./fixtures/work-views-app.tsx", import.meta.url));
const appRoot = fileURLToPath(new URL("../apps/web", import.meta.url));
let vite: ViteDevServer;
let fixtureUrl: string;

test.beforeAll(async () => {
	vite = await createServer({
		root: appRoot,
		configFile: `${appRoot}/vite.config.ts`,
		server: { host: "127.0.0.1", port: 0, hmr: false },
	});
	await vite.listen(0);
	const address = vite.httpServer?.address();
	if (!address || typeof address === "string") throw new Error("Work views fixture server did not bind");
	fixtureUrl = `http://127.0.0.1:${address.port}/__work-views`;
});

test.afterAll(async () => vite?.close());

async function openFixture(page: Page, host: "desktop" | "web" | "phone") {
	await page.route(`${fixtureUrl}?*`, (route) =>
		route.fulfill({
			contentType: "text/html; charset=utf-8",
			// These are the shipped shell components with direct testing props. No fabricated sync endpoint.
			body: `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/@vite/client"></script><script type="module" src="/@fs${fixturePath}"></script></html>`,
		}),
	);
	await page.goto(`${fixtureUrl}?host=${host}`);
	const trigger = page.getByRole("button", { name: "查看运行中的工作视图" });
	const panel = page.getByRole("region", { name: "运行中的工作视图" });
	await expect(trigger).toBeVisible();
	await expect(trigger.locator("[data-work-view-layer]")).toHaveCount(3);
	await expect(trigger).not.toHaveText(/\d/u);
	await trigger.click();
	await expect(panel).toBeVisible();
	await expect(panel.locator("[data-work-view-row]")).toHaveCount(5);
	return { panel, trigger };
}

test("mixed desktop fixture exposes only the two local work views", async ({ page }, info) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const { panel } = await openFixture(page, "desktop");
	const local = panel.locator('[data-work-view-scope="local"]');
	const remote = panel.locator('[data-work-view-scope="remote"]');
	await expect(local).toHaveCount(2);
	await expect(remote).toHaveCount(3);
	await expect(remote.getByRole("button")).toHaveCount(0);
	await expect(remote.getByRole("link")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("work-views-mixed-fixture.png"), animations: "disabled" });
	await local.getByRole("button", { name: "预览站点导航调研" }).click();
	await expect(page.locator('[data-fixture-opened="local-browser"]')).toBeVisible();
});

test("web fixture renders all five views as read-only metadata", async ({ page }, info) => {
	await page.setViewportSize({ width: 1200, height: 800 });
	const { panel } = await openFixture(page, "web");
	await expect(panel.locator('[data-work-view-scope="remote"]')).toHaveCount(5);
	await expect(panel.getByRole("button", { name: /^预览/u })).toHaveCount(0);
	await expect(panel.getByRole("link")).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("work-views-web-readonly.png"), animations: "disabled" });
});

const { defaultBrowserType: _browser, ...phone } = devices["iPhone 13"];
test.describe("phone", () => {
	test.use({ ...phone, reducedMotion: "reduce" });
	test("read-only work views stay on screen and the composer can still be used", async ({ page }, info) => {
		const { panel, trigger } = await openFixture(page, "phone");
		await expect(panel.locator('[data-work-view-scope="remote"]')).toHaveCount(5);
		await expect(panel.getByRole("button", { name: /^预览/u })).toHaveCount(0);
		await expect
			.poll(async () => {
				const box = await trigger.boundingBox();
				return Boolean(box && box.x > 195 && box.y < 230);
			})
			.toBe(true);
		await page.screenshot({
			path: info.outputPath("work-views-phone-readonly.png"),
			animations: "disabled",
			scale: "css",
		});
		await page.setViewportSize({ width: 320, height: 670 });
		await expect
			.poll(async () => {
				const box = await panel.boundingBox();
				return Boolean(box && box.x >= 0 && box.x + box.width <= 320 && box.y >= 0 && box.y + box.height <= 670);
			})
			.toBe(true);
		await trigger.click();
		await expect(panel).toBeHidden();
		const composer = page.getByRole("textbox", { name: "给 Bot 发消息" });
		await composer.fill("只留在本机验收");
		await expect(composer).toHaveValue("只留在本机验收");
	});
});

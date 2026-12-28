import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

// The standalone site mounts InviteOnboarding at /download, unlike the main Web bundle.
test("standalone site keeps the early installer guide and updates it for other platforms", async ({ browser }) => {
	const dist = mkdtempSync(join(tmpdir(), "yonder-download-"));
	try {
		execFileSync("npm", ["run", "build:site", "-w", "@yonder/web", "--", "--outDir", dist], { stdio: "pipe" });
		for (const [path, userAgent, locale, hint, other, next] of [
			["/download", "Windows NT 10.0", "zh-CN", "选择简体中文或英语", "macOS", "应用程序"],
			["/download/", "Macintosh", "en-US", "drag Yonder", "Android", "APK"],
			["/download", "Android", "zh-CN", "APK", "Windows", "选择简体中文或英语"],
		] as const) {
			const page = await browser.newPage({
				userAgent,
				locale,
				colorScheme: "dark",
				viewport: { width: userAgent === "Android" ? 390 : 1280, height: 820 },
			});
			const downloads: string[] = [];
			let resume = () => {};
			const paused = new Promise<void>((resolve) => {
				resume = resolve;
			});
			try {
				await page.context().route("https://dl.zethai.cn/**", (route) => {
					downloads.push(route.request().url());
					return route.fulfill({ headers: { "Content-Disposition": "attachment" }, body: "installer" });
				});
				await page.route("https://site.test/**", async (route) => {
					const pathname = new URL(route.request().url()).pathname;
					if (pathname.startsWith("/v1/")) return route.fulfill({ json: { account: null } });
					if (pathname.endsWith(".js")) await paused;
					return route.fulfill({ path: join(dist, pathname === path ? "index.html" : pathname) });
				});
				await page.goto(`https://site.test${path}`, { waitUntil: "commit" });
				const button = page.locator(".io-primary-btn");
				const marks = page.locator('.io-brand img[src="/favicon.svg"], .io-mark img[src="/favicon.svg"]');
				await expect(marks).toHaveCount(2);
				await expect(marks.last()).toHaveCSS("color-scheme", "light");
				await button.click();
				await expect(page.getByRole("status")).toContainText(hint);
				await expect.poll(() => downloads.length).toBe(1);
				const positions = () =>
					page
						.locator(".io-primary-btn, .io-meta")
						.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().y)));
				const early = await positions();
				resume();
				await expect(page.locator("[data-landing-intro]")).toHaveCount(0);
				await expect(marks).toHaveCount(2);
				await expect(marks.last()).toHaveCSS("color-scheme", "light");
				await expect(page.getByRole("status")).toContainText(hint);
				await expect(page.locator(".io-header .site-account")).toBeVisible();
				expect(await positions()).toEqual(early);
				await page.getByRole("link", { name: other, exact: true }).click();
				await expect(page.getByRole("status")).toContainText(next);
				await button.click();
				await expect(page.getByRole("status")).toContainText(hint);
				await expect.poll(() => downloads.length).toBe(3);
				expect(downloads[0]).toEqual(downloads[2]);
				expect(downloads[0]).not.toEqual(downloads[1]);
			} finally {
				resume();
				await page.close();
			}
		}
	} finally {
		rmSync(dist, { recursive: true, force: true });
	}
});

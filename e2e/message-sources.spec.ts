import { readFile } from "node:fs/promises";
import { devices, expect, type Page, test } from "@playwright/test";
import type { Run } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";

const question = message("sources-01", "帮我查一下桌面应用离线同步的资料。", true);
const reply = message("sources-02", "我整理了关于本地缓存、离线队列和冲突处理的资料，原文可以从下面的来源打开。");
const examples = [
	{ title: "离线优先的数据架构与缓存策略", site: "工程手册", host: "engineering.example.com", color: "#3867a1" },
	{
		title: "Background Sync API — queued requests and retry behavior",
		site: "Web Docs",
		host: "docs.example.com",
		color: "#7252a3",
	},
	{
		title: "从本地写入到多设备合并：桌面客户端的同步与冲突处理实践",
		site: "开发者博客",
		host: "blog.example.com",
		color: "#287450",
	},
	{ title: "OfflineQueueAndConflictResolution".repeat(8), site: "示例代码", host: "code.example.com", color: null },
];
const mockIcon = (color: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" rx="3" fill="${color}"/><path d="M4 5h8v2H4zm0 4h5v2H4z" fill="white"/></svg>`;

async function mockSourceIcons(page: Page) {
	// Playwright aborts /favicon.ico before its route callback. Intercept these images in Chromium.
	const chrome = await page.context().newCDPSession(page);
	const requests: { url: URL; referer: string | undefined }[] = [];
	chrome.on("Fetch.requestPaused", ({ request, requestId }) => {
		const url = new URL(request.url);
		const referer = Object.entries(request.headers).find(([name]) => name.toLowerCase() === "referer")?.[1];
		requests.push({ url, referer });
		const color = examples.find(({ host }) => host === url.hostname)?.color;
		return chrome.send("Fetch.fulfillRequest", {
			requestId,
			responseCode: color ? 200 : 404,
			responseHeaders: [{ name: "Content-Type", value: "image/svg+xml" }],
			body: color ? Buffer.from(mockIcon(color)).toString("base64") : undefined,
		});
	});
	await chrome.send("Fetch.enable", { patterns: [{ urlPattern: "https://*.example.com/*", resourceType: "Image" }] });
	return requests;
}

const sources = Array.from({ length: 27 }, (_, index) => {
	const { title, site, host } = examples[index % examples.length];
	return { title, site, url: `https://${host}/offline-sync/${index + 1}` };
});
const run: Run = {
	id: "sources-run",
	conversationId: conversation.id,
	messageId: reply.id,
	userMessageId: question.id,
	status: "completed",
	activity: [{ label: "搜索网页", sources }],
};
const layouts = [
	{ name: "desktop", viewport: { width: 1280, height: 850 }, dark: false, mode: "wide" },
	{ name: "narrow-desktop-dark", viewport: { width: 800, height: 780 }, dark: true, mode: "medium" },
	{ name: "phone", viewport: { width: 390, height: 844 }, dark: false, mode: "mobile" },
];

for (const { name, viewport, dark, mode } of layouts) {
	test.describe(name, () => {
		const phone = mode === "mobile";
		test.use({
			viewport,
			isMobile: phone,
			hasTouch: phone,
			userAgent: phone ? devices["iPhone 13"].userAgent : undefined,
			reducedMotion: "reduce",
		});

		test("Grouped inline sources scroll independently and restore the collapsed message", async ({ page }, info) => {
			const answer = { ...reply, run };
			await isolateChat(page, { dark, items: [question, answer] });
			const imageRequests = await mockSourceIcons(page);
			await page.goto(`/messages/${conversation.id}`);
			const article = page.getByRole("log").locator(`article[data-message-id="${reply.id}"]`);
			const disclosure = article.getByRole("button", { name: "27 个来源" });
			const list = article.getByRole("list");
			await expect(page.locator("html")).toHaveAttribute("data-theme", dark ? "dark" : "light");
			await expect(page.locator("[data-layout-mode]")).toHaveAttribute("data-layout-mode", mode);
			await expect(disclosure).toBeInViewport();
			await expect(disclosure).toHaveAttribute("aria-expanded", "false");
			const surface = await disclosure.evaluate((el) => {
				const probe = document.createElement("span");
				probe.style.backgroundColor = "var(--color-bg-surface)";
				el.append(probe);
				const color = getComputedStyle(probe).backgroundColor;
				probe.remove();
				return color;
			});
			await expect(disclosure).toHaveCSS("background-color", surface);
			await expect(disclosure.locator("img")).toHaveCount(1);
			await expect(disclosure).toHaveText("出处27");
			const before = await article.boundingBox();
			const anchor = await disclosure.boundingBox();
			expect(anchor?.width).toBeLessThanOrEqual(Math.min(viewport.width * 0.35, 130));
			const replyFont = await article
				.locator("p")
				.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
			expect(await disclosure.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeLessThan(
				replyFont,
			);
			await expect(list).toHaveCount(0);
			await expect.poll(() => new Set(imageRequests.map(({ url }) => url.hostname)).size).toBe(1);
			if (name === "desktop") await page.screenshot({ path: info.outputPath("desktop-collapsed.png") });

			if (phone) await disclosure.tap();
			else await disclosure.press("Enter");
			await expect(disclosure).toHaveAttribute("aria-expanded", "true");
			const links = list.getByRole("link");
			await expect(links).toHaveCount(sources.length);
			await expect(links.first()).toContainText(sources[0].title);
			await expect(links.first()).toHaveAttribute("href", sources[0].url);
			await expect(list).toBeInViewport({ ratio: 1 });
			const expanded = await article.boundingBox();
			expect(expanded?.width).toEqual(before?.width);
			expect(expanded?.height).toBeGreaterThan(before?.height ?? 0);
			expect((await disclosure.boundingBox())?.width).toEqual(anchor?.width);
			await expect(list).toHaveCSS("position", "static");
			await expect(list).toHaveCSS("border-top-width", "1px");
			for (const [index, { host, color }] of examples.entries()) {
				const row = list.getByRole("listitem").nth(index);
				if (color) {
					const favicon = row.locator("img");
					await expect(favicon).toHaveAttribute("src", `https://${host}/favicon.ico`);
					await expect(favicon).toHaveAttribute("loading", "lazy");
					await expect.poll(() => favicon.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(16);
				} else await expect(row.locator('svg[aria-hidden="true"]')).toBeVisible();
				await expect(row.locator("img, svg")).toHaveCount(1);
			}
			expect(new Set(imageRequests.map(({ url }) => url.hostname))).toEqual(new Set(examples.map(({ host }) => host)));
			expect(imageRequests.every(({ url, referer }) => url.pathname === "/favicon.ico" && !referer)).toBe(true);
			const singleLine = await links
				.nth(3)
				.getByText(sources[3].title, { exact: true })
				.evaluate((element) => {
					const range = document.createRange();
					range.selectNodeContents(element);
					const [first, ...rest] = range.getClientRects();
					return Boolean(first && rest.every((rect) => rect.top < first.bottom && rect.bottom > first.top));
				});
			expect(singleLine).toBe(true);
			const bounds = await list.evaluate((element) => ({
				height: element.clientHeight,
				contentHeight: element.scrollHeight,
				width: element.clientWidth,
				contentWidth: element.scrollWidth,
			}));
			await expect(list).toHaveCSS("max-height", "320px");
			expect(bounds.height).toBeLessThanOrEqual(320);
			expect(bounds.contentHeight).toBeGreaterThan(bounds.height);
			expect(bounds.contentWidth).toBeLessThanOrEqual(bounds.width);
			await expect(links.last()).not.toBeInViewport();
			await disclosure.blur();
			await page.screenshot({ path: info.outputPath(`${name}-expanded.png`) });
			if (name === "desktop") {
				await page.context().route(sources[0].url, (route) => route.fulfill({ body: "Original source" }));
				const [popup] = await Promise.all([page.waitForEvent("popup"), links.first().click()]);
				await expect(popup).toHaveURL(sources[0].url);
				await popup.close();
				await expect(list).toBeVisible();
			}

			await disclosure.press("Tab");
			await expect(list).toBeFocused();
			const triggerBeforeScroll = await disclosure.boundingBox();
			await list.press("End");
			await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
			await expect(links.last()).toBeInViewport({ ratio: 0.75 });
			expect(await disclosure.boundingBox()).toEqual(triggerBeforeScroll);
			await expect(disclosure).toBeInViewport();
			if (phone) await disclosure.tap();
			else await disclosure.press("Space");
			await expect(disclosure).toHaveAttribute("aria-expanded", "false");
			await expect(list).toHaveCount(0);
			await disclosure.press("Enter");
			await disclosure.press("Tab");
			await page.keyboard.press("Escape");
			await expect(list).toHaveCount(0);
			await expect(disclosure).toBeFocused();
			await disclosure.click();
			await page.mouse.click(2, 2);
			await expect(list).toBeVisible();
			await disclosure.click();
			await expect(list).toHaveCount(0);
			expect(await article.boundingBox()).toEqual(before);
		});
	});
}

test("native CSP permits favicons and Feishu avatars but blocks unrelated external images", async ({ page }) => {
	const { app } = JSON.parse(
		await readFile(new URL("../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"),
	);
	const host = `https://${examples[0].host}`;
	const avatars = ["https://avatar.feishucdn.com/sample.svg", "https://img.larksuitecdn.com/sample.svg"];
	for (const url of avatars) {
		await page.route(url, (route) => route.fulfill({ contentType: "image/svg+xml", body: mockIcon("#3867a1") }));
	}
	for (const key of ["csp", "devCsp"]) {
		const rules = app.security[key].split("; ").filter((rule: string) => /feishucdn|larksuitecdn/.test(rule));
		expect(rules).toHaveLength(1);
		expect(rules[0]).toMatch(/^img-src /);
		await page.route(`**/favicon-policy-${key}`, (route) =>
			route.fulfill({
				contentType: "text/html",
				headers: { "content-security-policy": app.security[key] },
				body: `<img id="favicon" src="${host}/favicon.ico"><img id="blocked" src="${host}/other-image.svg">
					${avatars.map((url, i) => `<img id="avatar-${i}" src="${url}">`).join("")}`,
			}),
		);
	}
	const imageRequests = await mockSourceIcons(page);
	for (const key of ["csp", "devCsp"]) {
		await page.goto(`/favicon-policy-${key}`);
		await expect(page.locator("#favicon")).toHaveJSProperty("naturalWidth", 16);
		for (const i of avatars.keys()) await expect(page.locator(`#avatar-${i}`)).toHaveJSProperty("naturalWidth", 16);
		await expect(page.locator("#blocked")).toHaveJSProperty("complete", true);
		await expect(page.locator("#blocked")).toHaveJSProperty("naturalWidth", 0);
	}
	expect(imageRequests.every(({ url }) => url.pathname === "/favicon.ico")).toBe(true);
});

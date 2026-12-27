import { expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat } from "./chat-fixture.ts";

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const download = "/download?platform=ios";
const login = `/sign-in?next=${encodeURIComponent(download)}`;
const invitation = "https://testflight.apple.com/join/8C5Y9KHQ";
const join = (page: Page) => page.getByRole("link", { name: "加入 Yonder 内测" });
const getLink = (page: Page) => page.getByRole("link", { name: "登录后获取内测链接" });

async function loginFixture(page: Page, isNewAccount: boolean) {
	await isolateChat(page, isNewAccount ? { items: [] } : {});
	let signedIn = false;
	await page.route("**/v1/auth/refresh", (route) =>
		signedIn ? route.fallback() : route.fulfill({ status: 401, json: {} }),
	);
	await page.route("**/v1/auth/password", (route) => {
		signedIn = true;
		return route.fulfill({ json: { accessToken: "isolated-download-session", expiresIn: 3600, isNewAccount } });
	});
}

async function submitLogin(page: Page) {
	await page.locator("#sign-in-phone").fill("13800138000");
	await page.getByRole("button", { name: "用密码登录" }).click();
	await page.locator("#sign-in-password").fill("fixture-only");
	await page.locator("form .auth-primary").click();
}

test.use({ locale: "zh-CN", userAgent: iphone, viewport: { width: 390, height: 844 } });
for (const first of [false, true]) {
	test(`iOS login returns to the installation steps for ${first ? "new" : "existing"} accounts`, async ({
		page,
	}, info) => {
		await loginFixture(page, first);
		const requests: string[] = [];
		const visits: string[] = [];
		page.on("framenavigated", (frame) => {
			if (frame === page.mainFrame()) visits.push(new URL(frame.url()).pathname);
		});
		page.on("request", (request) => requests.push(request.url()));
		await page.goto("/download?next=https://example.invalid");
		await expect(getLink(page)).toHaveAttribute("href", login);
		await expect(join(page)).toHaveCount(0);
		expect(await page.content()).not.toContain("8C5Y9KHQ");
		await getLink(page).click();
		await expect(page).toHaveURL(login);
		await expect(page.locator("#sign-in-phone")).toBeVisible();
		expect(requests.some((url) => /8C5Y9KHQ|testflight-invitation/.test(url))).toBe(false);
		await page.screenshot({ path: info.outputPath("login.png") });
		await submitLogin(page);
		await expect(page).toHaveURL(download);
		await expect(join(page)).toHaveAttribute("href", invitation);
		await expect(join(page)).toBeInViewport();
		expect(visits.some((path) => /^\/(ai|messages|setup)(\/|$)/.test(path))).toBe(false);
		expect(requests).not.toContain(invitation);
		await page.screenshot({ path: info.outputPath("returned.png") });
		await page.reload();
		await expect(join(page)).toHaveAttribute("href", invitation);
	});
}

for (const first of [false, true]) {
	const title = first
		? "ordinary registration opens the Bot welcome once before chat"
		: "returning accounts open chat directly";
	test(title, async ({ page }) => {
		await loginFixture(page, first);
		const visits: string[] = [];
		const writes: string[] = [];
		page.on("framenavigated", (frame) => {
			if (frame === page.mainFrame()) visits.push(new URL(frame.url()).pathname);
		});
		page.on("request", (request) => {
			const path = new URL(request.url()).pathname;
			if (request.method() !== "GET" && /^\/v1\/(bots(?:\/|$)|me\/onboarding\/complete$)/.test(path)) writes.push(path);
		});
		await page.route("**/v1/me/onboarding/complete", (route) =>
			route.fulfill({ json: { conversationId: conversation.id } }),
		);
		await page.goto("/sign-in?next=%2Fai");
		await submitLogin(page);
		if (first) {
			await expect(page).toHaveURL(/\/setup\/bot$/);
			await page.getByRole("button", { name: "开始聊天", exact: true }).click();
		}
		await expect(page.locator(".composer-box")).toBeVisible();
		await expect(page.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", bot.displayName);
		expect(visits.filter((path) => path.startsWith("/setup/"))).toEqual(first ? ["/setup/bot"] : []);
		expect(writes).toEqual(first ? ["/v1/me/onboarding/complete"] : []);
	});
}

test("failed verification does not trust a cached expiry or load the invitation", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("yonder.session-expiry", String(Date.now() + 60000)));
	await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 502, json: {} }));
	const requested = page.waitForResponse("**/v1/auth/refresh");
	const assets: string[] = [];
	page.on("request", (request) => assets.push(request.url()));
	await page.goto(download, { waitUntil: "networkidle" });
	await requested;
	await expect(getLink(page)).toHaveAttribute("href", login);
	expect(await page.content()).not.toContain("8C5Y9KHQ");
	expect(assets.some((url) => /8C5Y9KHQ|testflight-invitation/.test(url))).toBe(false);
});

test.describe("Windows", () => {
	test.use({ userAgent: windows, viewport: { width: 1440, height: 900 } });
	test("choosing iOS and signing in keeps iOS selected and never starts the EXE", async ({ page }) => {
		await loginFixture(page, false);
		const outgoing: string[] = [];
		await page.route(/^https:\/\/(dl\.zethai\.cn|testflight\.apple\.com)\//, (route) => {
			outgoing.push(route.request().url());
			return route.fulfill({ status: 204 });
		});
		await page.goto("/");
		await page.getByRole("button", { name: "下载选项" }).click();
		await page.getByRole("menuitem", { name: "iOS" }).click();
		await getLink(page).click();
		await submitLogin(page);
		await expect(page).toHaveURL(download);
		await expect(join(page)).toHaveAttribute("href", invitation);
		await page.reload();
		await expect(join(page)).toHaveAttribute("href", invitation);
		expect(outgoing).toEqual([]);
	});
	test("a restored session honors the fixed iOS return URL", async ({ page }) => {
		await isolateChat(page);
		await page.goto(login);
		await expect(page).toHaveURL(download);
		await expect(join(page)).toHaveAttribute("href", invitation);
	});
});

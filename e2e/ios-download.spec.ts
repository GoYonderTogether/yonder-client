import { expect, type Page, test } from "@playwright/test";
import { bot, conversation, isolateChat, person } from "./chat-fixture.ts";

const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const download = "/download?platform=ios";
const login = `/sign-in?next=${encodeURIComponent(download)}`;
const invitation = "https://testflight.apple.com/join/8C5Y9KHQ";
const join = (page: Page) => page.getByRole("link", { name: "加入 Yonder 内测" });
const getLink = (page: Page) => page.getByRole("link", { name: "登录后获取内测链接" });

async function loginFixture(page: Page, isNewAccount: boolean, onboardingRequired = false) {
	await isolateChat(page, isNewAccount || onboardingRequired ? { items: [] } : {});
	let signedIn = false;
	await page.route("**/v1/auth/refresh", (route) =>
		signedIn ? route.fallback() : route.fulfill({ status: 401, json: {} }),
	);
	await page.route("**/v1/auth/password", (route) => {
		signedIn = true;
		return route.fulfill({
			json: {
				accessToken: "isolated-download-session",
				expiresIn: 3600,
				isNewAccount,
				...(onboardingRequired ? { me: { onboardingRequired } } : {}),
			},
		});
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

for (const [title, newAccount, invited] of [
	["ordinary registration can skip personal details and use the default assistant", true, false],
	["an invited account still opens setup on its first app sign-in", false, true],
	["returning accounts open chat directly", false, false],
] as const) {
	test(title, async ({ page }) => {
		const first = newAccount || invited;
		await loginFixture(page, newAccount, invited);
		const visits: string[] = [];
		const writes: string[] = [];
		const completions: unknown[] = [];
		// An invited account here also exercises an older server with no birthday field.
		if (newAccount) {
			await page.route("**/v1/me", (route) =>
				route.fulfill({
					json: {
						member: { ...person, displayName: "用户01234" },
						bot,
						settings: { locale: "zh-CN", theme: "light" },
						birthday: null,
					},
				}),
			);
		}
		page.on("framenavigated", (frame) => {
			if (frame === page.mainFrame()) visits.push(new URL(frame.url()).pathname);
		});
		page.on("request", (request) => {
			const path = new URL(request.url()).pathname;
			if (request.method() !== "GET" && /^\/v1\/(bots(?:\/|$)|me(?:\/avatar|\/onboarding\/complete)?$)/.test(path))
				writes.push(path);
			if (path === "/v1/me/onboarding/complete") completions.push(request.postDataJSON());
		});
		await page.route("**/v1/me/onboarding/complete", (route) =>
			route.fulfill({ json: { conversationId: conversation.id } }),
		);
		await page.goto("/sign-in?next=%2Fai");
		await submitLogin(page);
		if (first) {
			await expect(page).toHaveURL(/\/setup\/you$/);
			const skip = page.getByRole("button", { name: "跳过", exact: true });
			const progress = page.getByRole("progressbar", { name: "设置进度" });
			await expect(progress).toHaveAttribute("aria-valuemax", newAccount ? "4" : "3");
			await expect(page.getByRole("heading", { name: "你的昵称是？", exact: true })).toBeVisible();
			const nickname = page.getByRole("textbox", { name: "昵称", exact: true });
			await expect(nickname).toHaveValue(newAccount ? "" : person.displayName);
			await nickname.fill("未保存的昵称");
			await skip.click();
			if (newAccount) {
				await expect(page.getByRole("heading", { name: "你的生日是？", exact: true })).toBeVisible();
				await skip.click();
			}
			await expect(page.getByRole("heading", { name: "给自己设置个头像吧！", exact: true })).toBeVisible();
			await expect(progress).toHaveAttribute("aria-valuenow", newAccount ? "3" : "2");
			await skip.click();
			await expect(page).toHaveURL(/\/setup\/bot$/);
			await expect(page.getByRole("button", { name: "更换头像" })).toBeVisible();
			await expect(page.getByLabel("助理名字")).toHaveValue(bot.displayName);
			await page.getByRole("button", { name: "开始聊天", exact: true }).click();
		}
		await expect(page.locator(".composer-box")).toBeVisible();
		await expect(page.locator("[data-chat-agent-avatar]")).toHaveAttribute("title", bot.displayName);
		expect(visits.filter((path) => path.startsWith("/setup/"))).toEqual(first ? ["/setup/you", "/setup/bot"] : []);
		expect(writes).toEqual(first ? ["/v1/me/onboarding/complete"] : []);
		expect(completions).toEqual(first ? [{ skippedSteps: ["you"] }] : []);
	});
}

test("returning to saved personal details preserves a separate assistant draft", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await loginFixture(page, true);
	const account = {
		member: { ...person, displayName: "用户01234" },
		bot,
		settings: { locale: "zh-CN", theme: "light" },
		birthday: null as string | null,
		hasPassword: true,
		signInMethods: [],
	};
	const patches: unknown[] = [];
	await page.route("**/v1/me", (route) => {
		if (route.request().method() === "PATCH") {
			const change = route.request().postDataJSON();
			patches.push(change);
			if ("birthday" in change) account.birthday = change.birthday;
			if ("displayName" in change) account.member.displayName = change.displayName;
		}
		return route.fulfill({ json: account });
	});
	const photo = "/files/avatars/chat-person/avatar.png";
	let uploads = 0;
	await page.route("**/v1/me/avatar", async (route) => {
		expect(route.request().method()).toBe("POST");
		expect(route.request().headers()["content-type"]).toBe("image/png");
		const body = route.request().postDataBuffer();
		if (!body?.length) throw new Error("Missing avatar bytes");
		uploads++;
		await page.route(`**${photo}`, (file) => file.fulfill({ body, contentType: "image/png" }));
		account.member.avatarUrl = photo;
		return route.fulfill({ json: account });
	});
	const assistantWrites: unknown[] = [];
	await page.route(`**/v1/bots/${bot.id}`, (route) => {
		if (route.request().method() !== "PATCH") return route.fallback();
		const patch = route.request().postDataJSON();
		assistantWrites.push(patch);
		return route.fulfill({ json: { ...bot, ...patch, version: 2 } });
	});
	const completions: unknown[] = [];
	await page.route("**/v1/me/onboarding/complete", (route) => {
		completions.push(route.request().postDataJSON());
		return route.fulfill({ json: { conversationId: conversation.id } });
	});
	await page.goto("/sign-in");
	await submitLogin(page);
	const button = (name: string) => page.getByRole("button", { name, exact: true });
	const next = button("继续");
	const back = button("返回");
	const progress = page.getByRole("progressbar", { name: "设置进度" });
	const nickname = page.getByRole("textbox", { name: "昵称", exact: true });
	const birthday = page.getByRole("textbox", { name: "生日", exact: true });
	await expect(progress).toHaveAttribute("aria-valuemax", "4");
	await expect(progress).toHaveAttribute("aria-valuenow", "1");
	await expect(nickname).toBeFocused();
	await expect(birthday).toHaveCount(0);
	await expect(button("设置头像")).toHaveCount(0);
	await expect(next).toBeDisabled();
	await nickname.fill("小夏");
	await expect(next).toBeInViewport({ ratio: 1 });
	await nickname.press("Enter");
	await expect(progress).toHaveAttribute("aria-valuenow", "2");
	await expect(nickname).toHaveCount(0);
	await expect(birthday).toBeFocused();
	await expect(birthday).toHaveAttribute("inputmode", "numeric");
	await birthday.fill("0229");
	await expect(next).toBeInViewport({ ratio: 1 });
	await next.click();
	await expect(progress).toHaveAttribute("aria-valuenow", "3");
	await expect(birthday).toHaveCount(0);
	const choose = page.waitForEvent("filechooser");
	await button("设置头像").click();
	await (await choose).setFiles("brand/assets/png/yonder-tile-ink-1024.png");
	const change = button("更换头像");
	await expect(change.locator("img")).toHaveAttribute("src", /^blob:/);
	expect(uploads).toBe(0);
	await next.click();
	await expect(page).toHaveURL(/\/setup\/bot$/);
	await expect(progress).toHaveAttribute("aria-valuenow", "4");
	await expect(button("开始聊天")).toBeInViewport({ ratio: 1 });
	const assistant = page.getByLabel("助理名字");
	await assistant.fill("小北");
	await change.click();
	await button("蓝色").click();
	await button("完成").click();
	await expect(page).toHaveURL(/\/setup\/bot$/);
	expect(assistantWrites).toEqual([]);
	await back.click();
	await expect(progress).toHaveAttribute("aria-valuenow", "3");
	await expect(change.locator("img")).toHaveAttribute("src", photo);
	await back.click();
	await expect(birthday).toHaveValue("02 29");
	await back.click();
	await expect(nickname).toHaveValue("小夏");
	await next.click();
	await expect(birthday).toHaveValue("02 29");
	await next.click();
	await expect(progress).toHaveAttribute("aria-valuenow", "3");
	await next.click();
	await expect(assistant).toHaveValue("小北");
	await change.click();
	await expect(button("蓝色")).toHaveAttribute("aria-pressed", "true");
	await button("完成").click();
	await button("开始聊天").click();
	await expect(page.locator(".composer-box")).toBeVisible();
	expect(patches).toEqual([{ displayName: "小夏" }, { birthday: "02-29" }]);
	expect(uploads).toBe(1);
	expect(assistantWrites).toEqual([{ displayName: "小北", avatarColor: "1" }]);
	expect(completions).toEqual([{ skippedSteps: [] }]);
});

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

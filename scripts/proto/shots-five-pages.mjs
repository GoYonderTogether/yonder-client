/**
 * The five-pages screenshots, taken against the running prototype (web on 4191, API on 8191).
 * Desktop is 1440x900; the phone is 390x844 with mobile device emulation so the phone shell renders.
 *
 *   node scripts/proto/shots-five-pages.mjs [outputDir]
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, devices } from "@playwright/test";

const BASE = process.env.SHOTS_BASE ?? "http://127.0.0.1:4191";
const OUT = resolve(process.argv[2] ?? ".e2e/shots");
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chromium" });
const settle = (page, ms = 1800) => page.waitForTimeout(ms);

async function context(kind) {
	const options =
		kind === "phone"
			? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, locale: "zh-CN" }
			: { viewport: { width: 1440, height: 900 }, locale: "zh-CN", deviceScaleFactor: 1 };
	const ctx = await browser.newContext(options);
	const page = await ctx.newPage();
	page.on("pageerror", (error) => console.log(`[${kind}] pageerror`, error.message));
	return { ctx, page };
}

const shot = async (page, name) => {
	await settle(page);
	await page.screenshot({ path: `${OUT}/${name}.png` });
	console.log("shot", name, page.url());
};

// ---- desktop
{
	const { ctx, page } = await context("desktop");
	await page.goto(`${BASE}/ai`);
	await settle(page, 3500);
	await shot(page, "01-桌面-AI页");
	await page
		.getByRole("button", { name: /Yonder/ })
		.first()
		.click();
	await shot(page, "02-桌面-AI页-Bot切换");
	await page.keyboard.press("Escape");
	await page.goto(`${BASE}/memory`);
	await shot(page, "03-桌面-记忆");
	await page.goto(`${BASE}/ideas`);
	await shot(page, "04-桌面-灵感");
	await page.goto(`${BASE}/tasks`);
	await shot(page, "05-桌面-任务");
	await page.goto(`${BASE}/people`);
	await shot(page, "06-桌面-人列表");
	await page.getByText("陈墨", { exact: true }).first().click();
	await shot(page, "07-桌面-人的对话-TA");
	await page.getByRole("radio", { name: /AI/ }).first().click({ force: true });
	await shot(page, "08-桌面-人的对话-TA的AI");
	await page.goto(`${BASE}/people`);
	await page.getByRole("radio", { name: "联系人" }).click({ force: true });
	await shot(page, "09-桌面-联系人分段");
	await page.goto(`${BASE}/memory`);
	await settle(page);
	await page.getByPlaceholder(/说/).first().fill("帮我把这周的记忆整理一下");
	await page.keyboard.press("Enter");
	await shot(page, "10-桌面-记忆页发送后的AI面板");
	await ctx.close();
}

// ---- phone
{
	const { ctx, page } = await context("phone");
	await page.goto(`${BASE}/ai`);
	await settle(page, 3500);
	await shot(page, "20-手机-AI页");
	await page
		.getByRole("button", { name: /侧栏|菜单|sidebar/i })
		.first()
		.click();
	await shot(page, "21-手机-侧栏展开");
	await page.getByText("全部任务").first().click();
	await shot(page, "26-手机-从侧栏进入任务");
	await page.goto(`${BASE}/memory`);
	await shot(page, "22-手机-记忆");
	await page.goto(`${BASE}/ideas`);
	await shot(page, "23-手机-灵感");
	await page.goto(`${BASE}/people`);
	await shot(page, "24-手机-人列表");
	await page.getByText("陈墨", { exact: true }).first().click();
	await shot(page, "25-手机-人的对话");
	await ctx.close();
}

await browser.close();

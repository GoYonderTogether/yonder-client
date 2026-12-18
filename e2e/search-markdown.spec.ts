import { devices, expect, test } from "@playwright/test";
import { isolateChat, message } from "./chat-fixture.ts";

const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
const long = [
	"## 发布前核对",
	"",
	"今天只确认三件事：",
	"",
	"- 桌面和手机使用同一份清单",
	"- 搜索结果保留段落和列表",
	"- 样式确认后再同步",
	"",
	"**验收**从第一条开始。",
	"先记录问题，再回到原消息。",
	"",
	"详细步骤见[验收说明](https://example.invalid/hidden-target)。",
	"",
	"```js",
	`const receipt = '验收：${"abcdef".repeat(40)}';`,
	"```",
	"",
	"这是最后一行。",
].join("\n");
const items = [
	message("note-01", "验收完成后再发布。"),
	message("note-02", long),
	message("note-03", "**本轮验收**\n\n- 检查手机换行\n- 保留原始记录"),
];
for (const [width, dark] of [
	[1180, false],
	[600, true],
	[390, false],
] as const) {
	test.describe(`markdown search ${width}`, () => {
		test.use({
			...(width === 390 ? phone : {}),
			viewport: { width, height: 760 },
			deviceScaleFactor: 1,
			reducedMotion: "reduce",
		});
		test("open conversation search, expand and return", async ({ page }, info) => {
			await isolateChat(page, { items, dark });
			await page.goto("/ai");
			await page.getByRole("button", { name: "查找聊天记录", exact: true }).click();
			const d = page.getByRole("dialog", { name: "查找聊天记录" }),
				q = d.getByRole("searchbox");
			await q.fill("验收");
			await expect(d.getByRole("status")).toContainText("3");
			const shot = async (name: string) => {
				await page.screenshot({ path: info.outputPath(`${width}-${name}.png`), animations: "disabled" });
			};
			if (process.env.FIG14_BEFORE) {
				await shot("before");
				return;
			}
			const expand = d.getByRole("button", { name: "展开", exact: true });
			await expect(expand).toHaveCount(1);
			await expect(d.locator("strong").first()).toContainText("验收");
			await expect(d.locator("li").first()).toBeAttached();
			await expect(d.locator("mark").first()).toHaveText("验收");
			await shot("after");
			await expand.click();
			await expect(d.getByRole("button", { name: "收起", exact: true })).toHaveAttribute("aria-expanded", "true");
			await shot("expanded");
			await expect(d.locator("pre code")).toContainText("receipt");
			expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
			await d.getByRole("button", { name: "收起", exact: true }).click();
			await q.fill("**");
			await expect(d.getByRole("status")).toContainText("0");
			await q.fill("验收");
			await d.getByRole("button", { name: /验收完成后再发布/ }).click();
			await expect(d).toBeHidden();
		});
	});
}

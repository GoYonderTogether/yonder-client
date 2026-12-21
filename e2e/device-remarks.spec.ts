import { expect, test } from "@playwright/test";
import type { DeviceSummary, UpdateDeviceRemarkRequest } from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const mac: DeviceSummary = {
	id: "dev_mac",
	name: "MacBook Pro",
	platform: "macos",
	current: true,
	status: "online",
	lastSeenAt: "2026-11-19T00:00:00Z",
	favorite: false,
	appVersion: "0.3.0",
};
const iphone: DeviceSummary = {
	...mac,
	id: "dev_iphone",
	name: "iPhone 17",
	platform: "ios",
	current: false,
	status: "offline",
};
const browser: DeviceSummary = { ...iphone, id: "dev_web", name: "Chrome", platform: "web" };

test("device cards keep web separate and sign-out requires confirmation for remote and current devices", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1280, height: 844 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await isolateChat(page);
	let items = [browser, mac, iphone];
	const requests: string[] = [];
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items } }));
	await page.route(/\/v1\/devices\/dev_(mac|iphone)$/, async (route) => {
		expect(route.request().method()).toBe("DELETE");
		const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
		requests.push(id);
		if (requests.length === 1) {
			await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Unavailable" } } });
			return;
		}
		items = items.filter((device) => device.id !== id);
		await route.fulfill({ json: { ok: true, signedOutCurrent: id === mac.id } });
	});
	await page.goto("/me/devices");
	const detail = page.locator('[data-settings-detail="devices"]');
	await expect(detail.getByRole("heading", { level: 2 })).toHaveText(["当前客户端", "其他客户端"]);
	const webToggle = page.getByRole("button", { name: /其他网页登录/ });
	await expect(webToggle).toHaveAttribute("aria-expanded", "false");
	await expect(page.getByText(browser.name, { exact: true })).toHaveCount(0);
	await webToggle.click();
	await expect(page.getByText(browser.name, { exact: true })).toBeVisible();
	await page.screenshot({ path: info.outputPath("device-groups.png"), animations: "disabled" });
	const menu = (name: string) => page.getByRole("button", { name: `管理 ${name}`, exact: true });
	async function signOut(name: string) {
		await menu(name).click();
		await page.getByRole("menuitem", { name: "退出登录", exact: true }).click();
	}
	const confirmation = (name: string) => page.getByRole("dialog", { name: `退出「${name}」的登录？`, exact: true });
	const dialog = confirmation(iphone.name);
	const confirm = dialog.getByRole("button", { name: "退出登录", exact: true });
	await signOut(iphone.name);
	await expect(dialog.getByText(`“${iphone.name}”上的所有登录会话都会退出，再次使用时需要重新登录。`)).toBeVisible();
	await page.screenshot({ path: info.outputPath("device-sign-out-confirm.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "取消", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	expect(requests).toEqual([]);
	await signOut(iphone.name);
	await confirm.click();
	await expect(dialog.getByRole("alert")).toHaveText("退出登录失败，请重试。");
	await confirm.click();
	await expect(dialog).toHaveCount(0);
	await expect(menu(iphone.name)).toHaveCount(0);
	await expect(menu(browser.name)).toBeVisible();
	await expect(page).toHaveURL(/\/me\/devices$/);
	await signOut(mac.name);
	const currentDialog = confirmation(mac.name);
	await expect(currentDialog.getByText(`“${mac.name}”上的所有登录会话都会退出，你将返回登录页。`)).toBeVisible();
	await currentDialog.getByRole("button", { name: "退出登录", exact: true }).click();
	await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
	expect(requests).toEqual([iphone.id, iphone.id, mac.id]);
});

for (const width of [1280, 390]) {
	test(`device remarks can be saved, reloaded and cleared at ${width}px`, async ({ page }, info) => {
		await page.setViewportSize({ width, height: 844 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await isolateChat(page);
		let remark: string | null = null;
		const submitted: UpdateDeviceRemarkRequest[] = [];
		await page.route("**/v1/devices", (route) =>
			route.fulfill({ json: { items: [mac, { ...iphone, remark }, browser] } }),
		);
		await page.route("**/v1/devices/dev_iphone", async (route) => {
			expect(route.request().method()).toBe("PATCH");
			const body: UpdateDeviceRemarkRequest = route.request().postDataJSON();
			submitted.push(body);
			if (submitted.length === 1) {
				await route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Unavailable" } } });
				return;
			}
			remark = body.remark;
			await route.fulfill({ json: { ok: true } });
		});

		await page.goto("/me/devices");
		const edit = (name: string) => page.getByRole("button", { name: `管理 ${name}`, exact: true });
		const editor = page.getByRole("dialog", { name: "编辑备注", exact: true });
		const input = editor.getByRole("textbox", { name: "设备备注" });
		const save = editor.getByRole("button", { name: "保存", exact: true });
		await expect(page.getByText(mac.name, { exact: true })).toBeVisible();
		await edit(iphone.name).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "改名", exact: true }).click();
		await expect(input).toHaveValue("");
		await expect(input).toHaveAttribute("placeholder", iphone.name);
		await input.fill("🙂".repeat(81));
		await expect(save).toBeDisabled();
		await expect(editor.getByRole("alert")).toHaveText("备注最多 80 个字。");
		await input.fill("  随身手机  ");
		await input.press("Enter");
		await expect(editor.getByRole("alert")).toHaveText("备注保存失败，请重试。");
		await expect(input).toHaveValue("  随身手机  ");
		await save.click();
		await expect(editor).toHaveCount(0);
		const renamed = page.getByRole("listitem").filter({ has: edit("随身手机") });
		await expect(renamed.getByText("随身手机", { exact: true })).toBeVisible();
		await expect(renamed.getByText("iOS App · iPhone 17 · 离线 · 暂无在线记录", { exact: true })).toBeVisible();
		await page.screenshot({ path: info.outputPath("device-remark-saved.png"), animations: "disabled" });

		await page.reload();
		await edit("随身手机").click();
		await page.getByRole("menuitem", { name: "改名", exact: true }).click();
		await expect(input).toHaveValue("随身手机");
		await expect(input).toBeInViewport();
		await page.screenshot({ path: info.outputPath("device-remark-editor.png"), animations: "disabled" });
		await input.fill(" ");
		await save.click();
		await expect(editor).toHaveCount(0);
		await expect(edit(iphone.name)).toBeVisible();
		expect(submitted).toEqual([{ remark: "随身手机" }, { remark: "随身手机" }, { remark: null }]);
	});
}

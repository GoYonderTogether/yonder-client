import { expect, test } from "@playwright/test";
import { isolateChat } from "./chat-fixture.ts";

test.use({
	viewport: { width: 390, height: 844 },
	userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/132.0 Mobile Safari/537.36",
});

for (const linking of [false, true]) {
	test(`native WeChat ${linking ? "binding" : "sign-in"} requires a matching app and returns the one-use code`, async ({
		page,
	}, info) => {
		await isolateChat(page, { items: [] });
		const appId = "fixture-mobile";
		if (linking)
			await page.addInitScript(() => localStorage.setItem("dev.yonder.desktop.refresh-token", "fixture-local"));
		await page.addInitScript((appId) => {
			Object.assign(window, {
				__TAURI_INTERNALS__: {
					metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
					transformCallback: () => 1,
					invoke: async (command: string, args: Record<string, string>) => {
						if (command === "plugin:yonder-wechat|auth_app_id") return appId;
						if (command === "plugin:yonder-wechat|authorize" && args.state === "a".repeat(64)) {
							if (sessionStorage.getItem("cancel")) throw new Error("Cancelled");
							return "authorized";
						}
						return null;
					},
				},
			});
		}, appId);
		if (!linking) await page.route("**/v1/auth/refresh", (route) => route.fulfill({ status: 401, json: {} }));
		const mobile = "**/v1/auth/wechat/mobile/";
		let linked = false;
		let matching = true;
		let attempts = 0;
		let completions = 0;
		await page.route(mobile + "config", (route) =>
			route.fulfill({ json: { appId: matching ? appId : "other", linked } }),
		);
		const attempt = { state: "a".repeat(64), ticket: "t".repeat(43), expiresIn: 300 };
		await page.route(mobile + (linking ? "link/start" : "start"), (route) => {
			attempts++;
			return route.fulfill({ json: attempt });
		});
		await page.route(mobile + "finish", (route) => {
			completions++;
			expect(route.request().postDataJSON()).toMatchObject({
				state: attempt.state,
				ticket: attempt.ticket,
				code: "authorized",
			});
			linked = linking;
			return route.fulfill({ json: { status: linking ? "linked" : "unlinked" } });
		});
		await page.goto(linking ? "/me/account" : "/sign-in");
		const button = page.getByRole("button", { name: linking ? "绑定微信" : "微信登录" });
		await expect(button).toBeVisible();
		await page.screenshot({ path: info.outputPath("screen.png"), animations: "disabled" });
		await button.click({ timeout: 5000 });
		await expect(page.getByRole("dialog").getByText(linking ? "微信已绑定。" : /手机号/)).toBeVisible({
			timeout: 4000,
		});
		expect(completions).toBe(1);
		if (linking) {
			await page.reload();
			await expect(page.getByText("已绑定", { exact: true })).toBeVisible();
			await expect(button).toHaveCount(0);
		} else {
			await page.evaluate(() => sessionStorage.setItem("cancel", "1"));
			await page.reload();
			await button.click();
			await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
			expect(attempts).toBe(2);
			expect(completions).toBe(1);
		}
		matching = false;
		const config = page.waitForResponse((r) => r.url().endsWith("/v1/auth/wechat/mobile/config"));
		await page.reload();
		await config;
		await expect(button).toHaveCount(0);
	});
}

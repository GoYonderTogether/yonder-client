import { expect, test } from "@playwright/test";
import { MODEL_SCENES } from "@yonder/protocol";

// Isolated response fixtures exercise the shipped client without upstream calls or real accounts.
for (const locale of ["zh-CN", "en"] as const) {
	test(`platform catalog stays separate from provider search in ${locale}`, async ({ page }, testInfo) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.setViewportSize(locale === "zh-CN" ? { width: 1280, height: 900 } : { width: 390, height: 844 });
		await page.addInitScript((language) => localStorage.setItem("yonder.locale", language), locale);
		const member = {
			id: "catalog-person",
			kind: "person",
			handle: "catalogtest",
			displayName: "Catalog test",
			avatarUrl: null,
			bio: null,
			createdAt: "2026-11-15T00:00:00Z",
			version: 1,
		};
		const bot = { ...member, id: "catalog-bot", kind: "bot", handle: "catalogbot", displayName: "Bot" };
		const userProviders = [
			{ id: "fixture-matched", name: "Searchable provider", models: ["fixture-FLASH-1017"] },
			{ id: "fixture-other", name: "Unmatched provider", models: ["fixture-other"] },
		].map((provider) => ({
			...provider,
			scope: "user",
			origin: "cloud",
			baseUrl: "https://fixture-provider.example",
			protocol: "openai",
			enabled: true,
			keyConfigured: true,
			isDefault: false,
		}));
		await page.route("**/v1/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			const json =
				path === "/v1/auth/refresh"
					? { accessToken: "isolated-catalog-test" }
					: path === "/v1/me"
						? { member, bot, hasPassword: true, signInMethods: [], settings: { locale, theme: "light" } }
						: path === "/v1/providers"
							? {
									items: [
										{
											id: "legacy-platform",
											origin: "cloud",
											scope: "platform",
											name: "RightCode",
											baseUrl: "https://private-upstream.example",
											protocol: "openai",
											models: ["glm-5.3-flash"],
											enabled: true,
											keyConfigured: true,
											isDefault: true,
										},
										...userProviders,
									],
									platformModels: [
										{ id: "mdl-glm", name: "glm-5.3-flash", enabled: true, isDefault: true, multiplier: 1 },
										{
											id: "mdl-deepseek",
											name: "DeepSeek-V4.1-Flash-1017",
											enabled: true,
											isDefault: false,
											multiplier: 1,
										},
									],
								}
							: path === "/v1/models/scenes"
								? {
										scenes: MODEL_SCENES.map((scene) => ({
											scene,
											choice: null,
											payer: "platform",
											effective: { providerId: "prv_platform", model: "m", payer: "platform" },
										})),
									}
								: path === "/v1/health"
									? { ok: true, version: "isolated-catalog-test" }
									: { items: [] };
			await route.fulfill({ json });
		});
		await page.routeWebSocket("**/v1/realtime*", (socket) => socket.onMessage(() => undefined));
		await page.goto("/me/models");
		const labels =
			locale === "zh-CN"
				? { default: "全局默认模型", platformQuota: "平台额度", suppliers: "我的供应商与设备" }
				: { default: "Global default model", platformQuota: "Platform quota", suppliers: "My providers and devices" };
		const global = page.getByRole("button", { name: new RegExp(labels.default) });
		await expect(global).toBeVisible();
		await expect(page.getByRole("radio")).toHaveCount(0);
		await expect(page.getByRole("searchbox")).toHaveCount(0);
		await page.screenshot({ path: testInfo.outputPath(`model-home-${locale}.png`), fullPage: true });
		await global.click();
		await expect(page).toHaveURL(/\/me\/models\/default$/);
		const automatic = locale === "zh-CN" ? "Yonder 智能调度" : "Yonder Auto";
		await expect(page.getByRole("radio", { name: automatic, exact: true })).toBeChecked();
		await expect(page.getByRole("radio")).toHaveCount(3);
		for (const { name } of userProviders) await expect(page.getByRole("radio", { name, exact: true })).toBeEnabled();
		await expect(page.getByText(labels.platformQuota, { exact: true })).toHaveCount(1);
		await expect(page.getByRole("dialog")).not.toContainText(
			/glm-5\.3-flash|DeepSeek|RightCode|private-upstream|1×|平台供应商|Platform provider/,
		);
		await page.screenshot({ path: testInfo.outputPath(`model-picker-${locale}.png`), fullPage: true });
		await page.getByRole("button", { name: locale === "zh-CN" ? "返回" : "Back", exact: true }).click();
		await page.getByRole("button", { name: labels.suppliers, exact: true }).click();
		await expect(page).toHaveURL(/\/me\/models\/suppliers$/);
		const searchLabel = locale === "zh-CN" ? "搜索模型或供应商" : "Search models or providers";
		const search = page.getByRole("searchbox", { name: searchLabel });
		const matching = page.getByText("Searchable provider", { exact: true });
		const unmatched = page.getByText("Unmatched provider", { exact: true });
		await expect(search).toHaveAttribute("placeholder", searchLabel);
		await expect(search.locator("..").locator("svg.lucide-search")).toHaveAttribute("aria-hidden", "true");
		await expect(matching).toBeVisible();
		await expect(unmatched).toBeVisible();
		await expect(page.getByRole("radio")).toHaveCount(0);
		await page.screenshot({ path: testInfo.outputPath(`model-suppliers-${locale}.png`), fullPage: true });
		await search.fill("FLASH-1017");
		await expect(matching).toBeVisible();
		await expect(unmatched).toHaveCount(0);
		await search.fill("RightCode");
		await expect(
			page.getByText(locale === "zh-CN" ? "没有匹配的模型或自定义供应商" : "No matching models or custom providers"),
		).toBeVisible();
	});
}

import { expect, type Page, test } from "@playwright/test";
import type { Message, SettingId } from "@yonder/protocol";
import { conversation, isolateChat, message } from "./chat-fixture.ts";
import { skipDeviceWelcome } from "./fixtures/device-welcome.ts";

const fixtureCard = (setting: SettingId) =>
	({
		...message("setting-card-07", "设置读回验收"),
		questionCard: {
			setting,
			state: "open",
			version: 1,
			questions: [
				{ id: "setting", question: "设置读回验收", kind: "single", options: [{ id: "confirm", label: "确认" }] },
			],
		},
	}) satisfies Message;

async function setup(page: Page, setting: SettingId, dropReceipt = false, ignoreCloseWrite = false) {
	const request = fixtureCard(setting);
	const items: Message[] = [request];
	let writes = 0;
	let acknowledgments = 0;
	let receiptReads = 0;
	let previewReads = 0;
	let muted = false;
	let preview = { content: "full", version: 1 };
	await isolateChat(page, { items });
	await page.addInitScript((ignoreCloseWrite) => {
		const seeded = sessionStorage.getItem("test-settings-seeded");
		if (seeded) {
			localStorage.setItem("yonder.theme", sessionStorage.getItem("test-theme") ?? "light");
			localStorage.setItem("yonder.locale", sessionStorage.getItem("test-locale") ?? "zh-CN");
		}
		Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)" });
		let id = 0;
		Object.assign(window, {
			__TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
			__TAURI_INTERNALS__: {
				metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
				transformCallback: () => ++id,
				unregisterCallback() {},
				invoke: async (command: string, args?: Record<string, unknown>) => {
					if (command === "get_desktop_refresh_token") return "test-only";
					if (command === "plugin:yonder-notifications|permission_status") return "granted";
					if (command === "get_desktop_close_behavior") return sessionStorage.getItem("test-close") ?? "tray";
					if (command === "set_desktop_close_behavior") {
						if (!ignoreCloseWrite) sessionStorage.setItem("test-close", String(args?.behavior));
						return;
					}
					if (command === "plugin:event|listen") return ++id;
					return null;
				},
			},
		});
	}, ignoreCloseWrite);
	await page.route("**/v1/conversations", (r) => r.fulfill({ json: { items: [{ ...conversation, muted }] } }));
	await page.route(`**/v1/conversations/${conversation.id}/preferences`, (r) => {
		muted = r.request().postDataJSON().muted;
		writes++;
		return r.fulfill({ json: { ok: true } });
	});
	await page.route("**/v1/me/notifications", (r) => {
		if (r.request().method() === "PATCH") {
			const body = r.request().postDataJSON();
			expect(body.version).toBe(preview.version);
			preview = { content: body.content, version: preview.version + 1 };
			writes++;
		}
		if (r.request().method() === "GET") previewReads++;
		return r.fulfill({ json: preview });
	});
	await page.route(`**/v1/messages/${request.id}/question`, async (r) => {
		if (r.request().method() === "GET") {
			receiptReads++;
			return r.fulfill({ json: items[0] });
		}
		acknowledgments++;
		expect(r.request().postDataJSON().answers).toEqual([{ questionId: "setting", optionIds: ["confirm"] }]);
		items[0] = {
			...request,
			version: 2,
			questionCard: {
				...request.questionCard,
				state: "answered",
				version: 2,
				answers: [{ questionId: "setting", optionIds: ["confirm"] }],
			},
		};
		if (dropReceipt && acknowledgments === 1) return r.abort("connectionreset");
		return r.fulfill({ json: { card: items[0] } });
	});
	return {
		open: async () => {
			await page.goto("/ai");
			await skipDeviceWelcome(page);
		},
		reloadWithNewCard: async () => {
			await page.evaluate(() => {
				sessionStorage.setItem("test-settings-seeded", "1");
				sessionStorage.setItem("test-theme", localStorage.getItem("yonder.theme") ?? "light");
				sessionStorage.setItem("test-locale", localStorage.getItem("yonder.locale") ?? "zh-CN");
			});
			items[0] = { ...request, id: "setting-card-08", version: 3 };
			const readsBefore = previewReads;
			await page.reload();
			if (setting === "notification-preview") await expect.poll(() => previewReads).toBeGreaterThan(readsBefore);
		},
		counts: () => ({ writes, acknowledgments, receiptReads }),
	};
}
for (const setting of ["style", "notification-mute"] as const) {
	test(`retired ${setting} remains readable without changing preferences`, async ({ page }) => {
		const run = await setup(page, setting);
		await run.open();
		const card = page.locator(".interaction-card").filter({ hasText: "设置读回验收" });
		await expect(card).toBeVisible();
		await expect(card.getByRole("switch")).toHaveCount(0);
		await expect(card.getByRole("radio")).toHaveCount(0);
		expect(run.counts().writes).toBe(0);
	});
}
for (const [setting, label] of [
	["theme", "深色"],
	["language", "English"],
	["notification-preview", "隐藏消息内容（仍显示发送者头像和名称）"],
	["notification-sound", ""],
	["desktop-close", ""],
] as const)
	test(`${setting} writes then reads back into a new card`, async ({ page }, info) => {
		const run = await setup(page, setting, setting === "notification-preview");
		await run.open();
		const card = page.locator(".interaction-card").filter({ hasText: "设置读回验收" });
		if (label) {
			await card.getByText(label, { exact: true }).click();
			await card.getByRole("button", { name: "应用", exact: true }).click();
		} else {
			const control = card.getByRole("switch");
			await expect(control).toBeEnabled();
			const before = await control.getAttribute("aria-checked");
			await control.click();
			await expect(card.getByText("已更新设置")).toBeVisible();
			await run.reloadWithNewCard();
			await expect(control).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
			await page.goto(setting === "desktop-close" ? "/me/general" : "/me/notifications");
			if (setting === "notification-sound" && process.env.BASELINE_CAPTURE) {
				await expect(page.getByRole("switch", { name: "消息免打扰" })).toBeVisible();
				await expect(page.getByRole("switch", { name: /提示音/ })).toHaveCount(0);
				await page.screenshot({ path: info.outputPath("sound-before.png"), animations: "disabled" });
				return;
			}
			await expect(
				page.getByRole("switch", {
					name: setting === "desktop-close" ? "允许后台运行" : /提示音/,
				}),
			).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
			if (setting === "notification-sound")
				await page.screenshot({ path: info.outputPath("sound-after.png"), animations: "disabled" });
			return;
		}
		await expect(card.getByText(/已更新设置|Updated settings/)).toBeVisible();
		await run.reloadWithNewCard();
		await expect(
			card.getByRole("radio", { name: setting === "language" ? "English" : label, exact: true }),
		).toBeChecked();
		if (setting === "notification-preview")
			expect(run.counts()).toEqual({ writes: 1, acknowledgments: 1, receiptReads: 1 });
		await page.goto(setting === "notification-preview" ? "/me/notifications" : "/me/general");
		if (setting === "language")
			await expect(page.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("en");
		else await expect(page.getByRole("radio", { name: label, exact: true })).toBeChecked();
	});
test("choosing today's theme doesn't warrant a save", async ({ page }, info) => {
	const run = await setup(page, "theme");
	await run.open();
	const card = page.locator(".interaction-card").filter({ hasText: "设置读回验收" });
	await card.getByText("深色", { exact: true }).click();
	await card.getByText("浅色", { exact: true }).click();
	await card.screenshot({
		path: info.outputPath(process.env.BASELINE_CAPTURE ? "before.png" : "after.png"),
		animations: "disabled",
	});
	if (!process.env.BASELINE_CAPTURE)
		await expect(card.getByRole("button", { name: "应用", exact: true })).toBeDisabled();
});

test("a desktop write that does not persist cannot acknowledge the card", async ({ page }) => {
	const run = await setup(page, "desktop-close", false, true);
	await run.open();
	const card = page.locator(".interaction-card").filter({ hasText: "设置读回验收" });
	const toggle = card.getByRole("switch");
	await expect(toggle).toBeChecked();
	await toggle.click();
	await expect(card.getByRole("alert")).toBeVisible();
	await expect(toggle).toBeChecked();
	expect(run.counts().acknowledgments).toBe(0);
});

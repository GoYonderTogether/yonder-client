import { expect, type Page, test } from "@playwright/test";
import type {
	ConnectorDefinition,
	DeviceSummary,
	MailAccountView,
	MailAuthAttemptView,
	MailProviderCatalogItem,
} from "@yonder/protocol";
import { isolateChat } from "./chat-fixture.ts";

const defaultCaps = {
	list: true,
	search: true,
	read: true,
	attachments: true,
	updateFlags: ["read", "flagged"] as ("read" | "flagged")[],
	foldersOrLabels: "folders" as const,
	moveOrLabel: true,
	draft: true,
	send: true,
	sendReceiptGuaranteed: false,
};

const mailProviders: MailProviderCatalogItem[] = [
	{
		id: "qq-mail",
		authKind: "imap_auth_code",
		defaultExecutionLocation: "cloud",
		available: true,
		capabilities: defaultCaps,
		helpUrl: "https://help.mail.qq.com/detail/106/985",
	},
	{
		id: "gmail",
		authKind: "oauth2",
		defaultExecutionLocation: "cloud",
		available: true,
		capabilities: { ...defaultCaps, foldersOrLabels: "labels", sendReceiptGuaranteed: true },
	},
	{
		id: "imap",
		authKind: "imap_auth_code",
		defaultExecutionLocation: "cloud",
		available: true,
		capabilities: defaultCaps,
	},
];

const deviceCatalog: ConnectorDefinition[] = (["local-files", "computer-control"] as const).map((id) => ({
	id,
	name: id,
	description: id,
	kind: "device",
	platforms: ["macos", "windows", "linux"],
}));

const macDevice: DeviceSummary = {
	id: "mac",
	name: "MacBook Pro",
	platform: "macos",
	current: false,
	status: "online",
	lastSeenAt: "2026-12-18T00:00:00Z",
	appVersion: "0.3.0",
};

function makeMailAccount(overrides: Partial<MailAccountView> = {}): MailAccountView {
	return {
		id: "mail_1",
		provider: "qq-mail",
		email: "work@qq.com",
		displayName: "工作邮箱",
		executionLocation: "cloud",
		deviceId: null,
		deviceName: null,
		status: "connected",
		enabled: true,
		permissions: { read: true, organize: true, draft: true, send: false },
		capabilities: defaultCaps,
		revision: 1,
		lastVerifiedAt: "2026-12-18T00:00:00Z",
		lastErrorCode: null,
		createdAt: "2026-12-18T00:00:00Z",
		updatedAt: "2026-12-18T00:00:00Z",
		...overrides,
	};
}

async function setupMailPage(page: Page, initialAccounts: MailAccountView[], devices: DeviceSummary[] = [macDevice]) {
	await isolateChat(page);
	const accounts = [...initialAccounts];
	const connectPayloads: Record<string, unknown>[] = [];
	let oauthPolls = 0;

	await page.route(
		(url) => url.pathname === "/v1/connectors/catalog",
		(route) => route.fulfill({ json: { items: deviceCatalog } }),
	);
	await page.route(
		(url) => url.pathname === "/v1/connectors",
		(route) => route.fulfill({ json: { items: [] } }),
	);
	await page.route("**/v1/devices", (route) => route.fulfill({ json: { items: devices } }));
	await page.route("**/v1/mail/providers", (route) => route.fulfill({ json: { items: mailProviders } }));
	await page.route("**/v1/mail/accounts", async (route) => {
		if (route.request().method() === "POST") {
			const body = route.request().postDataJSON() as Record<string, unknown>;
			connectPayloads.push(body);
			const existingIndex = accounts.findIndex((item) => item.id === body.reconnectAccountId);
			const existing = existingIndex >= 0 ? accounts[existingIndex] : undefined;
			const saved = makeMailAccount({
				id: existing ? existing.id : `mail_${accounts.length + 1}`,
				provider: (body.provider as "qq-mail" | "imap") ?? "qq-mail",
				email: String(body.email),
				displayName: typeof body.displayName === "string" ? body.displayName : String(body.email),
				status: "connected",
				lastErrorCode: null,
			});
			if (existingIndex >= 0) accounts[existingIndex] = saved;
			else accounts.push(saved);
			return route.fulfill({ json: saved });
		}
		return route.fulfill({ json: { items: accounts } });
	});
	await page.route(/\/v1\/mail\/accounts\/[^/]+$/, async (route) => {
		const id = route.request().url().split("/").at(-1) ?? "";
		const index = accounts.findIndex((item) => item.id === id);
		const prev = index >= 0 ? accounts[index] : undefined;
		if (route.request().method() === "PATCH" && prev) {
			const patch = route.request().postDataJSON() as {
				enabled?: boolean;
				permissions?: Partial<MailAccountView["permissions"]>;
			};
			const updated: MailAccountView = {
				...prev,
				enabled: patch.enabled ?? prev.enabled,
				permissions: { ...prev.permissions, ...patch.permissions },
				revision: prev.revision + 1,
			};
			accounts[index] = updated;
			return route.fulfill({ json: updated });
		}
		if (route.request().method() === "DELETE" && index >= 0) {
			accounts.splice(index, 1);
			return route.fulfill({ json: { ok: true } });
		}
		return route.fulfill({ status: 404, json: { error: { code: "not_found", message: "not found" } } });
	});
	await page.route("**/v1/mail/oauth/start", (route) => {
		const attempt: MailAuthAttemptView = {
			id: "att_e2e_gmail",
			provider: "gmail",
			state: "awaiting_consent",
			authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=e2e",
			expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
			mailAccountId: null,
			email: null,
			errorCode: null,
			reconnectAccountId: null,
		};
		return route.fulfill({ json: { attempt } });
	});
	await page.route("**/v1/mail/oauth/attempts/att_e2e_gmail/cancel", (route) =>
		route.fulfill({
			json: {
				attempt: {
					id: "att_e2e_gmail",
					provider: "gmail",
					state: "cancelled",
					authorizeUrl: null,
					expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
					mailAccountId: null,
					email: null,
					errorCode: null,
					reconnectAccountId: null,
				},
			},
		}),
	);
	await page.route("**/v1/mail/oauth/attempts/att_e2e_gmail", (route) => {
		oauthPolls++;
		if (oauthPolls >= 1) {
			if (!accounts.some((item) => item.provider === "gmail")) {
				accounts.push(
					makeMailAccount({
						id: "mail_gmail_1",
						provider: "gmail",
						email: "founder@gmail.com",
						displayName: "Founder Gmail",
					}),
				);
			}
			return route.fulfill({
				json: {
					id: "att_e2e_gmail",
					provider: "gmail",
					state: "completed",
					authorizeUrl: null,
					expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
					mailAccountId: "mail_gmail_1",
					email: "founder@gmail.com",
					errorCode: null,
					reconnectAccountId: null,
				},
			});
		}
		return route.fulfill({
			json: {
				id: "att_e2e_gmail",
				provider: "gmail",
				state: "awaiting_consent",
				authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=e2e",
				expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
				mailAccountId: null,
				email: null,
				errorCode: null,
				reconnectAccountId: null,
			},
		});
	});

	return { accounts, connectPayloads };
}

test("desktop & mobile: mail services above devices, QQ paste with spaces, multi-account management", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	const { connectPayloads } = await setupMailPage(page, [
		makeMailAccount({ id: "mail_a", email: "work@qq.com", displayName: "工作邮箱" }),
		makeMailAccount({
			id: "mail_b",
			email: "personal@qq.com",
			displayName: "个人邮箱",
			status: "needs_reauth",
			lastErrorCode: "needs_reauth",
		}),
	]);

	await page.goto("/me/connectors");
	const mailSection = page.getByRole("region", { name: "通用" });
	await expect(mailSection.getByRole("button", { name: "需重新授权 · QQ 邮箱" })).toBeVisible();
	await expect(mailSection.getByRole("button", { name: "连接 · Gmail" })).toBeVisible();
	await expect(mailSection.getByRole("button", { name: "连接 · 其他 IMAP 邮箱" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("mail-connectors-desktop.png"), animations: "disabled" });

	// Open QQ Mail panel and capture multi-account view.
	await mailSection.getByRole("button", { name: "需重新授权 · QQ 邮箱" }).click();
	const dialog = page.getByRole("dialog", { name: "QQ 邮箱" });
	await expect(dialog.getByText("work@qq.com")).toBeVisible();
	await expect(dialog.getByText("personal@qq.com")).toBeVisible();

	// Add a third account with a spaced 16-char auth code.
	await dialog.getByRole("button", { name: "添加另一个账号" }).click();
	await dialog.getByLabel(/邮箱地址/).fill("team@qq.com");
	await dialog.getByLabel(/16 位授权码/).fill("abcd efgh ijkl mnop");
	await page.screenshot({ path: info.outputPath("mail-qq-panel-desktop.png"), animations: "disabled" });
	await dialog.getByRole("button", { name: "验证并接入" }).click();

	await expect.poll(() => connectPayloads.length).toBe(1);
	expect(connectPayloads[0]).toMatchObject({
		provider: "qq-mail",
		email: "team@qq.com",
		authCode: "abcdefghijklmnop",
	});
	await expect(dialog.getByText("team@qq.com")).toBeVisible();

	// Expand personal@qq.com and remove it via ConfirmDialog without touching work@qq.com.
	await dialog.getByRole("button", { name: /personal@qq\.com/ }).click();
	await dialog.getByRole("button", { name: "移除账号" }).click();
	const confirm = page.getByRole("dialog", { name: "移除 personal@qq.com？" });
	await confirm.getByRole("button", { name: "移除" }).click();
	await expect(dialog.getByText("personal@qq.com")).toHaveCount(0);
	await expect(dialog.getByText("work@qq.com")).toBeVisible();

	await dialog.getByRole("button", { name: "关闭", exact: true }).click();
	await expect(mailSection.getByRole("button", { name: "已接入 2 个账号 · QQ 邮箱" })).toBeVisible();

	// Mobile 390x844 screenshot of the same /me/connectors view.
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(mailSection.getByRole("button", { name: "已接入 2 个账号 · QQ 邮箱" })).toBeVisible();
	await page.screenshot({ path: info.outputPath("mail-connectors-mobile.png"), animations: "disabled" });
});

test("Gmail 1-click OAuth works on web even when no Mac/Windows device is connected", async ({ page }, info) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.addInitScript(() => {
		const opened: string[] = [];
		Object.assign(window, {
			__openedOAuthUrls: opened,
			open(url?: string | URL) {
				if (url) opened.push(String(url));
				return {} as Window;
			},
		});
	});
	await setupMailPage(page, [], []);

	await page.goto("/me/connectors");
	const mailSection = page.getByRole("region", { name: "通用" });
	await expect(mailSection.getByRole("button", { name: "连接 · Gmail" })).toBeVisible();

	await mailSection.getByRole("button", { name: "连接 · Gmail" }).click();
	const dialog = page.getByRole("dialog", { name: "Gmail" });
	await dialog.getByRole("button", { name: "连接 Gmail" }).click();

	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __openedOAuthUrls: string[] }).__openedOAuthUrls))
		.toEqual(["https://accounts.google.com/o/oauth2/v2/auth?state=e2e"]);

	await expect(dialog.getByText("founder@gmail.com")).toBeVisible();
	await page.screenshot({ path: info.outputPath("mail-gmail-connected-mobile.png"), animations: "disabled" });
});

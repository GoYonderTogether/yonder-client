// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MailAccountView, MailAuthAttemptView, MailProviderCatalogItem } from "@yonder/protocol";
import { ApiError } from "@yonder/ui-data";
import { createI18n } from "@yonder/ui-i18n";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readClipboardText } from "../../../lib/clipboard.ts";
import { AccountConnectorPanel, normalizeAuthCode } from "./account-connector-panel.tsx";

const i18n = createI18n("zh-CN");
const renderZh = (ui: ReactNode) => render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);

const mocks = vi.hoisted(() => ({
	connect: vi.fn(),
	update: vi.fn(),
	verify: vi.fn(),
	remove: vi.fn(),
	startOAuth: vi.fn(),
	cancelOAuth: vi.fn(),
	pollOAuthAttempt: vi.fn(),
	refresh: vi.fn(),
}));

vi.mock("@yonder/ui-data", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		useMailActions: () => ({
			connect: { mutateAsync: mocks.connect },
			update: { mutateAsync: mocks.update },
			verify: { mutateAsync: mocks.verify },
			remove: { mutateAsync: mocks.remove },
			startOAuth: { mutateAsync: mocks.startOAuth },
			cancelOAuth: { mutateAsync: mocks.cancelOAuth },
			pollOAuthAttempt: mocks.pollOAuthAttempt,
			refresh: mocks.refresh,
		}),
	};
});

vi.mock("../../../lib/clipboard.ts", async (load) => ({
	...(await load<typeof import("../../../lib/clipboard.ts")>()),
	readClipboardText: vi.fn(),
}));

const CAPS = {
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

const QQ: MailProviderCatalogItem = {
	id: "qq-mail",
	authKind: "imap_auth_code",
	defaultExecutionLocation: "cloud",
	available: true,
	capabilities: CAPS,
};

const GMAIL: MailProviderCatalogItem = {
	id: "gmail",
	authKind: "oauth2",
	defaultExecutionLocation: "cloud",
	available: true,
	capabilities: { ...CAPS, foldersOrLabels: "labels", sendReceiptGuaranteed: true },
};

function makeAccount(overrides: Partial<MailAccountView> = {}): MailAccountView {
	return {
		id: "mlc_1",
		provider: "qq-mail",
		email: "a@qq.com",
		displayName: "A",
		executionLocation: "cloud",
		deviceId: null,
		deviceName: null,
		status: "connected",
		enabled: true,
		permissions: { read: true, organize: false, draft: true, send: false },
		capabilities: CAPS,
		revision: 1,
		lastVerifiedAt: "2026-12-18T00:00:00Z",
		lastErrorCode: null,
		createdAt: "2026-12-18T00:00:00Z",
		updatedAt: "2026-12-18T00:00:00Z",
		...overrides,
	};
}

describe("AccountConnectorPanel", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.cancelOAuth.mockResolvedValue({ state: "cancelled" });
	});
	afterEach(() => cleanup());

	it("strips spaces and hyphens from pasted auth codes", () => {
		expect(normalizeAuthCode(" abcd efgh-ijkl mnop \n")).toBe("abcdefghijklmnop");
	});

	it("rolls back cleanly on auth_rejected while keeping typed email, then succeeds with trimmed code", async () => {
		mocks.connect
			.mockRejectedValueOnce(new ApiError({ status: 400, code: "auth_rejected" as ApiError["code"], message: "bad" }))
			.mockResolvedValueOnce(makeAccount({ email: "user@qq.com" }));

		renderZh(<AccountConnectorPanel provider={QQ} accounts={[]} onClose={vi.fn()} />);

		fireEvent.change(screen.getByLabelText(/邮箱地址/), { target: { value: "User@QQ.com" } });
		fireEvent.change(screen.getByLabelText(/16 位授权码/), { target: { value: "abcd efgh ijkl mnop" } });
		fireEvent.click(screen.getByRole("button", { name: "验证并接入" }));

		await screen.findByText(/邮箱或授权码不正确/);
		expect((screen.getByLabelText(/邮箱地址/) as HTMLInputElement).value).toBe("User@QQ.com");

		fireEvent.click(screen.getByRole("button", { name: "验证并接入" }));
		await waitFor(() =>
			expect(mocks.connect).toHaveBeenLastCalledWith({
				provider: "qq-mail",
				email: "user@qq.com",
				authCode: "abcdefghijklmnop",
			}),
		);
	});

	it("reconnects account B with reconnectAccountId without altering account A", async () => {
		mocks.connect.mockResolvedValueOnce(makeAccount({ id: "mlc_b", email: "b@qq.com", status: "connected" }));
		renderZh(
			<AccountConnectorPanel
				provider={QQ}
				accounts={[
					makeAccount({ id: "mlc_a", email: "a@qq.com" }),
					makeAccount({ id: "mlc_b", email: "b@qq.com", status: "needs_reauth", lastErrorCode: "needs_reauth" }),
				]}
				onClose={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "重新授权" }));
		fireEvent.change(screen.getByLabelText(/16 位授权码/), { target: { value: "1111 2222 3333 4444" } });
		fireEvent.click(screen.getByRole("button", { name: "验证并更新授权" }));

		await waitFor(() =>
			expect(mocks.connect).toHaveBeenCalledWith({
				provider: "qq-mail",
				email: "b@qq.com",
				authCode: "1111222233334444",
				displayName: "A",
				reconnectAccountId: "mlc_b",
			}),
		);
	});

	it.each(["163.com", "126.com", "yeah.net"])(
		"uses the official %s servers and preserves the app password until manual submit",
		async (domain) => {
			const password = "test-code with spaces";
			vi.mocked(readClipboardText).mockResolvedValueOnce(password);
			mocks.connect.mockResolvedValueOnce(makeAccount({ provider: "imap" }));
			renderZh(<AccountConnectorPanel provider={{ ...QQ, id: "imap" }} accounts={[]} onClose={vi.fn()} />);
			fireEvent.change(screen.getByLabelText("邮箱地址"), { target: { value: `name@${domain}` } });
			expect(screen.getByRole("link", { name: "打开网易邮箱" })).toHaveAttribute(
				"href",
				domain === "yeah.net" ? "https://www.yeah.net/" : `https://mail.${domain}/`,
			);
			expect(screen.queryByLabelText("IMAP 服务器")).toBeNull();
			fireEvent.click(screen.getByRole("button", { name: "从剪贴板粘贴" }));
			const field = screen.getByLabelText("授权码或密码");
			await waitFor(() => expect(field).toHaveValue(password));
			expect(field).toHaveAttribute("type", "password");
			expect(mocks.connect).not.toHaveBeenCalled();
			fireEvent.click(screen.getByRole("button", { name: "验证并接入" }));
			await waitFor(() =>
				expect(mocks.connect).toHaveBeenCalledWith({
					provider: "imap",
					email: `name@${domain}`,
					authCode: password,
					imapHost: `imap.${domain}`,
					smtpHost: `smtp.${domain}`,
				}),
			);
		},
	);
	it("keeps manual servers for other domains", () => {
		renderZh(<AccountConnectorPanel provider={{ ...QQ, id: "imap" }} accounts={[]} onClose={vi.fn()} />);
		fireEvent.change(screen.getByLabelText("邮箱地址"), { target: { value: "user@163.com.example" } });
		expect(screen.getByLabelText("IMAP 服务器")).toBeVisible();
		expect(screen.getByLabelText("SMTP 服务器")).toBeVisible();
		expect(screen.queryByRole("link")).toBeNull();
	});
	it("links to QQ webmail and pastes a masked code without submitting", async () => {
		vi.mocked(readClipboardText).mockResolvedValueOnce("abcd efgh-ijkl mnop");
		renderZh(<AccountConnectorPanel provider={QQ} accounts={[]} onClose={vi.fn()} />);
		expect(screen.getByRole("link", { name: "打开 QQ 邮箱" })).toHaveAttribute("href", "https://mail.qq.com/");
		fireEvent.click(screen.getByRole("button", { name: "从剪贴板粘贴" }));
		const field = screen.getByLabelText("16 位授权码");
		await waitFor(() => expect(field).toHaveValue("abcdefghijklmnop"));
		expect(field).toHaveAttribute("type", "password");
		expect(mocks.connect).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "显示授权码" }));
		expect(field).toHaveAttribute("type", "text");
	});
	it("explains when the Gmail provider is unavailable", () => {
		renderZh(<AccountConnectorPanel provider={{ ...GMAIL, available: false }} accounts={[]} onClose={vi.fn()} />);
		expect(screen.getByText("当前服务暂未配置 Google OAuth。")).toBeVisible();
		expect(screen.getByRole("button", { name: "暂未配置" })).toBeDisabled();
	});
	it("starts Gmail OAuth in 1 click and polls immediately on postMessage", async () => {
		const attempt: MailAuthAttemptView = {
			id: "moa_1",
			provider: "gmail",
			state: "awaiting_consent",
			authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=1",
			expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
			mailAccountId: null,
			email: null,
			errorCode: null,
			reconnectAccountId: null,
		};
		const openSpy = vi.spyOn(window, "open").mockReturnValue({} as Window);
		mocks.startOAuth.mockResolvedValueOnce({ attempt });
		mocks.pollOAuthAttempt
			.mockResolvedValueOnce({ ...attempt, authorizeUrl: null })
			.mockResolvedValueOnce({ ...attempt, state: "completed", email: "me@gmail.com" });

		renderZh(<AccountConnectorPanel provider={GMAIL} accounts={[]} onClose={vi.fn()} />);
		fireEvent.click(screen.getByRole("button", { name: "连接 Gmail" }));

		await waitFor(() => expect(openSpy).toHaveBeenCalledWith(attempt.authorizeUrl, "_blank", "noopener,noreferrer"));
		await screen.findByText("请在打开的 Google 页面完成授权…");
		fireEvent.click(screen.getByRole("button", { name: "重试" }));
		await waitFor(() => expect(mocks.pollOAuthAttempt).toHaveBeenCalledTimes(1));
		expect(screen.getByRole("link", { name: "重新打开授权页" })).toHaveAttribute("href", attempt.authorizeUrl);
		window.dispatchEvent(
			new MessageEvent("message", { origin: window.location.origin, data: { type: "yonder.mail.oauth.done" } }),
		);
		await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
		openSpy.mockRestore();
	});
});

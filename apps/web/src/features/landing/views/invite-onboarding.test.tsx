// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { InviteOnboarding } from "./invite-onboarding.tsx";

vi.mock("../testflight-invitation.ts", () => ({ invitation: "https://testflight.apple.com/join/TEST" }));
const account = { maskedPhone: "138****0000", hasInviter: false };

afterEach(() => {
	history.replaceState(null, "", "/");
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function show(mode: "invite" | "download" | "login", locale: "zh-CN" | "en" = "zh-CN") {
	render(
		<StrictMode>
			<InviteOnboarding
				version="1"
				locale={locale}
				iosUrl="/download?platform=ios"
				mode={mode}
				inviteCode={mode === "invite" ? "TEST" : undefined}
			/>
		</StrictMode>,
	);
}

test.each([
	["zh-CN", "已有账号？直接下载"],
	["en", "Already have an account? Download directly"],
] as const)("signed-out invite visitors can download before entering a phone number (%s)", async (locale, name) => {
	vi.stubGlobal("fetch", async () => Response.json({ account: null, valid: true }));
	show("invite", locale);
	expect(await screen.findByRole("link", { name })).toHaveAttribute("href", "/download");
	expect(screen.getByRole("textbox")).toHaveValue("");
	expect(screen.getByRole("checkbox")).not.toBeChecked();
});

test.each(["download", "invite"] as const)("Windows 7 offers another device instead of an exe on %s", async (mode) => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 6.1; Win64; x64");
	vi.stubGlobal("fetch", async () => Response.json({ account: { ...account, hasInviter: true } }));
	show(mode);
	expect(await screen.findByRole("button", { name: "复制下载链接" })).toBeEnabled();
	expect(screen.getByText(/需要 64 位 Windows 10/)).toBeVisible();
	expect(document.querySelector('a[href$=".exe"]')).toBeNull();
	expect(screen.getByRole("link", { name: "Android" })).toBeVisible();
});

test("the standard sign-in form has no invitation shortcut", async () => {
	vi.stubGlobal("fetch", async () => Response.json({ account: null }));
	show("login");
	expect(await screen.findByRole("textbox")).toBeVisible();
	expect(screen.queryByText("已有账号？直接下载")).toBeNull();
});

test.each([true, false])(
	"quota returns to the signed-in account without a download or handoff (session %s)",
	async (active) => {
		history.replaceState(null, "", "/me/quota");
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone MicroMessenger");
		const visitor = { ...account, memberId: "test-member", hasInviter: true };
		const request = vi.fn(async (url: string) =>
			Response.json({ account: active || url.endsWith("/sign-in") ? visitor : null }),
		);
		vi.stubGlobal("fetch", request);
		render(
			<InviteOnboarding version="1" locale="zh-CN" mode="login" signedIn={(profile) => <h1>{profile.memberId}</h1>} />,
		);
		if (!active) {
			fireEvent.change(await screen.findByRole("textbox"), { target: { value: "13800000000" } });
			expect(screen.queryByText(visitor.memberId)).toBeNull();
			fireEvent.click(screen.getByRole("checkbox"));
			fireEvent.click(screen.getByRole("button", { name: "发送验证码" }));
			fireEvent.change(await screen.findByLabelText("6 位验证码"), { target: { value: "123456" } });
		}
		expect(await screen.findByRole("heading", { name: visitor.memberId })).toBeVisible();
		expect(location.pathname).toBe("/me/quota");
		expect(request.mock.calls.map(([url]) => url)).toEqual([
			"/v1/auth/site/session",
			...(active ? [] : ["/v1/auth/code", "/v1/auth/site/sign-in"]),
		]);
		fireEvent.click(screen.getByRole("button", { name: account.maskedPhone }));
		expect(await screen.findByText("会员与点数")).toBeVisible();
		expect(screen.getByText("退出登录")).toBeVisible();
	},
);

test("exchange once, remove the fragment before the request and link directly to TestFlight", async () => {
	history.replaceState(null, "", "/download?platform=ios#handoff=temporary");
	const request = vi.fn(async () => {
		expect(location.hash).toBe("");
		return Response.json({ account });
	});
	vi.stubGlobal("fetch", request);
	show("download");
	expect(await screen.findByRole("button", { name: account.maskedPhone })).toBeVisible();
	expect(await screen.findByRole("link", { name: "加入内测" })).toHaveAttribute(
		"href",
		"https://testflight.apple.com/join/TEST",
	);
	expect(request).toHaveBeenCalledExactlyOnceWith(
		"/v1/auth/site/exchange",
		expect.objectContaining({ body: JSON.stringify({ ticket: "temporary" }) }),
	);
});

test("expired handoff leaves the browser account in place", async () => {
	history.replaceState(null, "", "/download#handoff=expired");
	const request = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockResolvedValueOnce(Response.json({ account }));
	vi.stubGlobal("fetch", request);
	show("download");
	expect(await screen.findByRole("button", { name: account.maskedPhone })).toBeVisible();
	expect(location.hash).toBe("");
	expect(request.mock.calls[1]?.[0]).toBe("/v1/auth/site/session");
});

test("a signed-in visitor chooses to accept, and the embedded download page prepares a fresh link on return", async () => {
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone MicroMessenger");
	let issued = 0;
	const request = vi.fn(async (url: string) => {
		if (url.endsWith("/handoff")) return Response.json({ ticket: `test${++issued}`, expiresIn: 120 });
		if (url.endsWith("/invite")) return Response.json({ account, isNewAccount: false, invite: { applied: true } });
		return Response.json({ account, valid: true });
	});
	vi.stubGlobal("fetch", request);
	show("invite");
	const accept = await screen.findByRole("button", { name: "接受邀请" });
	expect(screen.queryByText("已有账号？直接下载")).toBeNull();
	expect(request.mock.calls.some(([url]) => url.endsWith("/invite"))).toBe(false);
	fireEvent.click(accept);
	expect(await screen.findByText("已绑定邀请")).toBeVisible();
	await waitFor(() => expect(location.hash).toBe("#handoff=test1"));
	expect(location.pathname).toBe("/download");
	fireEvent(document, new Event("visibilitychange"));
	await waitFor(() => expect(location.hash).toBe("#handoff=test2"));
});

test("existing account can sign in even with a full invitation, without a false binding receipt", async () => {
	const request = vi.fn(async (url: string) => {
		if (url.endsWith("/sign-in")) return Response.json({ account, isNewAccount: false, invite: { applied: false } });
		return Response.json({ account: null, valid: false });
	});
	vi.stubGlobal("fetch", request);
	show("invite");
	fireEvent.change(await screen.findByRole("textbox"), { target: { value: "13800000000" } });
	fireEvent.click(screen.getByRole("checkbox"));
	fireEvent.click(screen.getByRole("button", { name: "发送验证码" }));
	const otp = await screen.findByLabelText("6 位验证码");
	expect(screen.queryByText("已有账号？直接下载")).toBeNull();
	fireEvent.change(otp, { target: { value: "123456" } });
	expect(await screen.findByText("你已有账号")).toBeVisible();
	expect(screen.queryByText("已有账号？直接下载")).toBeNull();
	expect(screen.queryByText("已绑定邀请")).toBeNull();
	expect(request).toHaveBeenCalledWith(
		"/v1/auth/site/sign-in",
		expect.objectContaining({
			body: JSON.stringify({ target: "+8613800000000", code: "123456", agreeTerms: true, inviteCode: "TEST" }),
		}),
	);
});

test("already attributed accounts go straight to download without resolving or accepting another invite", async () => {
	const request = vi.fn(async () => Response.json({ account: { ...account, hasInviter: true } }));
	vi.stubGlobal("fetch", request);
	show("invite");
	expect(await screen.findByText("你已有账号")).toBeVisible();
	expect(screen.getByRole("heading", { name: "下载 Yonder" })).toBeVisible();
	expect(screen.queryByRole("button", { name: "接受邀请" })).toBeNull();
	expect(request).toHaveBeenCalledExactlyOnceWith("/v1/auth/site/session", { cache: "no-store" });
});

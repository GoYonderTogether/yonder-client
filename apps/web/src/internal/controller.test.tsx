// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://127.0.0.1:18763/sign-in"}
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CACHE_STORAGE_KEY, createDefaultStorage, readInvite } from "@yonder/ui-data";
import { WEB_SESSION_EXPIRY } from "@yonder/ui-data/web-session";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Panel } from "./panel.tsx";
import { activeSession, prepareSession, request } from "./session.ts";

const api = vi.hoisted(() => ({
	sendCode: vi.fn().mockResolvedValue({ maskedTarget: "***", retryAfter: 30 }),
	signIn: vi.fn().mockResolvedValue({ status: "invite_required", ticket: "synthetic", expiresIn: 120 }),
	redeemInvite: vi.fn().mockResolvedValue({ isNewAccount: true }),
}));
vi.mock("@yonder/ui-data", async (load) => {
	const data = await load<typeof import("@yonder/ui-data")>();
	return { ...data, useApi: () => api, useData: () => ({ storage: data.createDefaultStorage() }) };
});
const state = { generation: "first", target: "+12025550135", invite: "TESTONLY" };
beforeEach(() => {
	document.documentElement.lang = "zh-CN";
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_API_BASE", location.origin);
	vi.stubEnv("DEV", false);
	vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", "0");
});
afterEach(() => {
	vi.clearAllMocks();
	delete activeSession.refresh;
	localStorage.clear();
	sessionStorage.clear();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

test("public, auto-login and unsupported cross-origin shells cannot send administrator credentials", async () => {
	const spy = vi.fn();
	vi.stubGlobal("fetch", spy);
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "production");
	await expect(request("login")).rejects.toThrow();
	vi.stubEnv("VITE_YONDER_ENVIRONMENT", "internal");
	vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", "1");
	await expect(request("login")).rejects.toThrow();
	vi.stubEnv("VITE_YONDER_DEV_AUTOLOGIN", "0");
	vi.stubEnv("VITE_API_BASE", "https://other.example");
	await expect(request("login")).rejects.toThrow();
	vi.stubEnv("VITE_API_BASE", location.origin);
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	await expect(request("login")).rejects.toThrow();
	expect(spy).not.toHaveBeenCalled();
});

test("an expired administrator locks, a stale reset only reads back the current generation", async () => {
	const spy = vi
		.fn()
		.mockResolvedValueOnce(new Response(null, { status: 401 }))
		.mockResolvedValueOnce(new Response(null, { status: 409 }))
		.mockResolvedValueOnce(Response.json(state));
	vi.stubGlobal("fetch", spy);
	expect(await request("state")).toBeNull();
	expect(await request("reset", undefined, "prior")).toEqual(state);
	expect(spy).toHaveBeenCalledTimes(3);
	expect(spy).toHaveBeenNthCalledWith(
		2,
		"/__test/reset",
		expect.objectContaining({
			method: "POST",
			credentials: "include",
			mode: "same-origin",
			redirect: "error",
			cache: "no-store",
			body: JSON.stringify({ generation: "prior" }),
		}),
	);
	expect(spy).toHaveBeenNthCalledWith(3, "/__test/state", expect.anything());
});

test("a generation change clears only Yonder test identity, including an unfinished invitation", async () => {
	const storage = createDefaultStorage();
	await prepareSession(state);
	expect(readInvite(storage)).toBeNull();
	storage.set("locale", "zh-CN");
	storage.set("meeting-preview.person.recording", "old");
	localStorage.setItem("yonder:device-onboarding-done:device", "1");
	storage.set(WEB_SESSION_EXPIRY, "old");
	storage.set(CACHE_STORAGE_KEY, "old");
	sessionStorage.setItem("yonder.invite-verification", "old");
	localStorage.setItem("other.app", "keep");
	sessionStorage.setItem("other.app", "keep");
	await prepareSession(state);
	expect(storage.get(CACHE_STORAGE_KEY)).toBe("old");
	await prepareSession({ generation: "second", target: null });
	expect(readInvite(storage)).toBeNull();
	expect(storage.get(CACHE_STORAGE_KEY)).toBeNull();
	expect(storage.get(WEB_SESSION_EXPIRY)).toBeNull();
	expect(sessionStorage.getItem("yonder.invite-verification")).toBeNull();
	expect(storage.get("locale")).toBe("zh-CN");
	expect(storage.get("meeting-preview.person.recording")).toBeNull();
	expect(localStorage.getItem("yonder:device-onboarding-done:device")).toBeNull();
	expect(localStorage.getItem("other.app")).toBe("keep");
	expect(sessionStorage.getItem("other.app")).toBe("keep");
});

test("task reminders collapse between polls and never trigger reset without a click", () => {
	const reset = vi.fn();
	const task = { id: "a", background: "context", action: "action", expected: "expected" };
	const panel = (id: string) => <Panel key={id} task={{ ...task, id }} reset={reset} logout={vi.fn()} />;
	const { rerender } = render(panel("a"));
	expect(screen.getByText("action")).toBeVisible();
	fireEvent.click(screen.getByText("测试任务"));
	rerender(panel("a"));
	expect(screen.queryByText("action")).toBeNull();
	rerender(panel("b"));
	expect(screen.getByText("expected")).toBeVisible();
	expect(reset).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("重置为新用户"));
	expect(reset).toHaveBeenCalledOnce();
});

async function openForm() {
	const { SignInForm } = await import("../features/auth/views/sign-in-form.tsx");
	await prepareSession(state);
	const signedIn = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<SignInForm device={{ name: "test", platform: "web", appVersion: "test" }} onSignedIn={signedIn} />
		</I18nextProvider>,
	);
	const phone = await screen.findByDisplayValue(state.target);
	expect(screen.queryByText("获取验证码")).toBeNull();
	expect(screen.queryByText("密码登录")).toBeNull();
	return { signedIn, phone };
}

test("one click verifies the synthetic number and waits for manual invitation approval", async () => {
	activeSession.refresh = async () => (api.sendCode.mock.calls.length ? { ...state, code: "123456" } : state);
	const { signedIn } = await openForm();
	fireEvent.click(screen.getByText("直接登录"));
	const join = await screen.findByRole("button", { name: "加入内测" });
	expect(api.signIn.mock.calls[0]?.[0]).not.toHaveProperty("inviteCode");
	expect(screen.getByText(state.invite)).toBeVisible();
	expect(join).toBeDisabled();
	expect(api.redeemInvite).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("填入邀请码"));
	expect(screen.getByDisplayValue(state.invite)).toBeVisible();
	expect(api.redeemInvite).not.toHaveBeenCalled();
	fireEvent.click(join);
	await waitFor(() => expect(signedIn).toHaveBeenCalledExactlyOnceWith({ isNewAccount: true }));
	expect(api.sendCode).toHaveBeenCalledExactlyOnceWith({ target: state.target, channel: "sms", purpose: "sign_in" });
	expect(api.signIn).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ target: state.target, code: "123456", inviteFlow: true }),
	);
	expect(api.redeemInvite).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ code: state.invite, ticket: "synthetic" }),
	);
});

test("other numbers never trigger a challenge, an existing user can sign in without an invitation", async () => {
	activeSession.refresh = async () => ({ generation: state.generation, target: state.target, code: "123456" });
	const { phone, signedIn } = await openForm();
	fireEvent.change(phone, { target: { value: "+12025550123" } });
	fireEvent.click(screen.getByText("直接登录"));
	await screen.findByDisplayValue(state.target);
	expect(api.sendCode).not.toHaveBeenCalled();
	expect(api.signIn).not.toHaveBeenCalled();
	api.signIn.mockResolvedValueOnce({ isNewAccount: false });
	fireEvent.change(phone, { target: { value: state.target.slice(2) } });
	fireEvent.click(screen.getByText("直接登录"));
	await waitFor(() => expect(signedIn).toHaveBeenCalledExactlyOnceWith({ isNewAccount: false }));
	expect(api.sendCode).not.toHaveBeenCalled();
	expect(api.redeemInvite).not.toHaveBeenCalled();
});

test("a reset before challenge verification prevents sign-in", async () => {
	activeSession.refresh = async () =>
		api.sendCode.mock.calls.length ? { ...state, generation: "new", code: "123456" } : state;
	await openForm();
	fireEvent.click(screen.getByText("直接登录"));
	await screen.findByText("测试账号已变化，请重试。");
	expect(api.signIn).not.toHaveBeenCalled();
});

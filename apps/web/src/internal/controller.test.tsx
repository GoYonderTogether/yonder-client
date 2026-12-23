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
	expect(readInvite(storage)).toBe(state.invite);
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

test("the +1 helper goes through the normal sign-in, invitation and new-account callback", async () => {
	const { SignInForm } = await import("../features/auth/views/sign-in-form.tsx");
	await prepareSession(state);
	activeSession.refresh = async () => ({ ...state, code: "123456" });
	const signedIn = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<SignInForm device={{ name: "test", platform: "web", appVersion: "test" }} onSignedIn={signedIn} />
		</I18nextProvider>,
	);
	fireEvent.click(await screen.findByText("填入测试手机号"));
	await screen.findByText("+1");
	expect(api.sendCode).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("获取验证码"));
	fireEvent.click(await screen.findByText("填入验证码"));
	const join = await screen.findByText("加入内测");
	expect(api.sendCode).toHaveBeenCalledExactlyOnceWith({ target: state.target, channel: "sms", purpose: "sign_in" });
	expect(api.signIn).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ target: state.target, inviteCode: state.invite, inviteFlow: true }),
	);
	expect(signedIn).not.toHaveBeenCalled();
	fireEvent.click(join);
	await waitFor(() => expect(signedIn).toHaveBeenCalledExactlyOnceWith({ isNewAccount: true }));
	expect(api.redeemInvite).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ code: state.invite, ticket: "synthetic" }),
	);
});

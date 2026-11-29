// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { observeTaskBrowserState, TaskBrowserSession } from "./task-browser.ts";
import { useWorkViews } from "./work-views.ts";

const native = vi.hoisted(() => ({
	supports: vi.fn(),
	observe: vi.fn(),
	open: vi.fn(),
}));
vi.mock("./platform.ts", () => ({ supportsDesktopBrowser: native.supports }));
vi.mock("./task-browser.ts", () => ({
	observeTaskBrowserState: native.observe,
	openTaskBrowserSession: native.open,
}));

afterEach(() => vi.resetAllMocks());

test("work views only observe an authenticated native desktop", () => {
	native.supports.mockReturnValue(false);
	const hook = renderHook(() => useWorkViews("account-a"));
	expect(hook.result.current).toEqual([]);
	expect(native.observe).not.toHaveBeenCalled();
	hook.unmount();

	native.supports.mockReturnValue(true);
	const signedOut = renderHook(() => useWorkViews(undefined));
	expect(signedOut.result.current).toEqual([]);
	expect(native.observe).not.toHaveBeenCalled();
});

test("the native list retains distinct views, opens the matching session, and clears between accounts", () => {
	native.supports.mockReturnValue(true);
	const stop = vi.fn();
	let receive: Parameters<typeof observeTaskBrowserState>[0] = () => {};
	native.observe.mockImplementation((callback: typeof receive) => {
		receive = callback;
		return stop;
	});
	const { result, rerender } = renderHook(({ ownerId }) => useWorkViews(ownerId), {
		initialProps: { ownerId: "account-a" },
	});
	const browser: TaskBrowserSession = {
		id: "browser-one",
		conversationId: "task-a",
		botId: "bot-a",
		title: "",
		url: "https://example.org/dashboard",
		status: "ready",
		userControlled: false,
		canGoBack: false,
		canGoForward: false,
	};
	act(() =>
		receive({
			sessions: [
				browser,
				{ ...browser, id: "browser-two", status: "failed", pendingOrigin: "https://other.example" },
				{ ...browser, id: "browser-three", userControlled: true },
				{ ...browser, id: "browser-four", status: "failed" },
				{ ...browser, id: "browser-five", handoff: { requestId: "request", reason: "Sign in", status: "requested" } },
				{ ...browser, id: "browser-six", handoff: { requestId: "request", reason: "Sign in", status: "user" } },
			],
		}),
	);
	expect(result.current.map(({ id, kind, scope, title, status }) => ({ id, kind, scope, title, status }))).toEqual(
		["one", "two", "three", "four", "five", "six"].map((suffix, index) => ({
			id: `task-browser:browser-${suffix}`,
			kind: "browser",
			scope: "local",
			title: "example.org",
			status: ["running", "waiting", "paused", "failed", "waiting", "paused"][index],
		})),
	);
	result.current[1]?.open?.();
	expect(native.open).toHaveBeenCalledWith(expect.objectContaining({ id: "browser-two" }));

	rerender({ ownerId: "account-b" });
	expect(result.current).toEqual([]);
	expect(stop).toHaveBeenCalledOnce();
	rerender({ ownerId: "account-a" });
	expect(result.current).toEqual([]);
	expect(stop).toHaveBeenCalledTimes(2);
});

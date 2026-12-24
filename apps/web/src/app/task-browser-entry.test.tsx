// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { observeTaskBrowserState, TaskBrowserSession } from "../lib/task-browser.ts";
import { TaskBrowserEntry } from "./task-browser-entry.tsx";

const native = vi.hoisted(() => ({ supports: vi.fn(), observe: vi.fn() }));
vi.mock("../lib/platform.ts", () => ({ supportsDesktopBrowser: native.supports }));
vi.mock("../lib/task-browser.ts", () => ({ observeTaskBrowserState: native.observe }));
vi.mock("./task-browser-view.tsx", () => ({ TaskBrowserView: () => null }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => vi.resetAllMocks());

test("unsupported clients never subscribe or show a browser shortcut", () => {
	native.supports.mockReturnValue(false);
	render(<TaskBrowserEntry conversationId="chat" open={vi.fn()} />);
	expect(native.observe).not.toHaveBeenCalled();
	expect(screen.queryByRole("button")).toBeNull();
});

test("one native subscription follows the account and opens only the requested session", () => {
	native.supports.mockReturnValue(true);
	const stop = vi.fn();
	const open = vi.fn();
	let receive: Parameters<typeof observeTaskBrowserState>[0] = () => {};
	native.observe.mockImplementation((callback: typeof receive) => {
		receive = callback;
		return stop;
	});
	const view = (account: string) => <TaskBrowserEntry key={account} conversationId="chat" open={open} />;
	const { rerender } = render(view("a"));
	const browser: TaskBrowserSession = {
		id: "one",
		conversationId: "other",
		botId: "bot-a",
		title: "",
		url: "https://example.org/dashboard",
		status: "ready",
		userControlled: false,
		canGoBack: false,
		canGoForward: false,
	};
	const pending = { ...browser, id: "two", title: "Request", pendingOrigin: "https://other.example" };
	act(() => receive({ sessions: [browser, pending] }));
	expect(open).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button"));
	fireEvent.click(screen.getByRole("menuitem", { name: /Request/ }));
	expect(open).toHaveBeenCalledWith(
		expect.objectContaining({ page: expect.objectContaining({ key: "task-browser:two" }) }),
	);
	act(() => receive({ sessions: [browser] }));
	expect(screen.getByTitle("example.org")).toBeVisible();
	fireEvent.click(screen.getByRole("button"));
	expect(open).toHaveBeenLastCalledWith(
		expect.objectContaining({ page: expect.objectContaining({ key: "task-browser:one" }) }),
	);
	act(() => receive({ sessions: [] }));
	expect(screen.queryByRole("button")).toBeNull();
	const current = { ...pending, conversationId: "chat" };
	act(() => receive({ sessions: [current] }));
	act(() => receive({ sessions: [current] }));
	expect(open).toHaveBeenCalledTimes(3);
	expect(native.observe).toHaveBeenCalledOnce();
	rerender(view("b"));
	expect(screen.queryByRole("button")).toBeNull();
	expect(stop).toHaveBeenCalledOnce();
	expect(native.observe).toHaveBeenCalledTimes(2);
});

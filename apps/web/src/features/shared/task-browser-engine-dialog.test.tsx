// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { TaskBrowserEngineDialog } from "./task-browser-engine-dialog.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/local-files.ts", () => ({ invokeLocalFiles: invoke, notifyLocalFilesChanged: vi.fn() }));
const work = { engine: "chrome", id: "a", label: "工作" };
const ready = {
	selected: "builtin",
	cliStatus: "ready",
	daemonRunning: true,
	daemonCompatible: true,
	profiles: [work],
};
function show() {
	const close = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<TaskBrowserEngineDialog engine="chrome" close={close} />
		</I18nextProvider>,
	);
	return close;
}
afterEach(() => {
	cleanup();
	invoke.mockReset();
	vi.restoreAllMocks();
});
const useBrowser = () => screen.getByRole("button", { name: "允许连接" });
test("checks even on background launch and requires consent before using the only profile", async () => {
	vi.spyOn(document, "hidden", "get").mockReturnValue(true);
	invoke.mockResolvedValue(ready);
	const close = show();
	await screen.findByText(/工作/);
	expect(screen.queryByRole("button", { name: /Chrome 用户配置/ })).toBeNull();
	expect(screen.getByRole("button", { name: "更多选项" })).toHaveAttribute("aria-expanded", "false");
	fireEvent.click(screen.getByText("更多选项"));
	expect(screen.getByRole("checkbox")).not.toBeChecked();
	expect(invoke).toHaveBeenCalledTimes(1);
	fireEvent.click(useBrowser());
	await waitFor(() => expect(close).toHaveBeenCalledOnce());
	expect(invoke).toHaveBeenLastCalledWith("task_browser_select_engine", {
		engine: "chrome",
		browserId: "a",
		privateMode: false,
	});
});
test("refreshes on return from Chrome, ignores Edge, and stops polling once connected", async () => {
	invoke.mockResolvedValue({ ...ready, profiles: [{ ...work, engine: "edge" }] });
	show();
	fireEvent.click(await screen.findByText("去安装扩展"));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith("task_browser_connect", { engine: "chrome", openStore: true }),
	);
	await waitFor(() => expect(screen.getByText("重新打开商店").closest("button")).toBeEnabled());
	invoke.mockResolvedValue(ready);
	fireEvent.focus(window);
	await screen.findByText(/工作/);
	invoke.mockClear();
	fireEvent.focus(window);
	expect(invoke).not.toHaveBeenCalled();
});
test("does not transfer a missing selection to another profile", async () => {
	invoke.mockResolvedValue({ ...ready, selected: "chrome", browserId: "gone", privateMode: true });
	show();
	await screen.findByRole("button", { name: /Chrome 用户配置/ });
	expect(useBrowser()).toBeDisabled();
	expect(screen.getByRole("checkbox")).toBeChecked();
});
test("does not guess when multiple profiles are connected", async () => {
	invoke.mockResolvedValue({ ...ready, profiles: [work, { ...work, id: "b", label: "个人" }] });
	show();
	const picker = await screen.findByRole("button", { name: /Chrome 用户配置/ });
	expect(useBrowser()).toBeDisabled();
	fireEvent.click(picker);
	fireEvent.click(await screen.findByRole("option", { name: "个人" }));
	fireEvent.click(screen.getByText("更多选项"));
	fireEvent.click(screen.getByRole("checkbox"));
	fireEvent.click(useBrowser());
	await waitFor(() =>
		expect(invoke).toHaveBeenLastCalledWith("task_browser_select_engine", {
			engine: "chrome",
			browserId: "b",
			privateMode: true,
		}),
	);
});
test("failed store launch has actionable feedback without opening a fallback", async () => {
	invoke.mockResolvedValue({ ...ready, profiles: [] });
	show();
	const button = await screen.findByText("去安装扩展");
	invoke.mockRejectedValueOnce(new Error());
	fireEvent.click(button);
	expect(await screen.findByRole("alert")).toHaveTextContent("无法打开 Chrome");
	expect(invoke.mock.calls.filter(([cmd]) => cmd === "task_browser_connect")).toHaveLength(1);
	invoke.mockResolvedValue(ready);
	fireEvent.focus(window);
	await screen.findByText(/工作/);
	expect(screen.queryByRole("alert")).toBeNull();
});
test("a late response cannot restart checks after the dialog closes", async () => {
	let finish!: (value: unknown) => void;
	invoke.mockReturnValueOnce(
		new Promise((resolve) => {
			finish = resolve;
		}),
	);
	show();
	fireEvent.focus(window);
	expect(invoke).toHaveBeenCalledOnce();
	cleanup();
	finish({ ...ready, profiles: [] });
	await Promise.resolve();
	fireEvent.focus(window);
	expect(invoke).toHaveBeenCalledOnce();
});
test("recovers from unavailable service without opening the store", async () => {
	invoke
		.mockResolvedValueOnce({ ...ready, daemonRunning: false, profiles: [] })
		.mockResolvedValueOnce(undefined)
		.mockResolvedValue(ready);
	show();
	fireEvent.click(await screen.findByText("连接浏览器"));
	await screen.findByText(/工作/);
	expect(invoke).toHaveBeenCalledWith("task_browser_connect", { engine: "chrome", openStore: false });
});

test("keyboard dismissal leaves the dialog open and selection is explicit", async () => {
	invoke.mockResolvedValue({ ...ready, profiles: [work, { ...work, id: "b", label: "个人" }] });
	const close = show();
	const picker = await screen.findByRole("button", { name: /Chrome 用户配置/ });
	fireEvent.keyDown(picker, { key: "ArrowDown" });
	const first = await screen.findByRole("option", { name: "工作" });
	fireEvent.keyDown(first, { key: "Escape" });
	expect(close).not.toHaveBeenCalled();
	expect(useBrowser()).toBeDisabled();
	expect(picker).toHaveFocus();
	fireEvent.keyDown(picker, { key: "ArrowDown" });
	fireEvent.keyDown(await screen.findByRole("listbox"), { key: "End" });
	fireEvent.keyDown(screen.getByRole("listbox"), { key: "Enter" });
	expect(picker).toHaveTextContent("个人");
	expect(useBrowser()).toBeEnabled();
	const toggle = screen.getByRole("button", { name: "更多选项" });
	fireEvent.click(toggle);
	fireEvent.click(screen.getByRole("checkbox", { name: "隐私窗口" }));
	fireEvent.click(toggle);
	expect(screen.queryByRole("checkbox")).toBeNull();
	expect(toggle).toHaveTextContent("隐私窗口");
	fireEvent.click(toggle);
	expect(screen.getByRole("checkbox")).toBeChecked();
});
test("a disconnected profile loses its ready state and retry only checks available profiles", async () => {
	invoke
		.mockResolvedValueOnce(ready)
		.mockRejectedValueOnce("browser_disconnected")
		.mockResolvedValue({ ...ready, profiles: [{ ...work, id: "b", label: "个人" }] });
	const close = show();
	await screen.findByText(/工作/);
	fireEvent.click(useBrowser());
	expect(await screen.findByRole("alert")).toHaveTextContent("已断开");
	expect(screen.queryByText(/已就绪/)).toBeNull();
	expect(screen.queryByRole("button", { name: "允许连接" })).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "重试" }));
	await screen.findByRole("button", { name: /Chrome 用户配置/ });
	expect(useBrowser()).toBeDisabled();
	expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
		"task_browser_engines",
		"task_browser_select_engine",
		"task_browser_engines",
	]);
	expect(close).not.toHaveBeenCalled();
});
test("a failed profile lookup cannot masquerade as a missing extension", async () => {
	invoke.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(ready);
	show();
	await screen.findByRole("alert");
	expect(screen.queryByText("去安装扩展")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "重试" }));
	await screen.findByText(/工作/);
	expect(invoke).toHaveBeenCalledTimes(2);
});

test("a saved but offline identity does not preselect a replacement on toolbar launch", async () => {
	invoke.mockResolvedValue({ ...ready, selections: [{ engine: "chrome", id: "offline", privateMode: false }] });
	show();
	await screen.findByRole("button", { name: /Chrome 用户配置/ });
	expect(screen.queryByText(/已就绪/)).toBeNull();
	expect(useBrowser()).toBeDisabled();
	expect(invoke.mock.calls).toEqual([["task_browser_engines"]]);
});

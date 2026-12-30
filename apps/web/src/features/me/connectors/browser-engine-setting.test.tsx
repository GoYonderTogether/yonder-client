// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { BrowserEngineSetting, useBrowserReady } from "./browser-engine-setting.tsx";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/local-files.ts", () => ({
	invokeLocalFiles: invoke,
	onLocalFilesChanged: () => () => {},
	notifyLocalFilesChanged: vi.fn(),
}));
afterEach(() => {
	cleanup();
	invoke.mockReset();
});
const chrome = { engine: "chrome", id: "a" };
const edge = { engine: "edge", id: "b" };
const ready = {
	selected: "builtin",
	cliStatus: "ready",
	daemonRunning: true,
	daemonCompatible: true,
	profiles: [chrome, edge],
};
function Availability() {
	const ready = useBrowserReady(true);
	return <output>{String(ready)}</output>;
}
test("only a live, authorized profile counts; focus refresh retains the last settled value", async () => {
	invoke.mockResolvedValue(ready);
	render(<Availability />);
	await screen.findByText("false");
	invoke.mockResolvedValue({ ...ready, selections: [edge] });
	fireEvent.focus(window);
	await screen.findByText("true");
	invoke.mockResolvedValue({ ...ready, selections: [edge], profiles: [chrome] });
	fireEvent.focus(window);
	expect(screen.getByText("true")).toBeVisible();
	await screen.findByText("false");
});
test("two independent browser permissions can be enabled and one revoked", async () => {
	invoke.mockResolvedValue({ ...ready, selections: [chrome, edge] });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	const chromeSwitch = await screen.findByRole("switch", { name: "Chrome" });
	await waitFor(() => expect(chromeSwitch).toBeChecked());
	expect(screen.getByRole("switch", { name: "Edge" })).toBeChecked();
	fireEvent.click(chromeSwitch);
	expect(invoke).toHaveBeenCalledWith("task_browser_select_engine", { engine: "chrome", disconnect: true });
});
test("one explicit browser switch can approve a sole profile without a second prompt", async () => {
	invoke.mockResolvedValue(ready);
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	const chromeSwitch = await screen.findByRole("switch", { name: "Chrome" });
	await waitFor(() => expect(chromeSwitch).toBeEnabled());
	fireEvent.click(chromeSwitch);
	await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
	expect(invoke.mock.calls.slice(0, 2)).toEqual([["task_browser_engines"], ["task_browser_engines"]]);
	expect(invoke).toHaveBeenCalledWith("task_browser_select_engine", {
		engine: "chrome",
		browserId: "a",
		privateMode: false,
	});
	expect(screen.queryByRole("dialog")).toBeNull();
});

async function enableChrome() {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	const toggle = await screen.findByRole("switch", { name: "Chrome" });
	await waitFor(() => expect(toggle).toBeEnabled());
	fireEvent.click(toggle);
}
const pending = { ...ready, profiles: [edge] };
const selections = () => invoke.mock.calls.filter(([name]) => name === "task_browser_select_engine");
test("a browser switch starts the service once, then uses the only normal profile and closes", async () => {
	const stopped = { ...ready, daemonRunning: false, profiles: [] };
	invoke
		.mockResolvedValueOnce(stopped)
		.mockResolvedValueOnce(stopped)
		.mockResolvedValueOnce(undefined)
		.mockResolvedValue(ready);
	await enableChrome();
	await waitFor(() =>
		expect(selections()).toEqual([
			["task_browser_select_engine", { engine: "chrome", browserId: "a", privateMode: false }],
		]),
	);
	expect(invoke.mock.calls.filter(([name]) => name === "task_browser_connect")).toEqual([
		["task_browser_connect", { engine: "chrome", openStore: false }],
	]);
	expect(screen.queryByRole("dialog")).toBeNull();
});
test("installation resumes the explicit switch only for the requested engine", async () => {
	invoke.mockResolvedValue(pending);
	await enableChrome();
	fireEvent.click(await screen.findByText("去安装扩展"));
	await screen.findByText("重新打开商店");
	expect(selections()).toEqual([]);
	invoke.mockResolvedValue(ready);
	fireEvent.focus(window);
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(selections()).toEqual([
		["task_browser_select_engine", { engine: "chrome", browserId: "a", privateMode: false }],
	]);
});
test("several profiles require an explicit choice without a second confirmation", async () => {
	invoke.mockResolvedValue({
		...ready,
		profiles: [
			{ ...chrome, label: "工作" },
			{ ...chrome, id: "c", label: "个人" },
		],
	});
	await enableChrome();
	const choice = await screen.findByRole("button", { name: "个人" });
	expect(selections()).toEqual([]);
	expect(screen.queryByText("更多选项")).toBeNull();
	fireEvent.click(choice);
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(selections()).toEqual([
		["task_browser_select_engine", { engine: "chrome", browserId: "c", privateMode: false }],
	]);
});
test("an existing private or replaced profile never inherits the initial switch", async () => {
	invoke.mockResolvedValueOnce(pending).mockResolvedValue({
		...ready,
		profiles: [{ ...chrome, label: "工作" }],
		selections: [{ engine: "chrome", id: "gone", privateMode: true }],
	});
	await enableChrome();
	await screen.findByRole("button", { name: "工作" });
	expect(selections()).toEqual([]);
});
test("dismissal cancels a pending lookup even when it returns a match", async () => {
	let finish!: (value: unknown) => void;
	invoke.mockResolvedValueOnce(pending).mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				finish = resolve;
			}),
	);
	await enableChrome();
	fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "关闭" }));
	finish(ready);
	await Promise.resolve();
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(selections()).toEqual([]);
});

test("retry never silently moves the switch to a different browser identity", async () => {
	invoke
		.mockResolvedValueOnce(pending)
		.mockResolvedValueOnce(ready)
		.mockRejectedValueOnce("browser_disconnected")
		.mockResolvedValue({ ...ready, profiles: [{ ...chrome, id: "new", label: "个人" }] });
	await enableChrome();
	await screen.findByRole("alert");
	fireEvent.click(screen.getByRole("button", { name: "重试" }));
	await screen.findByRole("button", { name: "个人" });
	expect(selections()).toEqual([
		["task_browser_select_engine", { engine: "chrome", browserId: "a", privateMode: false }],
	]);
});

test("cold start keeps an offline permission revocable without transferring it to another profile", async () => {
	const saved = { ...ready, selections: [{ ...chrome, privateMode: false }] };
	invoke.mockResolvedValue({
		...saved,
		profiles: [
			{ ...chrome, id: "new" },
			{ ...edge, id: chrome.id },
		],
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
			<Availability />
		</I18nextProvider>,
	);
	await screen.findByText("false");
	await screen.findByText(/Chrome 用户配置已断开/);
	const toggle = screen.getByRole("switch", { name: /^Chrome/ });
	expect(toggle).toBeChecked();
	expect(screen.getByRole("switch", { name: "Edge" })).not.toBeChecked();
	invoke.mockResolvedValue({ ...saved, profiles: [chrome, { ...edge, id: chrome.id }] });
	fireEvent.focus(window);
	await waitFor(() => expect(invoke).toHaveBeenCalledTimes(4));
	expect(screen.getByText("false")).toBeVisible();
	invoke.mockResolvedValue(saved);
	fireEvent.focus(window);
	await screen.findByText("true");
	expect(screen.queryByText(/Chrome 用户配置已断开/)).toBeNull();
	expect(selections()).toEqual([]);
	fireEvent.click(toggle);
	expect(selections()).toEqual([["task_browser_select_engine", { engine: "chrome", disconnect: true }]]);
});

test.each([
	["incompatibleEngines", "更新扩展"],
	["unavailableEngines", "重新连接"],
])("one healthy profile plus %s still requires a choice", async (key, action) => {
	invoke.mockResolvedValue({ ...ready, profiles: [{ ...chrome, label: "工作" }], [key]: ["chrome"] });
	await enableChrome();
	const dialog = within(await screen.findByRole("dialog"));
	await dialog.findByRole("button", { name: action });
	expect(selections()).toEqual([]);
	fireEvent.click(dialog.getByRole("button", { name: "工作" }));
	await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	expect(selections()).toEqual([
		["task_browser_select_engine", { engine: "chrome", browserId: "a", privateMode: false }],
	]);
});
test("shows the actual profile label and lets the user switch without revoking it", async () => {
	invoke.mockResolvedValue({ ...ready, profiles: [{ ...chrome, label: "工作" }], selections: [chrome] });
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	fireEvent.click(await screen.findByText("工作"));
	fireEvent.click(await screen.findByRole("button", { name: "在其他配置中安装" }));
	await waitFor(() =>
		expect(invoke).toHaveBeenCalledWith("task_browser_connect", {
			engine: "chrome",
			openStore: true,
			anotherProfile: true,
		}),
	);
	expect(selections()).toEqual([]);
});
test("a fresh probe cannot silently replace a visible profile or open the store", async () => {
	invoke
		.mockResolvedValueOnce({ ...ready, profiles: [{ ...chrome, label: "旧" }] })
		.mockResolvedValue({ ...ready, profiles: [{ ...chrome, id: "b", label: "新" }] });
	await enableChrome();
	await screen.findByRole("button", { name: "新" });
	expect(selections()).toEqual([]);
	expect(invoke.mock.calls.every(([cmd]) => cmd === "task_browser_engines")).toBe(true);
});
test("a reconnect waits for extension registration before offering installation", async () => {
	invoke.mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValue(ready);
	await enableChrome();
	expect(screen.queryByText("去安装扩展")).toBeNull();
	await waitFor(() => expect(selections()).toHaveLength(1));
	expect(screen.queryByRole("dialog")).toBeNull();
	expect(invoke.mock.calls.some(([cmd]) => cmd === "task_browser_connect")).toBe(false);
});
test.each(["incompatibleEngines", "unavailableEngines"])(
	"an old %s warning cannot redirect a recovered browser to the store",
	async (key) => {
		invoke.mockResolvedValueOnce({ ...pending, [key]: ["chrome"] }).mockResolvedValue(ready);
		await enableChrome();
		await waitFor(() => expect(selections()).toHaveLength(1));
		expect(invoke.mock.calls.map(([name]) => name)).toEqual([
			"task_browser_engines",
			"task_browser_engines",
			"task_browser_select_engine",
		]);
		expect(screen.queryByRole("dialog")).toBeNull();
	},
);
test("hides uninstalled Chrome and warns when only outdated Edge is installed", async () => {
	invoke.mockResolvedValue({
		selected: "builtin",
		cliStatus: "ready",
		daemonRunning: false,
		daemonCompatible: null,
		profiles: [],
		installedBrowsers: [
			{ engine: "edge", name: "Edge", version: "85.0.564.67", compatible: false, reason: "browser_outdated" },
		],
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	await screen.findByText("Edge");
	expect(screen.queryByText("Chrome")).toBeNull();
	expect(screen.getByText("当前版本过旧（85.0.564.67），请先升级 Edge 后再安装扩展。")).toBeVisible();
	expect(screen.queryByRole("switch", { name: "Edge" })).toBeNull();
});
test("shows a clear message when no compatible Chrome or Edge browser is detected", async () => {
	invoke.mockResolvedValue({
		selected: "builtin",
		cliStatus: "ready",
		daemonRunning: false,
		daemonCompatible: null,
		profiles: [],
		installedBrowsers: [],
	});
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
	await screen.findByText("未检测到可用的浏览器");
	expect(screen.queryByRole("switch")).toBeNull();
});

function showBrowserSettings() {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<BrowserEngineSetting />
		</I18nextProvider>,
	);
}
test("an outdated saved browser can still be revoked", async () => {
	invoke.mockResolvedValue({
		...ready,
		selections: [edge],
		profiles: [],
		installedBrowsers: [{ engine: "edge", name: "Edge", version: "85", compatible: false }],
	});
	showBrowserSettings();
	expect(await screen.findByRole("link", { name: "升级 Edge" })).toHaveAttribute(
		"href",
		"https://www.microsoft.com/edge/download",
	);
	const toggle = screen.getByRole("switch", { name: "Edge" });
	expect(toggle).toBeChecked();
	fireEvent.click(toggle);
	expect(selections()).toEqual([["task_browser_select_engine", { engine: "edge", disconnect: true }]]);
});
test("a startup failure offers retry instead of downloads and recovers", async () => {
	invoke
		.mockResolvedValueOnce({
			...ready,
			cliStatus: "start_failed",
			daemonRunning: false,
			profiles: [],
			installedBrowsers: [],
		})
		.mockResolvedValue(ready);
	showBrowserSettings();
	await screen.findByText(/浏览器服务启动失败/);
	expect(screen.queryByRole("link")).toBeNull();
	fireEvent.click(screen.getByText("重试"));
	await screen.findByRole("switch", { name: "Chrome" });
	expect(selections()).toEqual([]);
});
test("a different Chromium browser uses its own name and requires explicit approval", async () => {
	const brave = { engine: "chrome", browserName: "Brave", id: "Brave:123", label: "个人" };
	invoke.mockResolvedValue({ ...ready, profiles: [brave], installedBrowsers: [] });
	showBrowserSettings();
	fireEvent.click(await screen.findByRole("switch", { name: "Brave" }));
	const dialog = within(await screen.findByRole("dialog"));
	expect(await screen.findByRole("dialog", { name: "连接 Brave" })).toBeVisible();
	expect(selections()).toEqual([]);
	expect(dialog.queryByText("在其他配置中安装")).toBeNull();
	fireEvent.click(dialog.getByRole("button", { name: "个人" }));
	expect(selections()).toEqual([
		["task_browser_select_engine", { engine: "chrome", browserId: brave.id, privateMode: false }],
	]);
});
test("multiple browsers on the same channel identify matching profile names", async () => {
	invoke.mockResolvedValue({
		...ready,
		profiles: [
			{ ...chrome, browserName: "Chrome", label: "工作" },
			{ ...chrome, browserName: "Brave", id: "Brave:q", label: "工作" },
		],
	});
	showBrowserSettings();
	fireEvent.click(await screen.findByRole("switch", { name: "Chrome / Brave" }));
	await screen.findByRole("button", { name: "Chrome · 工作" });
	await screen.findByRole("button", { name: "Brave · 工作" });
	expect(selections()).toEqual([]);
});
test("a profile that disappears never redirects to the Chrome store", async () => {
	invoke
		.mockResolvedValueOnce({ ...ready, profiles: [{ ...chrome, browserName: "Brave", id: "Brave:abc" }] })
		.mockResolvedValue({ ...ready, profiles: [] });
	showBrowserSettings();
	fireEvent.click(await screen.findByRole("switch", { name: "Brave" }));
	await screen.findByText(/打开 Brave/);
	expect(screen.queryByText("去安装扩展")).toBeNull();
	expect(selections()).toEqual([]);
});
test("a browser service error during connection has an actionable message", async () => {
	const stopped = { ...ready, daemonRunning: false, profiles: [] };
	invoke.mockResolvedValueOnce(stopped).mockResolvedValueOnce(stopped).mockRejectedValueOnce("browser_start_failed");
	await enableChrome();
	expect(await screen.findByRole("alert")).toHaveTextContent("浏览器服务启动失败");
	expect(screen.queryByText("去安装扩展")).toBeNull();
	expect(selections()).toEqual([]);
});
test("service failure does not hide the old Edge upgrade or a saved Brave permission", async () => {
	invoke.mockResolvedValue({
		...ready,
		cliStatus: "start_failed",
		daemonRunning: false,
		selections: [{ engine: "chrome", id: "Brave:abcd0123" }],
		profiles: [],
		installedBrowsers: [{ engine: "edge", name: "Edge", version: "85", compatible: false }],
	});
	showBrowserSettings();
	await screen.findByText(/浏览器服务启动失败/);
	expect(screen.getByRole("link", { name: "升级 Edge" })).toBeVisible();
	expect(screen.getByRole("switch", { name: "Brave" })).toBeChecked();
	expect(screen.queryByRole("switch", { name: "Chrome" })).toBeNull();
});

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
	const chromeSwitch = screen.getByRole("switch", { name: "Chrome" });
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
	const chromeSwitch = screen.getByRole("switch", { name: "Chrome" });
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
	const toggle = screen.getByRole("switch", { name: "Chrome" });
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

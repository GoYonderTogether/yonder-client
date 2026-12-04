// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ConnectorInstance, DeviceSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envSetup } from "../lib/env.mock.ts";
import { renderSystemAuthorization } from "./system-authorization.tsx";

vi.mock("../lib/env.ts", async () => (await import("../lib/env.mock.ts")).envModule());

const world = vi.hoisted(() => ({
	desktop: true,
	mac: false,
	connections: undefined as { items: unknown[] } | undefined,
	microphone: "default",
	screenRecording: "off",
	accessibility: "off",
	notification: "default",
}));
const native = vi.hoisted(() => ({
	macStatus: vi.fn(),
	openSettings: vi.fn(),
	requestMicrophone: vi.fn(),
	requestDesktop: vi.fn(),
	openDisk: vi.fn(),
	notificationStatus: vi.fn(),
	requestNotification: vi.fn(),
	listen: vi.fn(),
}));

vi.mock("@yonder/ui-data", () => ({
	useConnectors: () => ({ data: world.connections, isError: false }),
}));
vi.mock("../lib/platform.ts", () => ({ isDesktopShell: () => world.desktop }));
vi.mock("../lib/contact-window.ts", () => ({ isContactWindow: () => false }));
vi.mock("../lib/mac-permissions.ts", () => ({
	supportsMacPermissions: () => world.mac,
	macPermissionStatus: native.macStatus,
	openMacPermissionSettings: native.openSettings,
	requestMacMicrophone: native.requestMicrophone,
	requestMacDesktopPermission: native.requestDesktop,
	openMacDiskAccessSettings: native.openDisk,
}));
vi.mock("../lib/native-notifications.ts", () => ({
	nativeNotificationPermission: native.notificationStatus,
	requestNativeNotificationPermission: native.requestNotification,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ listen: native.listen }) }));

const device = (platform: DeviceSummary["platform"], overrides: Partial<DeviceSummary> = {}) =>
	({ id: "dev_a", name: "This computer", platform, status: "online", current: true, ...overrides }) as DeviceSummary;

const terminalOn = {
	id: "con_a",
	deviceId: "dev_a",
	connectorId: "computer-control",
	scope: "device",
	revision: 1,
	capabilities: { fileTools: true, terminal: true, desktop: false, browser: false },
} as unknown as ConnectorInstance;

beforeEach(() => {
	envSetup.reset();
	world.desktop = true;
	world.mac = false;
	world.connections = { items: [terminalOn] };
	native.macStatus.mockImplementation(async () => ({
		microphone: world.microphone,
		screenRecording: world.screenRecording,
		accessibility: world.accessibility,
	}));
	native.notificationStatus.mockImplementation(async () => world.notification);
	native.listen.mockImplementation(async () => () => undefined);
});

afterEach(() => {
	cleanup();
	for (const mock of Object.values(native)) mock.mockReset();
	world.microphone = "default";
	world.screenRecording = "off";
	world.accessibility = "off";
	world.notification = "default";
});

async function open(target: DeviceSummary) {
	render(<I18nextProvider i18n={createI18n("zh-CN")}>{renderSystemAuthorization(target)}</I18nextProvider>);
	fireEvent.click(screen.getByRole("button", { name: "系统授权与环境" }));
	const dialog = await screen.findByRole("dialog", { name: "系统授权与环境" });
	await waitFor(() => expect(envSetup.status).toHaveBeenCalled());
	return dialog;
}

test("the form is on every desktop platform and only for this device", () => {
	for (const platform of ["macos", "windows", "linux"] as const) {
		const view = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>{renderSystemAuthorization(device(platform))}</I18nextProvider>,
		);
		expect(screen.getByRole("button", { name: "系统授权与环境" })).toBeInTheDocument();
		view.unmount();
	}
	expect(renderSystemAuthorization(device("windows", { current: false }))).toBeNull();
	expect(renderSystemAuthorization(device("web"))).toBeNull();
	expect(renderSystemAuthorization(device("android"))).toBeNull();
	world.desktop = false;
	expect(renderSystemAuthorization(device("windows"))).toBeNull();
});

test("the form is named in English too", async () => {
	render(<I18nextProvider i18n={createI18n("en")}>{renderSystemAuthorization(device("windows"))}</I18nextProvider>);
	fireEvent.click(screen.getByRole("button", { name: "System access and environment" }));
	const dialog = await screen.findByRole("dialog", { name: "System access and environment" });
	expect(
		await within(dialog).findByText("On. Bot runs commands on this computer as your system account."),
	).toBeVisible();
});

test("Windows and Linux have notifications, terminal and environment but no microphone or disk row", async () => {
	const dialog = await open(device("windows"));
	expect(within(dialog).getByText("允许通过系统通知接收新消息提醒")).toBeVisible();
	expect(within(dialog).queryByText(/麦克风/)).toBeNull();
	expect(within(dialog).queryByText(/完全磁盘访问/)).toBeNull();
	expect(within(dialog).getByText(/运行环境/)).toBeVisible();
	expect(native.macStatus).not.toHaveBeenCalled();
});

test("macOS asks only for the selected permission and refreshes authorization when focus returns", async () => {
	world.mac = true;
	const dialog = await open(device("macos"));
	const mac = within(dialog);
	const recording = await mac.findByRole("button", { name: "允许录屏" });
	expect(mac.queryByText("允许通过系统通知接收新消息提醒")).toBeNull();
	expect(native.notificationStatus).not.toHaveBeenCalled();
	expect(native.requestDesktop).not.toHaveBeenCalled();
	fireEvent.click(mac.getByRole("button", { name: "允许麦克风" }));
	await waitFor(() => expect(native.requestMicrophone).toHaveBeenCalledTimes(1));
	await waitFor(() => expect(recording).toBeEnabled());
	fireEvent.click(recording);
	await waitFor(() => expect(native.requestDesktop.mock.calls).toEqual([["screenRecording"]]));
	expect(native.openSettings).not.toHaveBeenCalled();
	expect(mac.queryByText("系统权限已开启")).toBeNull();
	fireEvent.click(await mac.findByRole("button", { name: "打开系统设置" }));
	await waitFor(() => expect(native.openSettings).toHaveBeenCalledWith("screenRecording"));
	await waitFor(() => expect(mac.getByRole("button", { name: "允许辅助功能" })).toBeEnabled());
	fireEvent.click(mac.getByRole("button", { name: "允许辅助功能" }));
	await waitFor(() => expect(native.requestDesktop.mock.calls).toEqual([["screenRecording"], ["accessibility"]]));
	world.accessibility = "granted";
	await act(async () => native.listen.mock.calls[0]?.[1]());
	expect(await mac.findByText("系统权限已开启")).toBeVisible();
});

test("the terminal row is read-only and says what the terminal allows", async () => {
	const dialog = await open(device("windows"));
	expect(within(dialog).getByText("已开启。Bot 以你的系统账号在这台电脑运行命令。")).toBeVisible();
	expect(within(dialog).queryByRole("switch")).toBeNull();
});

test("the terminal row reads off when the grant lacks the terminal, has no grant, or belongs to another device", async () => {
	const off = "已关闭。到「我 > 连接器」打开后，Bot 才能运行命令。";
	world.connections = { items: [{ ...terminalOn, capabilities: { ...terminalOn.capabilities, terminal: false } }] };
	let dialog = await open(device("windows"));
	expect(within(dialog).getByText(off)).toBeVisible();
	cleanup();
	world.connections = { items: [] };
	dialog = await open(device("windows"));
	expect(within(dialog).getByText(off)).toBeVisible();
	cleanup();
	world.connections = { items: [{ ...terminalOn, deviceId: "dev_other" }] };
	dialog = await open(device("windows"));
	expect(within(dialog).getByText(off)).toBeVisible();
});

test("the disk row is macOS only, opens its pane and does not claim a state", async () => {
	world.mac = true;
	const dialog = await open(device("macos"));
	expect(within(dialog).getByText("未知")).toBeVisible();
	expect(within(dialog).queryByText("系统权限已开启")).toBeNull();
	fireEvent.click(within(dialog).getByRole("button", { name: "打开磁盘访问设置" }));
	await waitFor(() => expect(native.openDisk).toHaveBeenCalledTimes(1));
	native.openDisk.mockRejectedValueOnce(new Error("blocked"));
	fireEvent.click(within(dialog).getByRole("button", { name: "打开磁盘访问设置" }));
	expect(await within(dialog).findByRole("alert")).toHaveTextContent("无法打开此权限，请重试。");
});

test("the environment row shows ready", async () => {
	envSetup.current = { state: "ready", components: [{ name: "python", status: "ok" }] };
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("就绪")).toBeVisible();
	expect(within(dialog).queryByRole("button", { name: "修复" })).toBeNull();
});

test("the environment row shows progress while preparing and follows env-changed", async () => {
	envSetup.current = {
		state: "preparing",
		components: [
			{ name: "python", status: "ok" },
			{ name: "node", status: "downloading", progress: 0.5 },
			{ name: "libreoffice", status: "deferred" },
		],
	};
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("准备中 75%")).toBeVisible();
	await waitFor(() => expect(envSetup.changed).toBeDefined());
	envSetup.current = { state: "ready", components: [] };
	await act(async () => envSetup.changed?.());
	expect(await within(dialog).findByText("就绪")).toBeVisible();
});

test("preparing without any measured progress shows no percent", async () => {
	envSetup.current = { state: "preparing", components: [{ name: "node", status: "missing" }] };
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("准备中")).toBeVisible();
});

test("optional components can be installed without repairing the core environment", async () => {
	envSetup.current = { state: "on_demand", components: [{ name: "libreoffice", status: "deferred" }] };
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("其他组件可按需安装")).toBeVisible();
	envSetup.ensure.mockResolvedValueOnce({ state: "preparing", components: [] });
	fireEvent.click(within(dialog).getByRole("button", { name: "安装组件" }));
	await waitFor(() => expect(envSetup.ensure).toHaveBeenCalledExactlyOnceWith());
	expect(envSetup.repair).not.toHaveBeenCalled();
	expect(await within(dialog).findByText("准备中")).toBeVisible();
});

test("needs repair offers one repair for everything and shows the answer", async () => {
	envSetup.current = { state: "needs_repair", components: [{ name: "node", status: "broken" }] };
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("需要修复")).toBeVisible();
	envSetup.repair.mockImplementationOnce(async () => ({ state: "preparing", components: [] }));
	fireEvent.click(within(dialog).getByRole("button", { name: "修复" }));
	await waitFor(() => expect(envSetup.repair).toHaveBeenCalledWith("all"));
	expect(await within(dialog).findByText("准备中")).toBeVisible();
	expect(within(dialog).queryByRole("button", { name: "修复" })).toBeNull();
});

test("a repair that cannot start says so and keeps the button", async () => {
	envSetup.current = { state: "needs_repair", components: [] };
	const dialog = await open(device("windows"));
	envSetup.repair.mockRejectedValueOnce(new Error("busy"));
	fireEvent.click(await within(dialog).findByRole("button", { name: "修复" }));
	expect(await within(dialog).findByRole("alert")).toHaveTextContent("无法开始修复，请重试。");
	expect(within(dialog).getByRole("button", { name: "修复" })).toBeEnabled();
});

test("an unsupported system and a missing command are said plainly", async () => {
	envSetup.current = { state: "unavailable", components: [] };
	let dialog = await open(device("linux"));
	expect(await within(dialog).findByText("这台电脑的系统暂不支持")).toBeVisible();
	cleanup();
	envSetup.status.mockRejectedValueOnce(new Error("unknown command"));
	dialog = await open(device("linux"));
	expect(await within(dialog).findByText("无法读取状态")).toBeVisible();
});

test("an answer without a state is not shown as a state", async () => {
	envSetup.status.mockResolvedValueOnce(null as never);
	const dialog = await open(device("windows"));
	expect(await within(dialog).findByText("无法读取状态")).toBeVisible();
});

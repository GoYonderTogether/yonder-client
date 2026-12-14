// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DeviceSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { renderSystemAuthorization } from "./system-authorization.tsx";

const world = vi.hoisted(() => ({
	desktop: true,
	mac: false,
	microphone: "default",
	screenRecording: "off",
	accessibility: "off",
	diskAccess: undefined as string | undefined,
	notification: "default",
}));
const native = vi.hoisted(() => ({
	macStatus: vi.fn(),
	openSettings: vi.fn(),
	requestMicrophone: vi.fn(),
	requestDesktop: vi.fn(),
	openDisk: vi.fn(),
	notificationStatus: vi.fn(),
	openNotification: vi.fn(),
	requestNotification: vi.fn(),
	listen: vi.fn(),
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
	openNativeNotificationSettings: native.openNotification,
	requestNativeNotificationPermission: native.requestNotification,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ listen: native.listen }) }));

const device = (platform: DeviceSummary["platform"], overrides: Partial<DeviceSummary> = {}) =>
	({ id: "dev_a", name: "This computer", platform, status: "online", current: true, ...overrides }) as DeviceSummary;

beforeEach(() => {
	Object.assign(world, {
		desktop: true,
		mac: false,
		microphone: "default",
		screenRecording: "off",
		accessibility: "off",
		diskAccess: undefined,
		notification: "default",
	});
	native.macStatus.mockImplementation(async () => ({
		microphone: world.microphone,
		screenRecording: world.screenRecording,
		accessibility: world.accessibility,
		diskAccess: world.diskAccess,
	}));
	native.notificationStatus.mockImplementation(async () => world.notification);
	native.listen.mockImplementation(async () => () => undefined);
});

afterEach(() => {
	cleanup();
	for (const mock of Object.values(native)) mock.mockReset();
});

async function open(platform: DeviceSummary["platform"], locale: "zh-CN" | "en" = "zh-CN") {
	const title = locale === "en" ? "System permissions" : "系统授权";
	render(<I18nextProvider i18n={createI18n(locale)}>{renderSystemAuthorization(device(platform))}</I18nextProvider>);
	fireEvent.click(screen.getByRole("button", { name: title }));
	return within(await screen.findByRole("dialog", { name: title }));
}

test("the form is on every desktop platform and only for this device", () => {
	for (const platform of ["macos", "windows", "linux"] as const) {
		const view = render(
			<I18nextProvider i18n={createI18n("zh-CN")}>{renderSystemAuthorization(device(platform))}</I18nextProvider>,
		);
		expect(screen.getByRole("button", { name: "系统授权" })).toBeInTheDocument();
		view.unmount();
	}
	expect(renderSystemAuthorization(device("windows", { current: false }))).toBeNull();
	expect(renderSystemAuthorization(device("web"))).toBeNull();
	expect(renderSystemAuthorization(device("android"))).toBeNull();
	world.desktop = false;
	expect(renderSystemAuthorization(device("windows"))).toBeNull();
});

test("the non-Mac form shows only the notification permission, with English labels", async () => {
	const dialog = await open("windows", "en");
	const row = within(dialog.getByRole("group", { name: "Notifications for new messages" }));
	expect(dialog.getAllByRole("group")).toHaveLength(1);
	expect(await row.findByText("Not enabled")).toBeVisible();
	fireEvent.click(row.getByRole("button", { name: "Enable permission" }));
	await waitFor(() => expect(native.requestNotification).toHaveBeenCalledTimes(1));
	expect(native.macStatus).not.toHaveBeenCalled();
});

test("macOS permission states share the same button labels and only act on the selected permission", async () => {
	Object.assign(world, { mac: true, microphone: "granted", diskAccess: "off" });
	const dialog = await open("macos");
	const row = (name: RegExp) => within(dialog.getByRole("group", { name }));
	const microphone = row(/麦克风/);
	const recording = row(/录屏/);
	const accessibility = row(/辅助功能/);
	const disk = row(/完全磁盘访问/);
	expect(dialog.getAllByRole("group")).toHaveLength(4);
	expect(native.notificationStatus).not.toHaveBeenCalled();
	expect(native.requestDesktop).not.toHaveBeenCalled();
	expect(await microphone.findByText("已开启")).toBeVisible();
	expect(microphone.getByRole("button", { name: "打开设置" })).toHaveClass("bg-[var(--color-bg-subtle)]");
	expect(disk.getByText("未开启")).toBeVisible();
	expect(disk.getByRole("button", { name: "开启权限" })).toHaveClass("bg-[var(--color-accent)]");

	const enableRecording = recording.getByRole("button", { name: "开启权限" });
	fireEvent.click(enableRecording);
	await waitFor(() => expect(native.requestDesktop.mock.calls).toEqual([["screenRecording"]]));
	await waitFor(() => expect(enableRecording).toBeEnabled());
	fireEvent.click(enableRecording);
	await waitFor(() => expect(native.openSettings).toHaveBeenCalledWith("screenRecording"));
	await waitFor(() => expect(disk.getByRole("button", { name: "开启权限" })).toBeEnabled());
	fireEvent.click(disk.getByRole("button", { name: "开启权限" }));
	await waitFor(() => expect(native.openDisk).toHaveBeenCalledTimes(1));
	expect(native.requestMicrophone).not.toHaveBeenCalled();
	expect(accessibility.getByRole("button", { name: "开启权限" })).toBeVisible();

	Object.assign(world, { microphone: "denied", screenRecording: "granted", diskAccess: "granted" });
	await act(async () => native.listen.mock.calls[0]?.[1]());
	expect(await disk.findByText("已开启")).toBeVisible();
	expect(disk.getByRole("button", { name: "打开设置" })).toHaveClass("bg-[var(--color-bg-subtle)]");
	expect(recording.getByRole("button", { name: "打开设置" })).toBeVisible();
	fireEvent.click(microphone.getByRole("button", { name: "开启权限" }));
	await waitFor(() => expect(native.openSettings).toHaveBeenLastCalledWith("microphone"));
	expect(native.requestMicrophone).not.toHaveBeenCalled();
});

test("an older shell without a disk status shows a neutral link to its settings", async () => {
	world.mac = true;
	const dialog = await open("macos");
	const disk = within(dialog.getByRole("group", { name: /完全磁盘访问/ }));
	expect(await disk.findByText("无法读取状态")).toBeVisible();
	native.openDisk.mockRejectedValueOnce(new Error("blocked"));
	fireEvent.click(disk.getByRole("button", { name: "打开设置" }));
	expect(await dialog.findByRole("alert")).toHaveTextContent("无法打开此权限，请重试。");
});

test("Windows notification controls open Windows settings when status is unknown", async () => {
	world.notification = "unknown";
	native.openNotification.mockResolvedValue(true);
	const dialog = await open("windows", "en");
	const row = within(dialog.getByRole("group", { name: "Notifications for new messages" }));
	fireEvent.click(await row.findByRole("button", { name: /Open settings/i }));
	await waitFor(() => expect(native.openNotification).toHaveBeenCalledOnce());
	expect(native.openSettings).not.toHaveBeenCalled();
});

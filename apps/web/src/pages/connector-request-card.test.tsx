// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ConnectorRequestDevice, ConnectorRequestView } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";

const dismiss = vi.hoisted(() => vi.fn());
vi.mock("../features/shared/notice.tsx", () => ({ useDismissAppNotice: () => dismiss }));
const state = vi.hoisted(() => ({
	request: null as unknown,
	localDevice: null as string | null,
	devices: { items: [] as ConnectorRequestDevice[] },
	devicesError: false,
	presence: {
		data: { items: [] as { id: string; name: string; status: "online" | "offline" }[], snapshotUnavailable: false },
		isPending: false,
		isError: false,
		isPaused: false,
	},
	confirmError: null as Error | null,
	confirm: vi.fn(),
	cancel: vi.fn(),
	resume: vi.fn(),
	refetch: vi.fn(),
	refreshDevices: vi.fn(),
}));
vi.mock("../lib/local-files.ts", () => ({
	localFilesSupported: () => !!state.localDevice,
	useLocalFilesContext: () => (state.localDevice ? { deviceId: state.localDevice } : null),
}));
vi.mock("@yonder/ui-data", async (original) => {
	const actual = await original<typeof import("@yonder/ui-data")>();
	return {
		...actual,
		useDevices: () => ({ ...state.presence, refetch: state.refreshDevices }),
		useConnectorRequest: () => ({ data: state.request, isPending: false, refetch: state.refetch }),
		useConnectorRequestDevices: () => ({
			data: state.devices,
			isError: state.devicesError,
			isPending: false,
			refetch: state.refreshDevices,
		}),
		useConnectorRequestActions: () => ({
			confirm: { mutate: state.confirm, isPending: false, error: state.confirmError },
			cancel: { mutate: state.cancel, isPending: false, error: null },
			resume: { mutate: state.resume, isPending: false, error: null },
		}),
	};
});

import { ApiError } from "@yonder/ui-data";
import { ConnectorRequestCard } from "./connector-request-card.tsx";

function view(overrides: Partial<ConnectorRequestView> = {}): ConnectorRequestView {
	return {
		id: "request",
		connectorIds: ["local-files"],
		reason: "Need to read the quarterly notes",
		state: "pending",
		deviceId: null,
		deviceName: null,
		connectionIds: [],
		failure: null,
		...overrides,
	};
}
function expectVisibleText(text: string, selector: string) {
	expect(screen.getByText((_, el) => Boolean(el?.matches(selector) && el.textContent === text))).toBeVisible();
}

function show(locale: "en" | "zh-CN" = "en") {
	return render(
		<I18nextProvider i18n={createI18n(locale)}>
			<ConnectorRequestCard id="request" />
		</I18nextProvider>,
	);
}

const mac: ConnectorRequestDevice = {
	id: "dev_mac",
	name: "MacBook Pro",
	platform: "macos",
	online: true,
	supported: true,
};
const pc: ConnectorRequestDevice = {
	id: "dev_pc",
	name: "Studio PC",
	platform: "windows",
	online: true,
	supported: true,
};
beforeEach(() => {
	state.request = view();
	state.localDevice = null;
	state.devicesError = false;
	state.presence = {
		data: { items: [{ ...mac, status: "online" }], snapshotUnavailable: false },
		isPending: false,
		isError: false,
		isPaused: false,
	};
	state.confirmError = null;
	state.devices = { items: [mac] };
	vi.resetAllMocks();
});

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: string) => screen.queryByRole("button", { name });
const selectDevice = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

test("a single known device shows the reason and full scope, then authorizes that device explicitly", () => {
	state.request = view({
		connectorIds: ["local-files", "computer-control"],
		reason: "Need to read the quarterly notes. Then combine them in one file.",
	});
	show();
	expectVisibleText("Allow reading and modifying files on MacBook Pro?", ".interaction-card-title");
	expect(screen.getByText(/Need to read the quarterly notes.*recoverably delete.*until you revoke it/)).toBeVisible();
	expect(screen.queryByText(/Then combine them/)).toBeNull();
	click("Allow");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{ id: "request", deviceId: mac.id, connectorIds: ["local-files", "computer-control"] },
		expect.anything(),
	);
});

test("choosing among several devices only stages consent; the user must still allow the named device", () => {
	state.devices.items.push(pc, { ...mac, id: "offline", name: "Offline Mac", online: false });
	show();
	expect(screen.getByText("Choose a device")).toBeVisible();
	expect(screen.queryByRole("radio", { name: "Offline Mac" })).toBeNull();
	expect(choose("Allow")).toBeNull();
	selectDevice(pc.name);
	expect(state.confirm).not.toHaveBeenCalled();
	expect(screen.getByRole("radio", { name: pc.name })).toBeChecked();
	expect(screen.getByRole("radio", { name: mac.name })).not.toBeChecked();
	expectVisibleText("Allow reading files on Studio PC?", ".interaction-card-title");
	click("Allow");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{ id: "request", connectorIds: ["local-files"], deviceId: pc.id },
		expect.anything(),
	);
});

test("a device hint starts with that device; switching does not dispatch a grant", () => {
	state.devices.items.push(pc);
	state.request = view({ deviceHintId: pc.id });
	show();
	expectVisibleText("Allow reading files on Studio PC?", ".interaction-card-title");
	click("Switch device");
	expect(screen.getByRole("radio", { name: pc.name })).toBeChecked();
	const selected = screen.getByRole("radio", { name: pc.name });
	expect(selected).toHaveFocus();
	expect(selected.closest("[data-list-row]")?.querySelector("[data-device-reference]")).toHaveTextContent(pc.name);
	expect(screen.getByRole("radio", { name: mac.name })).toHaveAttribute("name", selected.getAttribute("name"));
	selectDevice(mac.name);
	expect(state.confirm).not.toHaveBeenCalled();
	expectVisibleText("Allow reading files on MacBook Pro?", ".interaction-card-title");
});

test("the pending card can be declined without granting anything", () => {
	show();
	click("Don't allow");
	expect(state.cancel).toHaveBeenCalledExactlyOnceWith("request");
	expect(state.confirm).not.toHaveBeenCalled();
});

test.each([
	{ connectorIds: undefined },
	{ connectorIds: [] },
	{ connectorIds: ["unknown"] },
	{ connectorIds: [["local-files"]] },
])("offers a local retry for undisplayable connector scopes %j", ({ connectorIds }) => {
	state.request = { ...view(), connectorId: "local-files", connectorIds };
	show();
	expect(screen.getByRole("alert")).toBeVisible();
	expect(choose("Allow")).toBeNull();
	click("Try again");
	expect(state.refetch).toHaveBeenCalledOnce();
	expect(state.confirm).not.toHaveBeenCalled();
});

test("an offline response reloads eligible devices before another consent", () => {
	state.confirm.mockImplementation((_body, options) => {
		options?.onError(new ApiError({ code: "device_offline", status: 409, message: "device_offline" }));
	});
	show();
	click("Allow");
	expect(state.refreshDevices).toHaveBeenCalledOnce();
	expect(choose("Allow")).toBeNull();
	expect(screen.getByRole("radio", { name: mac.name })).toBeVisible();
});

test("dispatched uses an accessible spinner and cannot be allowed again", () => {
	state.request = view({ state: "dispatched", deviceId: mac.id, deviceName: mac.name });
	show();
	expect(screen.getByRole("status", { name: "Waiting for the device" })).toBeVisible();
	expectVisibleText("Allow reading files on MacBook Pro?", ".interaction-card-title");
	expect(choose("Allow")).toBeNull();
	click("Cancel");
	expect(state.cancel).toHaveBeenCalledExactlyOnceWith("request");
});

test.each(["pending", "started", undefined] as const)(
	"a granted permission stays compact (%s continuation)",
	(continuation) => {
		state.request = view({ state: "granted", ...(continuation ? { continuation } : {}) });
		show();
		expect(screen.getByText("Allowed")).toBeVisible();
		expect(screen.queryByRole("button")).toBeNull();
	},
);

test("a recoverable continuation failure continues the task without granting again", () => {
	state.request = view({ state: "granted", continuation: "failed" });
	dismiss.mockClear();
	show();
	expect(dismiss).toHaveBeenCalledWith("connector-continuation:request");
	expect(screen.getByText("Allowed")).toBeVisible();
	expect(screen.getByRole("group", { name: "Task could not resume" })).toHaveClass("interaction-card-fault");
	click("Continue task");
	expect(state.resume).toHaveBeenCalledExactlyOnceWith("request");
	expect(state.confirm).not.toHaveBeenCalled();
});

test.each(["expired", "failed"] as const)(
	"%s requests require explicitly allowing the named device again",
	(status) => {
		state.request = view({
			state: status,
			deviceId: mac.id,
			failure: status === "failed" ? "permission_denied" : null,
		});
		show();
		if (status === "failed") expect(screen.getByRole("alert")).toHaveTextContent("Access was denied");
		click("Allow again");
		expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
			{ id: "request", connectorIds: ["local-files"], deviceId: mac.id },
			expect.anything(),
		);
	},
);

test("request_changed refreshes the card instead of reapplying old consent", () => {
	state.confirm.mockImplementation((_body, options) => {
		options?.onError(new ApiError({ code: "request_changed", status: 409, message: "request_changed" }));
	});
	show();
	click("Allow");
	expect(state.refetch).toHaveBeenCalledOnce();
	expect(state.confirm).toHaveBeenCalledOnce();
});

test("cancelled is final", () => {
	state.request = view({ state: "cancelled" });
	show();
	expect(screen.getByText("Cancelled")).toBeVisible();
	expect(screen.queryByRole("button")).toBeNull();
});

test("a failed refresh cannot authorize a previously cached device", () => {
	state.devicesError = true;
	show();
	expect(choose("Allow")).toBeNull();
	click("Try again");
	expect(state.refreshDevices).toHaveBeenCalledOnce();
	expect(state.confirm).not.toHaveBeenCalled();
});

test("a permanent continuation failure explains why the granted task cannot restart", () => {
	state.request = view({ state: "granted", continuation: "failed", continuationFailure: "grant_changed" });
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Device permissions changed");
	expect(screen.queryByRole("button")).toBeNull();
});

test("a released folder request identifies the target Mac but never offers approval elsewhere", () => {
	state.request = view({ selectFolder: true, deviceHintId: mac.id, dispatchSeq: 1 });
	state.localDevice = pc.id;
	show();
	expectVisibleText("Open this card in Yonder on MacBook Pro.", ".interaction-card-status");
	expect(choose("Choose folder")).not.toBeInTheDocument();
	expect(choose("Allow")).not.toBeInTheDocument();
	expect(state.confirm).not.toHaveBeenCalled();
});

test.each(["pending", "dispatched"] as const)(
	"a %s folder picker cannot be denied or cancelled from another device",
	(status) => {
		state.request = view({
			selectFolder: true,
			deviceHintId: mac.id,
			deviceId: status === "dispatched" ? mac.id : null,
			deviceName: mac.name,
			state: status,
		});
		show();
		expect(choose("Don't allow")).toBeNull();
		expect(choose("Cancel")).toBeNull();
		expect(choose("Choose folder")).toBeNull();
		expect(state.cancel).not.toHaveBeenCalled();
	},
);

test.each([true, false])(
	"denial remains available at the folder target or for a remote account grant (%s)",
	(folder) => {
		state.request = view(folder ? { selectFolder: true, deviceHintId: mac.id } : {});
		state.localDevice = folder ? mac.id : null;
		show();
		expect(choose(folder ? "Choose folder" : "Allow")).toBeEnabled();
		click("Don't allow");
		expect(state.cancel).toHaveBeenCalledWith("request");
	},
);

test("a phone names the computer still choosing a folder, without guessing a replacement", () => {
	state.request = view({ selectFolder: true, deviceHintId: mac.id, deviceId: mac.id, state: "dispatched" });
	const card = show();
	expectVisibleText("Continue choosing a folder on MacBook Pro.", ".interaction-card-status");
	state.presence.data.items = [];
	card.rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<ConnectorRequestCard id="request" />
		</I18nextProvider>,
	);
	expectVisibleText("Continue choosing a folder on the target computer.", ".interaction-card-status");
	expect(state.cancel).not.toHaveBeenCalled();
});

test("a phone identifies an offline target by ID, then waits for a manual choice on the reconnected Mac", () => {
	state.request = view({ selectFolder: true, deviceHintId: mac.id, dispatchSeq: 1 });
	state.localDevice = "phone";
	state.devices = { items: [] };
	state.presence.data.items = [
		{ ...mac, id: "other", status: "online" },
		{ ...mac, status: "offline" },
	];
	const { rerender } = show();
	expect(screen.getByRole("alert")).toHaveTextContent("The target device is offline. Open Yonder on that computer");
	expect(screen.getByTestId("connector-offline-icon")).toBeVisible();
	expect(screen.getByRole("group")).not.toHaveClass("interaction-card-fault");
	expect(screen.getByRole("button", { name: /MacBook Pro · Offline/ })).toBeVisible();
	expect(screen.queryByText(/Open this card/)).toBeNull();
	click("Try again");
	expect(state.refreshDevices).toHaveBeenCalledOnce();
	state.presence.data.items = [{ ...mac, status: "online" }];
	rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<ConnectorRequestCard id="request" />
		</I18nextProvider>,
	);
	expectVisibleText("Open this card in Yonder on MacBook Pro.", ".interaction-card-status");
	expect(choose("Choose folder")).toBeNull();
	expect(state.confirm).not.toHaveBeenCalled();
	expect(state.cancel).not.toHaveBeenCalled();
	expect(state.resume).not.toHaveBeenCalled();
});

test.each(["missing", "history", "isPaused", "isPending", "isError"] as const)(
	"a %s device snapshot does not diagnose a remote folder target as offline",
	(condition) => {
		state.request = view({ selectFolder: true, deviceHintId: mac.id, deviceName: mac.name });
		state.devices = { items: [] };
		state.presence.data.items = [{ ...mac, status: "offline" }];
		if (condition === "missing") state.presence.data.items = [];
		else if (condition === "history") state.presence.data.snapshotUnavailable = true;
		else state.presence[condition] = true;
		show();
		expect(screen.queryByText(/offline|Open this card/i)).toBeNull();
		expect(screen.queryByTestId("connector-offline-icon")).toBeNull();
		if (condition !== "isPending") expect(choose("Try again")).toBeVisible();
		if (condition === "isError") {
			expect(screen.getByRole("group")).toHaveClass("interaction-card-fault");
			expect(screen.getByText("Could not load devices")).toBeVisible();
		} else if (condition !== "isPending") expect(screen.getByRole("alert")).toHaveTextContent("Unavailable");
		expect(state.confirm).not.toHaveBeenCalled();
	},
);

test("target Mac submits a folder-only confirmation", () => {
	state.request = view({ selectFolder: true, deviceHintId: mac.id, deviceName: mac.name });
	state.localDevice = mac.id;
	show();
	expect(screen.queryByText("Folder selection not completed")).toBeNull();
	click("Choose folder");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{ id: "request", deviceId: mac.id, connectorIds: ["local-files"], selectFolder: true },
		expect.anything(),
	);
});

test("a settled folder receipt retains the card shell without claiming whole-device access", () => {
	state.request = view({
		selectFolder: true,
		state: "granted",
		deviceHintId: mac.id,
		deviceId: mac.id,
		deviceName: mac.name,
	});
	show();
	expect(screen.getByText("Only the selected folder is available to read.")).toBeVisible();
	expect(screen.queryByText(/all files this system account/)).not.toBeInTheDocument();
	expect(screen.getByText("Allowed")).toBeVisible();
	expect(choose("Allow")).not.toBeInTheDocument();
});

const folder = { selectFolder: true, deviceHintId: mac.id, deviceName: mac.name } as const;

test.each([
	["permission_denied", "未完成文件夹选择"],
	["folder_selection_cancelled", "已取消选择文件夹"],
])("legacy folder failure %s leaves selection open without claiming a denial", (failure, message) => {
	state.request = view({ ...folder, state: "failed", deviceId: mac.id, failure });
	state.localDevice = mac.id;
	show("zh-CN");
	expect(screen.getByText(message)).toBeVisible();
	expect(screen.queryByText("授权失败")).toBeNull();
	expect(screen.queryByRole("alert")).toBeNull();
	expect(screen.queryByText(failure)).toBeNull();
	expect(choose("选择文件夹")).toBeVisible();
});

test.each([
	[
		"folder_permission_denied",
		"Could not access the selected folder. Check permissions in System Settings and try again.",
	],
	["legacy_picker_error", "Check the folder location or choose another folder."],
])("folder failure %s shows an actionable error without raw codes", (failure, message) => {
	state.request = view({ ...folder, state: "failed", deviceId: mac.id, failure });
	state.localDevice = mac.id;
	show();
	expect(screen.queryByText("Authorization failed")).toBeNull();
	expect(document.querySelector(".interaction-card-fault") !== null).toBe(failure !== "folder_permission_denied");
	expect(screen.getByRole("alert")).toHaveTextContent(message);
	expect(screen.queryByText(failure)).toBeNull();
});

test("an empty local picker cannot establish the target Mac is offline", () => {
	state.request = view({ ...folder, dispatchSeq: 1 });
	state.localDevice = mac.id;
	state.devices = { items: [] };
	show();
	expect(screen.getByRole("alert")).toHaveTextContent("Unavailable");
	expect(choose("Choose folder")).toBeNull();
	expect(state.confirm).not.toHaveBeenCalled();
});

test("a released folder request waits for manual selection even after reconnect", () => {
	state.request = view({ ...folder, deviceName: null, dispatchSeq: 1 });
	state.localDevice = mac.id;
	state.devices = { items: [{ ...mac, online: false }] };
	const { rerender } = show();
	expect(screen.getByText("Folder selection not completed")).toBeVisible();
	expect(screen.getByRole("alert")).toHaveTextContent("The target device is offline.");
	expect(choose("Choose folder")).toBeNull();
	click("Try again");
	expect(state.refreshDevices).toHaveBeenCalledOnce();

	state.devices = { items: [mac] };
	rerender(
		<I18nextProvider i18n={createI18n("en")}>
			<ConnectorRequestCard id="request" />
		</I18nextProvider>,
	);
	expect(state.confirm).not.toHaveBeenCalled();
	expect(state.cancel).not.toHaveBeenCalled();
	state.confirm.mockImplementationOnce((_body, options) => {
		options.onError(new ApiError({ code: "device_offline", status: 409, message: "device_offline" }));
	});
	click("Choose folder");
	expect(state.refreshDevices).toHaveBeenCalledTimes(2);
	click("Choose folder");
	expect(state.confirm).toHaveBeenCalledTimes(2);
	expect(state.confirm).toHaveBeenLastCalledWith(
		{ id: "request", deviceId: mac.id, connectorIds: ["local-files"], selectFolder: true },
		expect.anything(),
	);
});

test("a folder read fault keeps scope and offers manual reselection with one alert", () => {
	state.request = view({ ...folder, state: "failed", failure: "read_failed" });
	state.localDevice = mac.id;
	show("zh-CN");
	const card = screen.getByRole("group", { name: "无法读取文件夹" });
	expect(card).toHaveClass("interaction-card-fault");
	expect(card.querySelector(".interaction-card-glyph svg")).toBeVisible();
	expect(screen.getByRole("alert")).toHaveTextContent("请检查文件夹位置，或选择其他文件夹。");
	expect(screen.getByText("只开放所选文件夹的读取权限。")).toBeVisible();
	expect(screen.queryByText("授权失败")).toBeNull();
	expect(state.confirm).not.toHaveBeenCalled();
	click("重新选择");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{ id: "request", deviceId: mac.id, connectorIds: ["local-files"], selectFolder: true },
		expect.anything(),
	);
});

test.each([
	"permission_denied",
	"folder_selection_cancelled",
	"folder_permission_denied",
	"device_offline",
	"disconnected",
])("a non-fault %s never shows system fault styling", (failure) => {
	state.request = view({ ...folder, state: "failed", failure });
	state.localDevice = mac.id;
	show();
	expect(document.querySelector(".interaction-card-fault")).toBeNull();
	expect(screen.queryByText(failure)).toBeNull();
});

test("request actions and request loading show a fault without leaking exceptions", () => {
	state.confirmError = new Error("secret_error");
	const { unmount } = show();
	expect(screen.getByRole("group")).toHaveClass("interaction-card-fault");
	expect(screen.queryByText(/secret_error/)).toBeNull();
	expect(screen.getByRole("alert")).toBeVisible();
	unmount();
	state.request = null;
	show();
	expect(screen.getByRole("group")).toHaveClass("interaction-card-fault");
	click("Try again");
	expect(state.refetch).toHaveBeenCalledOnce();
});

const dual: Partial<ConnectorRequestView> = {
	connectorIds: ["local-files", "computer-control"],
	requestedCapabilities: ["readFiles", "fileTools"],
	dispatchSeq: 0,
	deviceHintId: mac.id,
};

test("one file switch controls the whole requested pair and disables empty consent", () => {
	state.request = view(dual);
	state.devices.items.push(pc);
	show("zh-CN");
	const files = screen.getByRole("switch", { name: "电脑文件" });
	expect(files).toBeChecked();
	expect(choose("切换设备")).toBeNull();
	expect(choose("允许 1 项")).toBeEnabled();
	fireEvent.click(files);
	expect(choose("允许 0 项")).toBeDisabled();
	expect(state.confirm).not.toHaveBeenCalled();
	fireEvent.click(files);
	click("允许 1 项");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{
			id: "request",
			deviceId: mac.id,
			requestedCapabilities: dual.requestedCapabilities,
			selectedCapabilities: ["readFiles", "fileTools"],
			dispatchSeq: 0,
		},
		expect.anything(),
	);
});

test("remote owner can confirm controls or narrow the grant to files", () => {
	state.request = view({
		...dual,
		requestedCapabilities: ["readFiles", "fileTools", "browser", "terminal", "desktop"],
	});
	state.localDevice = pc.id;
	show();
	expect(screen.getAllByRole("switch")).toHaveLength(4);
	expect(screen.getByRole("switch", { name: "Computer files" })).toBeChecked();
	for (const box of screen.getAllByRole("switch")) expect(box).toBeChecked();
	for (const name of ["Browser control", "Desktop control", "Terminal"]) {
		expect(screen.getByRole("button", { name: /^Allow \(/ })).toBeEnabled();
		fireEvent.click(screen.getByRole("switch", { name }));
	}
	click("Allow (1)");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ selectedCapabilities: ["readFiles", "fileTools"] }),
		expect.anything(),
	);
});

test.each([mac.id, pc.id, null])("owner on %s can grant browser only to the named Mac", (device) => {
	state.localDevice = device;
	state.request = view({
		...dual,
		connectorIds: ["computer-control"],
		requestedCapabilities: ["fileTools", "browser"],
	});
	show();
	expect(screen.getByText(/Requires existing read access on this computer/)).toBeVisible();
	expect(screen.getByRole("switch", { name: "Modify files" })).toHaveAccessibleDescription(
		/Requires existing read access/,
	);
	fireEvent.click(screen.getByText(/Requires existing read access on this computer/));
	click("Allow (1)");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ selectedCapabilities: ["browser"] }),
		expect.anything(),
	);
});

test.each(["dispatched", "granted"] as const)("%s receipt shows only the selected permissions", (status) => {
	state.request = view({
		...dual,
		state: status,
		dispatchSeq: 1,
		deviceId: mac.id,
		deviceName: mac.name,
		selectedCapabilities: ["readFiles"],
		connectionIds: ["read"],
	});
	show();
	expect(screen.getByText("Read files")).toBeVisible();
	expect(screen.queryByText(/Modify files|read and modify/i)).toBeNull();
	expect(screen.queryByRole("switch")).toBeNull();
	expect(screen.queryByRole("button", { name: /^Allow/ })).toBeNull();
});

test("failed partial approval can retry without reintroducing omitted capabilities", () => {
	state.request = view({
		...dual,
		state: "failed",
		dispatchSeq: 1,
		deviceId: mac.id,
		deviceName: mac.name,
		selectedCapabilities: ["readFiles"],
		failure: "operation_failed",
	});
	show();
	expect(screen.getByRole("switch", { name: "Read files" })).toBeChecked();
	expect(screen.getAllByRole("switch")).toHaveLength(1);
	click("Allow (1)");
	expect(state.confirm).toHaveBeenCalledExactlyOnceWith(
		{
			id: "request",
			deviceId: mac.id,
			requestedCapabilities: dual.requestedCapabilities,
			selectedCapabilities: ["readFiles"],
			dispatchSeq: 1,
		},
		expect.anything(),
	);
});

test.each([
	{ dispatchSeq: undefined },
	{ selectedCapabilities: ["terminal"] },
	{ selectedCapabilities: ["fileTools"] },
	{ requestedCapabilities: ["readFiles", "invalid"] },
	{ selectedCapabilities: [] },
])("a malformed capability card cannot fall back to legacy consent (%j)", (invalid) => {
	state.request = { ...view(dual), ...invalid };
	show();
	expect(screen.queryByRole("button", { name: /^Allow/ })).toBeNull();
	expect(screen.getByRole("alert")).toBeVisible();
});

test("a built-in receipt uses the granted device ID, independently of the eligible device list", () => {
	state.request = view({ state: "granted", deviceId: mac.id, deviceName: mac.name });
	state.presence.data.items = [
		{ ...mac, id: "other", status: "online" },
		{ ...mac, status: "offline" },
	];
	show();
	expect(screen.getByRole("button", { name: "MacBook Pro · Offline" })).toBeVisible();
	expect(state.confirm).not.toHaveBeenCalled();
});

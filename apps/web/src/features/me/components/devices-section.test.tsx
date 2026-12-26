// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { DeviceSummary } from "@yonder/protocol";
import { createI18n } from "@yonder/ui-i18n";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
	items: [
		{
			id: "dev_a",
			name: "Windows PC",
			platform: "windows",
			current: true,
			status: "online",
			lastSeenAt: "2026-11-15T00:00:00Z",
			appVersion: "1",
		},
		{
			id: "dev_b",
			name: "Windows PC",
			platform: "windows",
			current: false,
			status: "offline",
			lastSeenAt: "2026-11-15T00:00:00Z",
			appVersion: "1",
		},
	] as DeviceSummary[],
	revoke: vi.fn(),
	storage: new Map<string, string>(),
	nativeCommand: vi.fn(),
	realtime: { status: "open", send: vi.fn(), subscribe: () => () => {}, subscribeEvents: () => () => {} },
	snapshotUnavailable: false,
}));
vi.mock("@yonder/ui-data", () => ({
	useData: () => ({ storage: state.storage, realtime: state.realtime }),
	useDevices: () => ({
		data: { items: state.items, snapshotUnavailable: state.snapshotUnavailable },
		isLoading: false,
		isError: false,
	}),
	useSessions: () => ({
		data: {
			items: state.items.map((device, index) => ({
				...device,
				id: `ses_${index}`,
				deviceId: device.id,
				deviceName: device.name,
			})),
		},
	}),
	useUpdateDeviceFavorite: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
	useRevokeSession: () => ({ mutate: state.revoke }),
	useMe: () => ({
		data: {
			member: { handle: "person" },
			signInMethods: [],
			hasPassword: false,
			handleChange: { canChange: true, nextChangeAt: null },
		},
	}),
	useSignOut: () => ({}),
	useDeleteAccount: () => ({ sendCode: { mutate: vi.fn() }, confirm: { mutate: vi.fn() } }),
	useChangeHandle: () => ({ mutate: vi.fn(), isPending: false }),
	ApiError: class ApiError extends Error {},
	NetworkError: class NetworkError extends Error {},
}));

vi.mock("../../../lib/local-files.ts", () => ({
	invokeLocalFiles: state.nativeCommand,
	useLocalFilesContext: () => ({ ownerId: "owner", deviceId: "dev_a" }),
}));

import { LanDirectRuntime } from "../../../lib/lan-direct-runtime.tsx";
import { AccountSection } from "./account-section.tsx";
import { DevicesSection, formatLastOnline } from "./devices-section.tsx";

test.each(["zh-CN", "en"] as const)(
	"two same-name computers remain separate, with no control switch, in %s",
	(locale) => {
		render(
			<I18nextProvider i18n={createI18n(locale)}>
				<DevicesSection />
			</I18nextProvider>,
		);
		expect(screen.getAllByRole("listitem")).toHaveLength(2);
		expect(screen.getAllByText("Windows PC")).toHaveLength(2);
		expect(screen.getByText(locale === "en" ? "This device" : "这台设备")).toBeVisible();
		expect(screen.getByText(locale === "en" ? /Windows app · Online/ : /Windows App · 在线/)).toBeVisible();
		expect(screen.getByText(locale === "en" ? /Windows app · Offline/ : /Windows App · 离线/)).toBeVisible();
		expect(screen.queryByRole("switch")).toBeNull();
		expect(
			screen.getAllByRole("button", { name: locale === "en" ? "Manage Windows PC" : "管理 Windows PC" }),
		).toHaveLength(2);
	},
);

test("puts the current client first and initially folds only other web clients", () => {
	const previous = state.items;
	const [current, other] = previous;
	if (!current || !other) throw new Error("missing test devices");
	state.items = [
		{ ...other, id: "dev_web", name: "Browser", platform: "web" },
		{ ...other, name: "Other PC" },
		{ ...other, id: "dev_mini", name: "WeChat", platform: "miniprogram" },
		current,
	];
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<DevicesSection />
			</I18nextProvider>,
		);
		expect(screen.getAllByRole("heading").map((item) => item.textContent)).toEqual(["Current client", "Other clients"]);
		const lists = screen.getAllByRole("list");
		expect(lists[0]).toHaveTextContent("Windows PC");
		expect(lists[0]).not.toHaveTextContent("Other PC");
		expect(lists[1]).toHaveTextContent("Other PC");
		expect(screen.queryByText("Browser")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /Web sign-ins/ }));
		expect(screen.getByText("Browser")).toBeVisible();
	} finally {
		state.items = previous;
	}
});

test("the security list links to devices and signs out only the selected session", () => {
	const open = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("en")}>
			<AccountSection
				onChangePassword={() => {}}
				onChangePhone={() => {}}
				onSignedOut={() => {}}
				onOpenDevices={open}
			/>
		</I18nextProvider>,
	);
	fireEvent.click(screen.getByRole("button", { name: "View devices" }));
	expect(open).toHaveBeenCalledOnce();
	const rows = screen.getAllByText("Windows PC").map((name) => name.closest("li"));
	if (!rows[0] || !rows[1]) throw new Error("missing device rows");
	expect(within(rows[0]).queryByRole("button", { name: "Sign out" })).toBeNull();
	fireEvent.click(within(rows[1]).getByRole("button", { name: "Sign out" }));
	expect(state.revoke).toHaveBeenCalledWith("ses_1");
});

test("web sessions start collapsed and can be expanded without changing session sign-out", () => {
	const previous = state.items;
	const [current, other] = previous;
	if (!current || !other) throw new Error("missing test devices");
	state.items = [
		{ ...current, name: "Current browser", platform: "web" },
		other,
		{ ...other, id: "dev_web", name: "Other browser", platform: "web" },
	];
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<AccountSection onChangePassword={() => {}} onChangePhone={() => {}} onSignedOut={() => {}} />
			</I18nextProvider>,
		);
		const web = screen.getByRole("button", { name: "Web", expanded: false });
		expect(screen.getByText("Windows PC")).toBeVisible();
		expect(screen.queryByText("Current browser")).toBeNull();
		expect(screen.queryByText("Other browser")).toBeNull();

		fireEvent.click(web);
		expect(web).toHaveAttribute("aria-expanded", "true");
		const currentBrowser = screen.getByText("Current browser").closest("li");
		const otherBrowser = screen.getByText("Other browser").closest("li");
		if (!currentBrowser || !otherBrowser) throw new Error("missing web session rows");
		expect(within(currentBrowser).getByText("This device")).toBeVisible();
		expect(within(currentBrowser).queryByRole("button", { name: "Sign out" })).toBeNull();
		fireEvent.click(within(otherBrowser).getByRole("button", { name: "Sign out" }));
		expect(state.revoke).toHaveBeenLastCalledWith("ses_2");

		fireEvent.click(web);
		expect(screen.queryByText("Other browser")).toBeNull();
	} finally {
		state.items = previous;
	}
});

test("a session uses the device remark without changing the session sign-out target", () => {
	const previous = state.items;
	state.items = state.items.map((device) =>
		device.id === "dev_b" ? { ...device, remark: "Studio computer" } : device,
	);
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<AccountSection onChangePassword={() => {}} onChangePhone={() => {}} onSignedOut={() => {}} />
			</I18nextProvider>,
		);
		const row = screen.getByText("Studio computer").closest("li");
		if (!row) throw new Error("missing remarked device row");
		expect(within(row).getByText(/Windows PC · Windows · Offline/)).toBeVisible();
		fireEvent.click(within(row).getByRole("button", { name: "Sign out" }));
		expect(state.revoke).toHaveBeenLastCalledWith("ses_1");
	} finally {
		state.items = previous;
	}
});

test("the empty device list still links to the connection guide", () => {
	const previous = state.items;
	state.items = [];
	const connect = vi.fn();
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<DevicesSection onAddDevice={connect} />
			</I18nextProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Connect another device" }));
		expect(connect).toHaveBeenCalledOnce();
	} finally {
		state.items = previous;
	}
});

test("uses only valid heartbeats and relative time below thirty days", () => {
	const now = Date.parse("2026-12-17T12:00:00Z");
	const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
	expect(formatLastOnline(undefined, "en", now)).toBeNull();
	expect(formatLastOnline("bad", "en", now)).toBeNull();
	expect(formatLastOnline(ago(0), "en", now)).toBe("");
	expect(formatLastOnline(ago(3), "en", now)).toBe("3 minutes ago");
	expect(formatLastOnline(ago(240), "en", now)).toBe("4 hours ago");
	expect(formatLastOnline(ago(29 * 1440), "en", now)).toBe("29 days ago");
	expect(formatLastOnline(ago(30 * 1440), "en", now)).toContain("2026");
});
test("shows verified same-host and current-device recently-reachable badges without transitive leaks", () => {
	const previous = state.items;
	const fresh = new Date().toISOString();
	state.items = [
		{
			id: "dev_this",
			name: "This Mac",
			platform: "macos",
			current: true,
			status: "online",
			lastSeenAt: fresh,
			appVersion: "1",
			topology: {
				lanPeers: [
					{
						peerDeviceId: "dev_ios",
						reachable: true,
						rttMs: 4,
						transport: "lan_tcp",
						proxyBypassed: true,
						verifiedAt: fresh,
					},
				],
			},
		},
		{
			id: "dev_mac",
			name: "MacBook Pro",
			platform: "macos",
			current: false,
			status: "online",
			lastSeenAt: fresh,
			appVersion: "1",
			topology: { sameHostWithCurrent: true, sameHostPeerDeviceIds: ["dev_web"] },
		},
		{
			id: "dev_ios",
			name: "iPhone 16 Pro",
			platform: "ios",
			current: false,
			status: "online",
			lastSeenAt: fresh,
			appVersion: "1",
		},
		{
			id: "dev_third",
			name: "Office PC",
			platform: "windows",
			current: false,
			status: "online",
			lastSeenAt: fresh,
			appVersion: "1",
			topology: {
				lanPeers: [
					{
						peerDeviceId: "dev_unrelated",
						reachable: true,
						rttMs: 9,
						transport: "lan_tcp",
						proxyBypassed: true,
						verifiedAt: fresh,
					},
				],
			},
		},
	];
	try {
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<DevicesSection />
			</I18nextProvider>,
		);
		expect(screen.getByText("同机已互联")).toBeVisible();
		expect(screen.getByText("最近可达 · 4ms")).toBeVisible();
		expect(screen.queryByText("最近可达 · 9ms")).toBeNull();
	} finally {
		state.items = previous;
	}
});

test("device authorization follows the selected device ID, even for matching names or offline devices", () => {
	const manage = vi.fn();
	const welcome = vi.fn();
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<DevicesSection onManageApps={manage} onWelcome={welcome} />
		</I18nextProvider>,
	);
	const entries = screen.getAllByRole("button", { name: "管理 Windows PC 的应用授权" });
	expect(entries).toHaveLength(2);
	for (const entry of entries) fireEvent.click(entry);
	expect(manage.mock.calls).toEqual([["dev_a"], ["dev_b"]]);
	expect(welcome).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "为本机连接应用" }));
	expect(welcome).toHaveBeenCalledOnce();
});

test("web sign-ins do not offer native onboarding or app authorization", () => {
	const previous = state.items;
	state.items = previous.map((item) => ({ ...item, platform: "web" }));
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<DevicesSection onManageApps={vi.fn()} onWelcome={vi.fn()} />
			</I18nextProvider>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Web sign-ins (2)" }));
		expect(screen.queryByRole("button", { name: /app access|Connect apps/ })).toBeNull();
	} finally {
		state.items = previous;
	}
});

test("a historical snapshot can open saved permissions but cannot edit or report a live status", () => {
	const previous = state.items;
	state.items = previous.map((device) => ({ ...device, lastOnlineAt: "2026-11-14T00:00:00Z" }));
	state.snapshotUnavailable = true;
	const manage = vi.fn();
	try {
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<DevicesSection onManageApps={manage} onWelcome={vi.fn()} />
			</I18nextProvider>,
		);
		expect(screen.getAllByText("Windows App", { exact: true })).toHaveLength(2);
		expect(screen.queryByText(/状态未知|在线|离线/)).toBeNull();
		expect(screen.queryByRole("button", { name: "为本机连接应用" })).toBeNull();
		for (const menu of screen.getAllByRole("button", { name: "管理 Windows PC" })) expect(menu).toBeDisabled();
		for (const entry of screen.getAllByRole("button", { name: "管理 Windows PC 的应用授权" })) fireEvent.click(entry);
		expect(manage.mock.calls).toEqual([["dev_a"], ["dev_b"]]);
	} finally {
		state.items = previous;
		state.snapshotUnavailable = false;
	}
});

test("even current and favorite web sign-ins stay folded after native clients and add device", () => {
	const previous = state.items;
	const [current, other] = previous;
	if (!current || !other) throw new Error("missing test devices");
	state.items = [
		{ ...other, id: "dev_web", platform: "web", favorite: true, name: "Starred browser" },
		{ ...current, platform: "web", name: "Current browser" },
		other,
	];
	try {
		render(
			<I18nextProvider i18n={createI18n("en")}>
				<DevicesSection onAddDevice={vi.fn()} />
			</I18nextProvider>,
		);
		const reveal = screen.getByRole("button", { name: "Web sign-ins (2)" });
		expect(screen.getAllByRole("button").at(-1)).toBe(reveal);
		expect(screen.queryByText(/browser/)).toBeNull();
		expect(screen.queryByRole("switch")).toBeNull();
		fireEvent.click(reveal);
		expect(screen.getAllByText(/^(Current|Starred) browser$/).map((node) => node.textContent)).toEqual([
			"Current browser",
			"Starred browser",
		]);
		expect(screen.getByText("This device")).toBeVisible();
	} finally {
		state.items = previous;
	}
});

test.each(["denied", "no interfaces"])(
	"LAN preference shows a short warning for %s and stops on opt-out",
	async (reason) => {
		vi.stubGlobal("__TAURI_INTERNALS__", {});
		state.nativeCommand.mockImplementation(async (command) => {
			if (command === "lan_direct_start") {
				if (reason === "denied") throw new Error("denied");
				return { tlsFingerprint: "test", endpoints: [] };
			}
		});
		try {
			render(
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<LanDirectRuntime />
					<DevicesSection />
				</I18nextProvider>,
			);
			const toggle = screen.getByRole("switch", { name: "允许局域网设备发现" });
			expect(toggle).not.toBeChecked();
			fireEvent.click(toggle);
			expect(await screen.findByText("局域网暂不可用")).toBeVisible();
			expect(state.nativeCommand).toHaveBeenCalledWith("lan_direct_start", { deviceId: "dev_a" });
			state.nativeCommand.mockClear();
			fireEvent.click(toggle);
			expect(toggle).not.toBeChecked();
			expect(state.nativeCommand).toHaveBeenCalledWith("lan_direct_stop");
			expect(screen.queryByText("局域网暂不可用")).toBeNull();
		} finally {
			state.storage.clear();
			vi.unstubAllGlobals();
		}
	},
);

test("desktop can opt in from the folded web group without a browser record", () => {
	vi.stubGlobal("__TAURI_INTERNALS__", {});
	try {
		render(
			<I18nextProvider i18n={createI18n("zh-CN")}>
				<DevicesSection />
			</I18nextProvider>,
		);
		const host = "允许网页与本机客户端互联";
		expect(screen.queryByRole("switch", { name: host })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "网页登录" }));
		const toggle = screen.getByRole("switch", { name: host });
		const lan = screen.getByRole("switch", { name: "允许局域网设备发现" });
		expect(toggle).not.toBeChecked();
		fireEvent.click(toggle);
		expect(toggle).toBeChecked();
		expect(lan).not.toBeChecked();
		fireEvent.click(lan);
		fireEvent.click(toggle);
		expect(lan).toBeChecked();
		expect(toggle).not.toBeChecked();
	} finally {
		state.storage.clear();
		vi.unstubAllGlobals();
	}
});

test.each(["web", "mobile", "snapshot"])(
	"the web group allows disabling a legacy bridge only on live desktop browsers: %s",
	(mode) => {
		const previous = state.items;
		state.items = previous.map((item) => ({ ...item, platform: "web" }));
		state.snapshotUnavailable = mode === "snapshot";
		state.storage.set("yonder.device-links.opt-in.v2", "1");
		if (mode === "mobile") vi.stubGlobal("navigator", { userAgent: "iPhone", maxTouchPoints: 1 });
		try {
			render(
				<I18nextProvider i18n={createI18n("zh-CN")}>
					<DevicesSection />
				</I18nextProvider>,
			);
			expect(screen.queryByRole("switch")).toBeNull();
			fireEvent.click(screen.getByRole("button", { name: /网页登录/ }));
			if (mode === "web") {
				const toggle = screen.getByRole("switch", { name: "允许网页与本机客户端互联" });
				expect(toggle).toBeChecked();
				fireEvent.click(toggle);
				expect(toggle).not.toBeChecked();
				expect(state.storage.get("yonder.device-links.opt-in.v2")).toBe("lan");
			} else expect(screen.queryByRole("switch")).toBeNull();
		} finally {
			state.items = previous;
			state.snapshotUnavailable = false;
			state.storage.clear();
			vi.unstubAllGlobals();
		}
	},
);

test("device references open the selected same-name device without changing its status", async () => {
	render(
		<I18nextProvider i18n={createI18n("zh-CN")}>
			<DevicesSection />
		</I18nextProvider>,
	);
	const live = screen.getByRole("button", { name: "Windows PC · 在线" });
	const unavailable = screen.getByRole("button", { name: "Windows PC · 离线" });
	expect(live.querySelector("[data-device-reference]")).toHaveAttribute("data-device-reference", "online");
	fireEvent.click(unavailable);
	const details = await screen.findByRole("dialog", { name: "Windows PC" });
	expect(details).toHaveTextContent("Windows · 1 · 离线");
	expect(details).not.toHaveTextContent("这台设备");
});

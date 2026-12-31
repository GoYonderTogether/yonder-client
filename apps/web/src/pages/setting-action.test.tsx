// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { isSettingId, MODEL_SCENES, SETTINGS_CATALOG, type SettingId } from "@yonder/protocol";
import { locate } from "@yonder/ui-shell";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { productTarget } from "../app/product-links.ts";
import { ME_SECTION_IDS } from "../features/me/views/sections.tsx";
import { SettingAction, settingPath } from "./setting-action.tsx";

const spies = vi.hoisted(() => ({
	platform: "macos",
	desktop: false,
	revision: 1,
	status: vi.fn(),
	listen: vi.fn(),
	catalog: [] as string[],
	snapshot: "",
	preview: vi.fn(),
	create: vi.fn(),
	authorize: vi.fn(),
	prepare: vi.fn(),
	openSettings: vi.fn(),
	refetch: vi.fn(),
	storage: new Map<string, string>(),
	locale: vi.fn(),
	theme: vi.fn(),
}));
vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string, data?: { permission: string }) => data?.permission ?? key }),
}));
vi.mock("../lib/local-files.ts", () => ({
	localFilesSupported: () => spies.desktop,
	useLocalFilesAdapter: () => ({
		supported: true,
		screenRecording: { status: spies.status, openSettings: spies.openSettings, subscribeFocus: spies.listen },
		supports: () => true,
		authorize: spies.authorize,
		prepare: spies.prepare,
		openPermissionSettings: spies.openSettings,
	}),
}));
vi.mock("@yonder/ui-data", () => ({
	useDevices: () => ({
		data: {
			snapshotUnavailable: spies.snapshot === "devices",
			items: [
				{ id: "here", name: "This device", platform: spies.platform, current: true, status: "online" },
				{ id: "other", name: "Other", platform: "macos", current: false, status: "online" },
			],
		},
	}),
	useConnectorCatalog: () => ({ data: { items: spies.catalog.map((id) => ({ id, platforms: ["macos"] })) } }),
	useConnectors: () => ({
		data: {
			items: spies.desktop
				? [
						{
							id: "grant",
							revision: spies.revision,
							status: "online",
							deviceId: "here",
							connectorId: "computer-control",
							scope: "device",
							capabilities: { desktop: true },
						},
					]
				: [],
			snapshotUnavailable: spies.snapshot === "connections",
		},
	}),
	useConnectorActions: () => ({ refresh: spies.refetch, create: { mutateAsync: spies.create } }),
	useData: () => ({
		storage: {
			get: (key: string) => spies.storage.get(key),
			set: (key: string, v: string) => spies.storage.set(key, v),
			remove: (key: string) => spies.storage.delete(key),
		},
	}),
	useNotificationPreferences: () => ({ data: { version: 3, content: "hidden" }, refetch: spies.refetch }),
	useUpdateNotificationPreferences: () => ({ mutateAsync: spies.preview }),
	useLocalePreference: () => ({ locale: "en", setLocale: spies.locale }),
	useTheme: () => ({ choice: "system", setChoice: spies.theme }),
}));
beforeEach(() => {
	vi.clearAllMocks();
	spies.platform = "macos";
	spies.snapshot = "";
	spies.desktop = false;
	spies.revision = 1;
	spies.catalog = [];
	spies.storage.clear();
});
function show(
	setting: SettingId,
	disabled = false,
	deviceId?: string,
	settingPermission?: "accessibility" | "screen_recording",
	resumeKey?: string,
) {
	const applied = vi.fn();
	render(
		<MemoryRouter>
			<SettingAction
				settingCardId="msg_photo"
				resumeKey={resumeKey}
				setting={setting}
				settingPermission={settingPermission}
				deviceId={deviceId}
				disabled={disabled}
				skip={<button type="button">skip</button>}
				onApplied={applied}
			/>
		</MemoryRouter>,
	);
	return applied;
}
test("every directory, scene and static panel resolves inside the settings tree", () => {
	for (const id of ME_SECTION_IDS) expect(settingPath(id)).toBe(`/me/${id}`);
	for (const scene of MODEL_SCENES) expect(settingPath(`scene-${scene}`)).toBe(`/me/models/scene-${scene}`);
	for (const [id, target] of Object.entries(SETTINGS_CATALOG)) {
		if (!isSettingId(id)) throw new Error(id);
		const path = settingPath(id, "bot/a");
		if (target.mode === "inline") expect(path).toBeNull();
		else {
			expect(path).toMatch(/^\/me\//);
			expect(path).not.toMatch(/:bot|\.\./);
			expect(ME_SECTION_IDS).toContain(locate(path?.split("?")[0] ?? "")?.detail[0]);
		}
	}
});
test("retired settings never resolve from historical cards or the settings directory", () => {
	for (const id of [
		"channels",
		"channel-qq",
		"channel-wechat",
		"channel-feishu",
		"channel-external",
		"skills",
		"skill-import",
	]) {
		expect(ME_SECTION_IDS).not.toContain(id);
		expect(isSettingId(id)).toBe(false);
		expect(settingPath(id as SettingId, "bot/a")).toBeNull();
	}
});
test("cards cannot supply a URL, path, credential or prototype property", () => {
	for (const id of [
		"https://example.org",
		"/me/password",
		"../account",
		"__proto__",
		"constructor",
		"toString",
		"account?token=bad",
		null,
		{},
	]) {
		expect(isSettingId(id)).toBe(false);
		expect(settingPath(id as SettingId)).toBeNull();
	}
	expect(settingPath("bot-profile", "..")).toBe("/me/bots");
});
test("notification preview waits for persistence and refetches after conflict", async () => {
	const applied = show("notification-preview");
	spies.preview.mockRejectedValueOnce(new Error("conflict"));
	fireEvent.click(screen.getByText("notifications.preview.full"));
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await screen.findByRole("alert");
	expect(spies.refetch).toHaveBeenCalledOnce();
	expect(applied).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.preview).toHaveBeenLastCalledWith({ content: "full", version: 3 });
});
test("a legacy Bot mute card can be dismissed but cannot change settings", () => {
	const applied = show("notification-mute");
	expect(screen.getByRole("button", { name: "skip" })).toBeInTheDocument();
	expect(screen.queryByRole("switch")).not.toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test("sound is local to this device", () => {
	const applied = show("notification-sound");
	fireEvent.click(screen.getByRole("switch"));
	expect(spies.storage.get("notification-sound")).toBe("off");
	expect(applied).toHaveBeenCalledOnce();
});
test("desktop close never claims success on the web", () => {
	const applied = show("desktop-close");
	expect(screen.getByText("questionCards.needsDesktop")).toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test("an older style card stays readable and skippable without applying anything", () => {
	const applied = show("style");
	expect(screen.getByText("questionCards.styleRetired")).toBeInTheDocument();
	expect(screen.getByRole("button", { name: "skip" })).toBeInTheDocument();
	expect(screen.queryByText("questionCards.applySettings")).not.toBeInTheDocument();
	expect(applied).not.toHaveBeenCalled();
});
test.each([
	["theme", "common.theme.dark", "dark"],
	["language", "common.locale.zhCN", "zh-CN"],
] as const)("apply %s only after local confirmation", async (setting, key, value) => {
	const applied = show(setting);
	fireEvent.click(screen.getByText(key));
	expect(applied).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("questionCards.applySettings"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(setting === "theme" ? spies.theme : spies.locale).toHaveBeenCalledWith(value);
});

test("panel settings downgrade to inline link pills instead of empty shell cards", () => {
	const applied = show("devices");
	const button = screen.getByRole("button", { name: "questionCards.openSettings" });
	expect(button.closest("[data-setting-inline-link]")).not.toBeNull();
	fireEvent.click(button);
	expect(applied).toHaveBeenCalledOnce();
});

test.each(["missing", "other"])("a legacy setting action for %s cannot grant access on this device", (id) => {
	const applied = show("connector-terminal", false, id);
	expect(screen.queryByText("questionCards.allowPermission")).toBeNull();
	fireEvent.click(screen.getByText("questionCards.openSettings"));
	expect(applied).not.toHaveBeenCalled();
	expect(spies.create).not.toHaveBeenCalled();
	expect(spies.authorize).not.toHaveBeenCalled();
});
test("the current device can explicitly grant only the terminal", async () => {
	show("connector-terminal", false, "here");
	expect(spies.create).not.toHaveBeenCalled();
	fireEvent.click(screen.getByText("questionCards.allowPermission"));
	await waitFor(() =>
		expect(spies.create).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				deviceId: "here",
				capabilities: { fileTools: false, terminal: true, desktop: false, browser: false },
			}),
		),
	);
});

test("Photos requests OS access before creating a grant, then acknowledges only after local authorization", async () => {
	spies.platform = "ios";
	const applied = show("connector-apple-photos", false, "here");
	spies.prepare.mockRejectedValueOnce(new Error("permission_denied")).mockResolvedValueOnce("limited");
	spies.openSettings.mockResolvedValueOnce(undefined);
	spies.create.mockResolvedValueOnce({ id: "con_photo", connectorId: "apple-photos" });
	const allow = screen.getByText("questionCards.allowPermission");
	fireEvent.click(allow);
	fireEvent.click(await screen.findByText("connectors.openSystemSettings"));
	expect(spies.prepare).toHaveBeenCalledExactlyOnceWith("apple-photos");
	expect(spies.openSettings).toHaveBeenCalledExactlyOnceWith("apple-photos");
	expect(spies.create).not.toHaveBeenCalled();
	expect(applied).not.toHaveBeenCalled();
	fireEvent.click(allow);
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.create).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ deviceId: "here", connectorId: "apple-photos", settingCardId: "msg_photo" }),
	);
	expect(spies.authorize).toHaveBeenCalledExactlyOnceWith({ id: "con_photo", connectorId: "apple-photos" });
	expect(spies.authorize).toHaveBeenCalledBefore(applied);
});

test.each(["apple-calendar", "apple-contacts"] as const)(
	"iPhone inline grant for %s carries the card only for a verified read source",
	async (connectorId) => {
		spies.platform = "ios";
		spies.create.mockResolvedValueOnce({ id: "con_ios", connectorId });
		const applied = show(`connector-${connectorId}`, false, "here");
		fireEvent.click(screen.getByText("questionCards.allowPermission"));
		await waitFor(() => expect(applied).toHaveBeenCalledOnce());
		expect(spies.create.mock.calls[0]?.[0].settingCardId).toBe(
			connectorId === "apple-calendar" ? "msg_photo" : undefined,
		);
	},
);

test.each([
	["apple-mail", "macos", true],
	["apple-mail", "ios", false],
	["apple-reminders", "ios", true],
	["apple-reminders", "macos", true],
	["apple-music", "ios", true],
	["apple-music", "macos", true],
	["apple-reminders-write", "macos", false],
	["apple-music-write", "ios", false],
	["apple-mail-write", "macos", false],
] as const)("on-demand %s on %s binds only verified read cards", async (connectorId, platform, bound) => {
	spies.platform = platform;
	spies.create.mockResolvedValueOnce({ id: "con_apple", connectorId });
	const applied = show(`connector-${connectorId}`, false, "here");
	fireEvent.click(
		screen.getByText(connectorId.endsWith("-write") ? "questionCards.allowChanges" : "questionCards.allowPermission"),
	);
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.create.mock.calls[0]?.[0].settingCardId).toBe(bound ? "msg_photo" : undefined);
});

test.each(["devices", "connections"])("a historical %s snapshot cannot start OS permission or a grant", (source) => {
	spies.snapshot = source;
	show("connector-apple-calendar", false, "here");
	expect(screen.queryByText("questionCards.allowPermission")).toBeNull();
	expect(spies.prepare).not.toHaveBeenCalled();
	expect(spies.create).not.toHaveBeenCalled();
});
test("an untargeted legacy card still grants only the current device", async () => {
	spies.create.mockResolvedValueOnce({ id: "con_terminal", connectorId: "computer-control" });
	const applied = show("connector-terminal");
	fireEvent.click(screen.getByText("questionCards.allowPermission"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ deviceId: "here" }));
});

function CardDestinationPath() {
	return <output>{useLocation().pathname}</output>;
}
test.each([
	[true, "model-add-openai", "/me/models/suppliers/add-openai"],
	[false, "model-add-openai", "/me/models/suppliers"],
	[true, "model-suppliers", "/me/models/suppliers"],
] as const)("desktop %s opens %s at the same destination by card and link", (desktop, setting, path) => {
	spies.desktop = desktop;
	const onApplied = vi.fn();
	render(
		<MemoryRouter>
			<SettingAction setting={setting} skip={null} disabled={false} onApplied={onApplied} />
			<CardDestinationPath />
		</MemoryRouter>,
	);
	fireEvent.click(screen.getByText("questionCards.openSettings"));
	expect(screen.getByRole("status").textContent).toBe(path);
	expect(onApplied).toHaveBeenCalledOnce();
	expect(productTarget(`https://yonderbot.net/open/${setting}`)?.path).toBe(path);
});

function Destination() {
	return <output>{JSON.stringify(useLocation().state)}</output>;
}
test.each([
	["apple-mail", "here", true],
	["apple-mail-write", "here", false],
	["apple-mail", undefined, false],
] as const)("opening %s from %s carries a scoped question only for a specific read", (id, deviceId, bound) => {
	const onApplied = vi.fn();
	const question = { version: 2, personId: "person_owner", conversationId: "chat_origin" };

	render(
		<MemoryRouter>
			<SettingAction
				setting={`connector-${id}`}
				settingCardId="msg_origin"
				panelQuestion={question}
				deviceId={deviceId}
				skip={null}
				disabled={false}
				onApplied={onApplied}
			/>
			<Destination />
		</MemoryRouter>,
	);
	fireEvent.click(screen.getByText("questionCards.openSettings"));
	const state = JSON.parse(screen.getByRole("status").textContent ?? "null");
	expect(state.connectorQuestion).toEqual(bound ? { ...question, cardId: "msg_origin" } : undefined);
	expect(onApplied).not.toHaveBeenCalled();
	expect(spies.create).not.toHaveBeenCalled();
});

test.each([
	["connector-desktop", "accessibility", "accessibility"],
	["system-permissions", "screen_recording", "screenRecording"],
] as const)(
	"a %s card targets only the requested macOS pane and waits for a verified return",
	async (setting, permission, key) => {
		spies.desktop = true;
		spies.status.mockResolvedValue({ screenRecording: "off", accessibility: "off" });
		spies.openSettings.mockResolvedValue(undefined);
		const applied = show(setting, false, "here", permission);
		expect(screen.queryByText("questionCards.openSettings")).toBeNull();
		fireEvent.click(screen.getByText(`me.macPermissions.${key}.title`));
		await waitFor(() => expect(spies.openSettings).toHaveBeenCalledExactlyOnceWith(key));
		const focus = spies.listen.mock.calls[0]?.[0];
		await act(async () => focus());
		expect(applied).not.toHaveBeenCalled();
		spies.status.mockResolvedValue({ [key]: "granted" });
		await act(async () => focus());
		await act(async () => focus());
		expect(applied).toHaveBeenCalledOnce();
		expect(spies.create).not.toHaveBeenCalled();
	},
);

test("an older system card shows missing permissions instead of assuming screen recording", async () => {
	spies.desktop = true;
	spies.status.mockResolvedValue({ screenRecording: "granted", accessibility: "off" });
	const applied = show("system-permissions", false, "here");
	await waitFor(() => expect(screen.queryByText("me.macPermissions.screenRecording.title")).toBeNull());
	expect(screen.getByText("me.macPermissions.accessibility.title")).toBeVisible();
	expect(applied).not.toHaveBeenCalled();
});

test("an explicit system card cannot replace a missing desktop grant", () => {
	show("connector-desktop", false, "here", "accessibility");
	expect(screen.queryByText("questionCards.allowPermission")).toBeNull();
	expect(spies.create).not.toHaveBeenCalled();
	expect(spies.openSettings).not.toHaveBeenCalled();
});

test("a new Apple grant advertises the pair and binds the original card only to the read", async () => {
	spies.catalog = ["apple-mail", "apple-mail-write"];
	spies.create.mockImplementation(async (input) => ({ ...input, id: input.connectorId }));
	const applied = show("connector-apple-mail", false, "here");
	fireEvent.click(screen.getByText("questionCards.allowChanges"));
	await waitFor(() => expect(applied).toHaveBeenCalledOnce());
	expect(spies.create.mock.calls.map(([body]) => [body.connectorId, body.settingCardId])).toEqual([
		["apple-mail", "msg_photo"],
		["apple-mail-write", undefined],
	]);
});

test.each(["devices", "connections"])(
	"a stale %s snapshot does not reroute a desktop permission to the app panel",
	(source) => {
		spies.desktop = true;
		spies.snapshot = source;
		show("connector-desktop", false, "here");
		expect(screen.queryByText("questionCards.openSettings")).toBeNull();
		expect(spies.openSettings).not.toHaveBeenCalled();
		expect(spies.create).not.toHaveBeenCalled();
	},
);

test("only the clicked card may resume once after a Mac restarts with its original grant", async () => {
	spies.desktop = true;
	spies.status.mockResolvedValue({ screenRecording: "off" });
	spies.openSettings.mockResolvedValue(undefined);
	const card = (key: string) => show("system-permissions", false, "here", "screen_recording", key);
	const first = card("owner-card");
	fireEvent.click(screen.getByText("me.macPermissions.screenRecording.title"));
	await waitFor(() => expect(spies.storage.size).toBe(1));
	cleanup();
	expect(first).not.toHaveBeenCalled();
	spies.status.mockResolvedValue({ screenRecording: "granted" });
	const other = card("other-card");
	await screen.findByText("questionCards.confirmAccess");
	expect(other).not.toHaveBeenCalled();
	cleanup();
	spies.revision = 2;
	const changed = card("owner-card");
	await screen.findByText("questionCards.confirmAccess");
	expect(changed).not.toHaveBeenCalled();
	cleanup();
	spies.revision = 1;
	const resumed = card("owner-card");
	await waitFor(() => expect(resumed).toHaveBeenCalledOnce());
	expect(spies.storage.size).toBe(0);
	cleanup();
	const later = card("owner-card");
	await screen.findByText("questionCards.confirmAccess");
	expect(later).not.toHaveBeenCalled();
	expect(spies.openSettings).toHaveBeenCalledOnce();
	expect(spies.create).not.toHaveBeenCalled();
});

test("opening a failed native pane never leaves a resume intent", async () => {
	spies.desktop = true;
	spies.status.mockResolvedValue({ accessibility: "off" });
	spies.openSettings.mockRejectedValueOnce(new Error("failed"));
	const applied = show("connector-desktop", false, "here", "accessibility", "owner-card");
	fireEvent.click(screen.getByText("me.macPermissions.accessibility.title"));
	await screen.findByText("connectors.openSystemSettingsFailed");
	expect(spies.storage.size).toBe(0);
	expect(applied).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { isSettingId, MODEL_SCENES, SETTINGS_CATALOG, type SettingId } from "@yonder/protocol";
import { locate } from "@yonder/ui-shell";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";
import { ME_SECTION_IDS } from "../features/me/views/sections.tsx";
import { SettingAction, settingPath } from "./setting-action.tsx";

const spies = vi.hoisted(() => ({
	platform: "macos",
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
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("../lib/local-files.ts", () => ({
	useLocalFilesAdapter: () => ({
		supported: true,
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
	useConnectors: () => ({ data: { items: [], snapshotUnavailable: spies.snapshot === "connections" } }),
	useConnectorActions: () => ({ create: { mutateAsync: spies.create } }),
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
	spies.storage.clear();
});
function show(setting: SettingId, disabled = false, deviceId?: string) {
	const applied = vi.fn();
	render(
		<MemoryRouter>
			<SettingAction
				settingCardId="msg_photo"
				setting={setting}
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
	expect(settingPath("channel-qq", "a/b?x=3")).toBe("/me/channels/qq?bot=a%2Fb%3Fx%3D3");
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
	fireEvent.click(screen.getByText("questionCards.allowPermission"));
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
